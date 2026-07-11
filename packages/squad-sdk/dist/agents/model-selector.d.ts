/**
 * Per-Agent Model Selection (M1-9) + Model Fallback (M3-5, Issue #145)
 */
import type { EventBus } from '../runtime/event-bus.js';
/**
 * Task types that influence model selection.
 */
export type TaskType = 'code' | 'prompt' | 'docs' | 'visual' | 'planning' | 'mechanical';
/**
 * Model tier classification.
 */
export type ModelTier = 'premium' | 'standard' | 'fast';
/**
 * Source of the model resolution.
 */
export type ModelResolutionSource = 'user-override' | 'host-session' | 'charter' | 'task-auto' | 'default';
/**
 * Options for model resolution.
 */
export interface ModelResolutionOptions {
    /** User-specified model override */
    userOverride?: string;
    /** Model preference from agent's charter (## Model section) */
    charterPreference?: string;
    /** Type of task being performed */
    taskType: TaskType;
    /** Agent role (for context) */
    agentRole?: string;
    /** When true, apply economy mode substitution at Layer 3/4 */
    economyMode?: boolean;
    /**
     * When true, opt INTO Copilot CLI host session model auto-detection
     * (reads `COPILOT_MODEL` env / `~/.copilot/settings.json`). Defaults to
     * false so the function stays a pure resolver — production call sites
     * (CLI spawn flow) explicitly opt in.
     */
    detectHostSession?: boolean;
}
/**
 * Result of model resolution.
 */
export interface ResolvedModel {
    /** Selected model identifier */
    model: string;
    /** Model tier classification */
    tier: ModelTier;
    /** Source that determined the model */
    source: ModelResolutionSource;
    /** Fallback chain for this tier */
    fallbackChain: string[];
}
/**
 * Resolve the appropriate model using the 5-layer priority system.
 *
 * Layers (first match wins):
 *   Layer 1: User-specified override
 *   Layer 1.5: Copilot CLI host session model (COPILOT_MODEL env / settings.json)
 *   Layer 2: Charter preference
 *   Layer 3: Task-aware auto-selection
 *   Layer 4: Default
 *
 * @param options - Model resolution options
 * @returns Resolved model with tier and fallback chain
 */
export declare function resolveModel(options: ModelResolutionOptions): ResolvedModel;
export declare function inferTierFromModel(model: string): ModelTier;
export declare function isTierFallbackAllowed(fromTier: ModelTier, toTier: ModelTier, allowCrossTier: boolean): boolean;
export interface FallbackAttempt {
    model: string;
    tier: ModelTier;
    error: string;
    timestamp: Date;
}
export interface FallbackResult<T> {
    value: T;
    model: string;
    tier: ModelTier;
    attempts: FallbackAttempt[];
    didFallback: boolean;
}
export interface FallbackExecutorConfig {
    allowCrossTier?: boolean;
    eventBus?: EventBus;
}
export declare class ModelFallbackExecutor {
    private allowCrossTier;
    private eventBus?;
    private history;
    constructor(config?: FallbackExecutorConfig);
    execute<T>(resolved: ResolvedModel, agentName: string, fn: (model: string) => Promise<T>): Promise<FallbackResult<T>>;
    getHistory(agentName: string): FallbackAttempt[];
    clearHistory(): void;
    private buildCandidateList;
    private emitEvent;
}
//# sourceMappingURL=model-selector.d.ts.map