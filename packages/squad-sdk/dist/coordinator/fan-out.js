/**
 * Parallel Fan-Out Session Spawning (M1-10, Issue #130)
 *
 * Spawns multiple agent sessions concurrently using Promise.allSettled
 * for maximum throughput. Each spawn compiles charter → resolves model
 * → creates session → sends initial message. Event aggregation collects
 * all session events into coordinator's event bus. Error isolation ensures
 * one session failure doesn't affect others.
 */
import { VALID_REASONING_EFFORTS } from '../config/models.js';
// --- Fan-Out Orchestrator ---
/**
 * Spawn multiple agents in parallel using Promise.allSettled.
 *
 * Each spawn:
 * 1. Compile charter.md → AgentCharter
 * 2. Resolve model (override or charter or auto-select)
 * 3. Create session via SquadClient
 * 4. Send initial message with task and context
 * 5. Aggregate events to coordinator's event bus
 *
 * Error isolation: one failure doesn't block others.
 * Returns SpawnResult[] with outcomes for each agent.
 *
 * @param configs - Array of agent spawn configurations
 * @param deps - Injected dependencies (charter compiler, model resolver, client)
 * @returns Promise resolving to array of spawn results
 */
export async function spawnParallel(configs, deps) {
    const spawnPromises = configs.map(config => spawnSingle(config, deps));
    const settledResults = await Promise.allSettled(spawnPromises);
    return settledResults.map((result, index) => {
        if (result.status === 'fulfilled') {
            return result.value;
        }
        else {
            // Rejection from spawnSingle shouldn't happen (it catches internally),
            // but handle defensively
            return {
                agentName: configs[index].agentName,
                status: 'failed',
                error: result.reason?.message || String(result.reason),
                startTime: new Date(),
                endTime: new Date(),
            };
        }
    });
}
/**
 * Spawn a single agent session.
 * Catches all errors and returns a SpawnResult (never rejects).
 */
async function spawnSingle(config, deps) {
    const startTime = new Date();
    try {
        // Step 1: Compile charter
        const charter = await deps.compileCharter(config.agentName);
        // Step 2: Resolve model
        const model = config.modelOverride
            ? config.modelOverride
            : await deps.resolveModel(charter, config.modelOverride);
        // Step 2b: Resolve reasoning effort
        const rawEffort = deps.resolveReasoningEffort
            ? await deps.resolveReasoningEffort(charter, config.reasoningEffortOverride)
            : config.reasoningEffortOverride || charter.reasoningEffort || undefined;
        // Validate: only pass through recognized effort values
        const validEfforts = VALID_REASONING_EFFORTS;
        const reasoningEffort = rawEffort && rawEffort !== 'auto' && validEfforts.includes(rawEffort)
            ? rawEffort
            : undefined;
        const initialPrompt = buildInitialPrompt(config);
        // Step 3: Create session
        let sessionId;
        let spawnHandle;
        if (deps.spawnBackend) {
            const request = {
                agentName: config.agentName,
                prompt: initialPrompt,
                description: `${config.agentName}: ${config.task}`,
                name: config.agentName,
                model,
                ...(reasoningEffort ? { reasoningEffort } : {}),
                background: true,
            };
            const handle = await deps.spawnBackend.spawn(request);
            if (handle.success) {
                spawnHandle = handle;
                sessionId = handle.id;
            }
            else {
                // Graceful degradation (Issue #1377 follow-up): when the platform
                // backend (e.g. App sub-sessions) cannot spawn — concurrency cap,
                // unavailable tool, transient error — fall back to the direct
                // createSession path rather than failing the agent outright. This
                // mirrors the template contract ("if create_session fails, retry
                // with task").
                await deps.eventBus.emit({
                    type: 'session.spawn_fallback',
                    sessionId: undefined,
                    agentName: config.agentName,
                    payload: {
                        agentName: config.agentName,
                        from: deps.spawnBackend.platform,
                        reason: handle.error || 'spawn backend reported failure',
                    },
                    timestamp: new Date(),
                });
                sessionId = await spawnViaCreateSession(deps, config, model, reasoningEffort, initialPrompt);
            }
        }
        else {
            sessionId = await spawnViaCreateSession(deps, config, model, reasoningEffort, initialPrompt);
        }
        // Step 4: Register in session pool
        deps.sessionPool.add({
            id: sessionId,
            agentName: config.agentName,
            status: 'active',
            createdAt: startTime,
        });
        if (deps.spawnBackend && spawnHandle) {
            registerSpawnRelease(deps.spawnBackend, spawnHandle, deps.eventBus);
        }
        // Step 6: Emit spawn success event
        await deps.eventBus.emit({
            type: 'session.created',
            sessionId,
            payload: { agentName: config.agentName, priority: config.priority || 'normal' },
            timestamp: new Date(),
        });
        return {
            agentName: config.agentName,
            sessionId,
            status: 'success',
            startTime,
            endTime: new Date(),
        };
    }
    catch (error) {
        // Error isolation: one spawn failure doesn't affect others
        const errorMessage = error instanceof Error ? error.message : String(error);
        await deps.eventBus.emit({
            type: 'session.error',
            sessionId: undefined,
            payload: { agentName: config.agentName, error: errorMessage },
            timestamp: new Date(),
        });
        return {
            agentName: config.agentName,
            status: 'failed',
            error: errorMessage,
            startTime,
            endTime: new Date(),
        };
    }
}
/**
 * Create a session directly via the injected factory (the "task"/CLI path).
 * Used for the no-backend case and as the fallback when a platform backend
 * fails to spawn.
 */
