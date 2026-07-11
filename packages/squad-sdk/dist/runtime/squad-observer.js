/**
 * Squad Observer — File watcher for .squad/ directory changes (Issue #268)
 *
 * Monitors the .squad/ directory for file changes and emits OTel spans
 * and EventBus events for real-time observability of squad state changes.
 * Ported from paulyuk/squad#1.
 *
 * @module runtime/squad-observer
 */
// fs.watch and fs.FSWatcher retained — not in StorageProvider scope
import { lstatSync, readdirSync, watch } from 'node:fs';
import path from 'node:path';
import { FSStorageProvider } from '../storage/fs-storage-provider.js';
const storage = new FSStorageProvider();
import { SpanStatusCode } from './otel-api.js';
import { getTracer } from './otel.js';
// ============================================================================
// Category classification
// ============================================================================
/**
 * Classify a file path within .squad/ into a category.
 */
export function classifyFile(relativePath) {
    const normalized = relativePath.replace(/\\/g, '/');
    if (normalized.startsWith('agents/'))
        return 'agent';
    if (normalized.startsWith('casting/'))
        return 'casting';
    if (normalized.startsWith('skills/'))
        return 'skill';
    if (normalized.startsWith('decisions/') || normalized === 'decisions.md')
        return 'decision';
    if (normalized === 'config.json' || normalized === 'team.md' || normalized.startsWith('config/'))
        return 'config';
    return 'unknown';
}
// ============================================================================
// Observer implementation
// ============================================================================
/**
 * File watcher that monitors .squad/ directory and emits OTel events.
 *
 * Usage:
 * ```typescript
 * const observer = new SquadObserver({
 *   squadDir: '/path/to/.squad',
 *   eventBus: myEventBus,
 * });
 * observer.start();
 * // ... later
 * observer.stop();
 * ```
 */