async function spawnViaCreateSession(deps, config, model, reasoningEffort, initialPrompt) {
    const session = await deps.createSession({
        model,
        clientName: `squad-agent-${config.agentName}`,
        ...(reasoningEffort ? { reasoningEffort } : {}),
    });
    await session.sendMessage({
        prompt: initialPrompt,
        mode: 'immediate',
    });
    return session.sessionId;
}
/**
 * Safety net (Issue #1377 follow-up): max lifetime (ms) for a spawned handle
 * before its concurrency slot is force-released. Guards against sub-sessions
 * that crash silently without emitting a terminal status event, which would
 * otherwise leak their slot forever. Generous by default so long-running
 * autopilot work is not released prematurely.
 */
const DEFAULT_SPAWN_RELEASE_TIMEOUT_MS = 60 * 60 * 1000; // 1 hour
function registerSpawnRelease(backend, handle, eventBus, leakTimeoutMs = DEFAULT_SPAWN_RELEASE_TIMEOUT_MS) {
    let released = false;
    let timer;
    const releaseOnce = () => {
        if (released)
            return;
        released = true;
        if (timer)
            clearTimeout(timer);
        unsubscribeStatus();
        unsubscribeDestroyed();
        unsubscribeError();
        backend.release(handle);
    };
    const unsubscribeStatus = eventBus.on('session.status_changed', (event) => {
        if (event.sessionId !== handle.id)
            return;
        const payload = event.payload;
        const status = payload?.newStatus;
        if (status === 'idle' ||
            status === 'completed' ||
            status === 'error' ||
            status === 'destroyed') {
            releaseOnce();
        }
    });
    const unsubscribeDestroyed = eventBus.on('session.destroyed', (event) => {
        if (event.sessionId === handle.id) {
            releaseOnce();
        }
    });
    const unsubscribeError = eventBus.on('session.error', (event) => {
        if (event.sessionId === handle.id) {
            releaseOnce();
        }
    });
    if (leakTimeoutMs > 0) {
        timer = setTimeout(releaseOnce, leakTimeoutMs);
        // Don't let the safety timer keep the event loop alive on its own.
        if (typeof timer.unref === 'function')
            timer.unref();
    }
}
/**
 * Maximum length (chars) for an interpolated task/context value. Caps prompt
 * bloat and bounds the blast radius of injected content.
 */
const MAX_PROMPT_VALUE_LENGTH = 8000;
/**
 * Defense-in-depth sanitizer for caller-supplied values interpolated into the
 * initial prompt (Issue #1377 follow-up). This is NOT a complete prompt-injection
 * defense — it just reduces the chance that a hostile `task`/`context` can forge
 * our structural markdown markers (e.g. an injected `**Task:**` / `**Context:**`
 * header) or smuggle control characters. It:
 *  - strips control characters (except tab/newline),
 *  - neutralizes leading `**Marker:**`-style bold headers by escaping the `**`,
 *  - caps total length.
 */
function sanitizePromptValue(value) {
    if (!value)
        return value;
    // eslint-disable-next-line no-control-regex
    let out = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    // Neutralize lines that mimic our structural bold headers ("**Word:**").
    out = out.replace(/^(\s*)\*\*([^*\n]+:)\*\*/gm, '$1\\*\\*$2\\*\\*');
    if (out.length > MAX_PROMPT_VALUE_LENGTH) {
        out = out.slice(0, MAX_PROMPT_VALUE_LENGTH) + '\n…[truncated]';
    }
    return out;
}
/**
 * Build the initial prompt message for a spawned agent.
 * Includes task, priority, and optional context.
 */
function buildInitialPrompt(config) {
    const parts = [];
    if (config.priority && config.priority !== 'normal') {
        parts.push(`**Priority:** ${config.priority.toUpperCase()}`);
    }
    parts.push('', `**Task:**`, sanitizePromptValue(config.task));
    if (config.context) {
        parts.push('', `**Context:**`, sanitizePromptValue(config.context));
    }
    return parts.join('\n');
}
// --- Event Aggregation Helper ---
/**
 * Subscribe to all events from a spawned session and forward them
 * to the coordinator's event bus with agent context.
 *
 * @param sessionId - Session ID to subscribe to
 * @param agentName - Agent name for context
 * @param sessionEventEmitter - Session's event emitter (if available)
 * @param coordinatorEventBus - Coordinator's event bus
 */
export function aggregateSessionEvents(sessionId, agentName, sessionEventEmitter, // SquadSession
coordinatorEventBus) {
    // Forward all session events to coordinator's event bus
    const eventTypes = [
        'message.delta',
        'message.complete',
        'tool.start',
        'tool.complete',
        'session.error',
        'session.complete',
    ];
    for (const eventType of eventTypes) {
        if (sessionEventEmitter.on) {
            sessionEventEmitter.on(eventType, (event) => {
                coordinatorEventBus.emit({
                    type: eventType,
                    sessionId,
                    payload: { agentName, ...event },
                    timestamp: new Date(),
                });
            });
        }
    }
}
//# sourceMappingURL=fan-out.js.map