export class SquadObserver {
    config;
    watcher;
    debounceTimers = new Map();
    running = false;
    constructor(config) {
        this.config = {
            squadDir: config.squadDir,
            eventBus: config.eventBus,
            debounceMs: config.debounceMs ?? 200,
        };
    }
    /**
     * Start watching the .squad/ directory for changes.
     * Emits OTel spans and EventBus events for each detected change.
     */
    start() {
        if (this.running)
            return;
        if (!storage.existsSync(this.config.squadDir)) {
            throw new Error(`Squad directory not found: ${this.config.squadDir}`);
        }
        const tracer = getTracer('squad-observer');
        const span = tracer.startSpan('squad.observer.start', {
            attributes: {
                'squad.dir': this.config.squadDir,
                'debounce_ms': this.config.debounceMs,
            },
        });
        try {
            this.watcher = watch(this.config.squadDir, { recursive: true }, (eventType, filename) => {
                if (!filename)
                    return;
                // Skip high-churn directories that don't affect squad state
                const normalized = filename.replace(/\\/g, '/');
                if (normalized.startsWith('orchestration-log/') || normalized.startsWith('.git/'))
                    return;
                this.handleChange(eventType, filename);
            });
            this.watcher.on('error', (err) => {
                const errSpan = tracer.startSpan('squad.observer.error', {
                    attributes: { 'error.message': err.message },
                });
                errSpan.setStatus({ code: SpanStatusCode.ERROR, message: err.message });
                errSpan.recordException(err);
                errSpan.end();
            });
            this.running = true;
            span.end();
        }
        catch (err) {
            const error = err instanceof Error ? err : new Error(String(err));
            span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
            span.recordException(error);
            span.end();
            throw err;
        }
    }
    /**
     * Stop watching and clean up.
     */
    stop() {
        if (!this.running)
            return;
        const tracer = getTracer('squad-observer');
        const span = tracer.startSpan('squad.observer.stop');
        // Clear all pending debounce timers
        for (const timer of this.debounceTimers.values()) {
            clearTimeout(timer);
        }
        this.debounceTimers.clear();
        this.watcher?.close();
        this.watcher = undefined;
        this.running = false;
        span.end();
    }
    /** Whether the observer is currently running. */
    get isRunning() {
        return this.running;
    }
    // --------------------------------------------------------------------------
    // Internal
    // --------------------------------------------------------------------------
    handleChange(eventType, filename) {
        // Debounce rapid changes to the same file
        const existing = this.debounceTimers.get(filename);
        if (existing)
            clearTimeout(existing);
        this.debounceTimers.set(filename, setTimeout(() => {
            this.debounceTimers.delete(filename);
            this.processChange(filename);
        }, this.config.debounceMs));
    }
    processChange(filename) {
        const relativePath = this.resolveChangedRelativePath(filename);
        const squadDirName = path.basename(this.config.squadDir);
        if (!relativePath || relativePath === squadDirName)
            return;
        const absolutePath = path.join(this.config.squadDir, relativePath);
        const category = classifyFile(relativePath);
        const exists = storage.existsSync(absolutePath);
        // Determine change type — basic heuristic since fs.watch doesn't tell us
        const changeType = exists ? 'modified' : 'deleted';
        const change = {
            relativePath,
            absolutePath,
            changeType,
            category,
            timestamp: new Date(),
        };
        // Emit OTel span
        this.emitSpan(change);
        // Emit EventBus event
        if (this.config.eventBus) {
            this.emitEvent(change);
        }
    }
    resolveChangedRelativePath(filename) {
        const normalized = filename.replace(/\\/g, '/');
        const squadDirName = path.basename(this.config.squadDir);
        const withoutSquadPrefix = normalized.startsWith(`${squadDirName}/`)
            ? normalized.slice(squadDirName.length + 1)
            : normalized;
        if (classifyFile(withoutSquadPrefix) !== 'unknown')
            return withoutSquadPrefix;
        if (normalized === squadDirName) {
            return this.findMostRecentlyModifiedFile(this.config.squadDir) ?? withoutSquadPrefix;
        }
        return withoutSquadPrefix;
    }
    findMostRecentlyModifiedFile(dir, relativeTo = dir) {
        let newest = null;
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return null;
        }
        for (const entry of entries) {
            if (entry.isSymbolicLink())
                continue;
            const absolutePath = path.join(dir, entry.name);
            let stat;
            try {
                stat = lstatSync(absolutePath);
            }
            catch {
                continue;
            }
            if (stat.isSymbolicLink())
                continue;
            if (stat.isDirectory()) {
                const nested = this.findMostRecentlyModifiedFile(absolutePath, relativeTo);
                if (!nested)
                    continue;
                try {
                    const nestedStat = lstatSync(path.join(relativeTo, nested));
                    if (!nestedStat.isSymbolicLink() && (!newest || nestedStat.mtimeMs > newest.mtimeMs)) {
                        newest = { relativePath: nested, mtimeMs: nestedStat.mtimeMs };
                    }
                }
                catch {
                    continue;
                }
                continue;
            }
            const relativePath = path.relative(relativeTo, absolutePath).replace(/\\/g, '/');
            if (!newest || stat.mtimeMs > newest.mtimeMs) {
                newest = { relativePath, mtimeMs: stat.mtimeMs };
            }
        }
        return newest?.relativePath ?? null;
    }
    emitSpan(change) {
        const tracer = getTracer('squad-observer');
        const span = tracer.startSpan('squad.observer.file_change', {
            attributes: {
                'file.path': change.relativePath,
                'file.category': change.category,
                'change.type': change.changeType,
            },
        });
        span.end();
    }
    emitEvent(change) {
        if (!this.config.eventBus)
            return;
        // Map file categories to appropriate event types
        const event = {
            type: 'agent:milestone',
            agentName: change.category === 'agent' ? path.basename(path.dirname(change.relativePath)) : undefined,
            payload: {
                action: 'file_change',
                file: change.relativePath,
                category: change.category,
                changeType: change.changeType,
            },
            timestamp: change.timestamp,
        };
        // Fire and forget — errors handled by EventBus
        void this.config.eventBus.emit(event);
    }
}
//# sourceMappingURL=squad-observer.js.map