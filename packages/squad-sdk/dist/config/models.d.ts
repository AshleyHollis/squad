/**
 * Model Configuration & Registry
 *
 * Defines the full model catalog and provides model lookup, fallback chains,
 * and availability checking. Implements the model tier system from squad.agent.md.
 *
 * @module config/models
 */
import type { StorageProvider } from '../storage/index.js';
import type { ModelId, ModelTier } from '../runtime/config.js';
import type { SquadReasoningEffort } from '../adapter/types.js';
/**
 * Per-token pricing in USD.
 */
export interface ModelPricing {
    /** Cost per input token in USD */
    inputPerToken: number;
    /** Cost per output token in USD */
    outputPerToken: number;
}
/**
 * Model capability information.
 */
export interface ModelInfo {
    /** Model identifier */
    id: ModelId;
    /** Model tier */
    tier: ModelTier;
    /** Provider (anthropic, openai, google) */
    provider: 'anthropic' | 'openai' | 'google';
    /** Model family */
    family: 'claude' | 'gpt' | 'gemini';
    /** Supports vision/multimodal input */
    vision?: boolean;
    /** Typical use cases */
    useCases?: string[];
    /** Relative cost (1-10 scale, 10 = most expensive) */
    cost?: number;
    /** Relative speed (1-10 scale, 10 = fastest) */
    speed?: number;
    /** Per-token pricing in USD (if known) */
    pricing?: ModelPricing;
}
/**
 * Full model catalog from squad.agent.md.
 */
export declare const MODEL_CATALOG: ModelInfo[];
/**
 * Default fallback chains per tier from squad.agent.md.
 */
export declare const DEFAULT_FALLBACK_CHAINS: Record<ModelTier, ModelId[]>;
/**
 * Model registry for lookups and availability checking.
 */
export declare class ModelRegistry {
    private catalog;
    private tierIndex;
    private providerIndex;
    constructor(catalog?: ModelInfo[]);
    /**
     * Gets model information by ID.
     *
     * @param id - Model identifier
     * @returns Model info if found, null otherwise
     */
    getModelInfo(id: ModelId): ModelInfo | null;
    /**
     * Checks if a model is available in the catalog.
     *
     * @param id - Model identifier
     * @returns True if model exists in catalog
     */
    isModelAvailable(id: ModelId): boolean;
    /**
     * Gets all models for a specific tier.
     *
     * @param tier - Model tier
     * @returns Array of models in that tier
     */
    getModelsByTier(tier: ModelTier): ModelInfo[];
    /**
     * Gets all models from a specific provider.
     *
     * @param provider - Provider name
     * @returns Array of models from that provider
     */
    getModelsByProvider(provider: string): ModelInfo[];
    /**
     * Gets the fallback chain for a specific tier.
     *
     * @param tier - Model tier
     * @param preferSameProvider - If true, prefer models from same provider
     * @param currentModel - Current model (for provider preference)
     * @returns Ordered array of fallback model IDs
     */
    getFallbackChain(tier: ModelTier, preferSameProvider?: boolean, currentModel?: ModelId): ModelId[];
    /**
     * Gets the next fallback model in the chain.
     *
     * @param currentModel - Current model that failed
     * @param tier - Model tier
     * @param attemptedModels - Models already attempted
     * @returns Next fallback model ID, or null if chain exhausted
     */
    getNextFallback(currentModel: ModelId, tier: ModelTier, attemptedModels?: Set<ModelId>): ModelId | null;
    /**
     * Gets model recommendations based on use case.
     *
     * @param useCase - Desired use case
     * @param tier - Optional tier constraint
     * @returns Recommended models sorted by relevance
     */
    getRecommendedModels(useCase: string, tier?: ModelTier): ModelInfo[];
    /**
     * Gets all model IDs in the catalog.
     *
     * @returns Array of all model IDs
     */
    getAllModelIds(): ModelId[];
    /**
     * Gets catalog statistics.
     *
     * @returns Catalog stats
     */
    getStats(): {
        total: number;
        byTier: Record<ModelTier, number>;
        byProvider: Record<string, number>;
    };
}
/**
 * Default model registry instance.
 */
export declare const defaultRegistry: ModelRegistry;
/**
 * Gets model information by ID (convenience function).
 */
export declare function getModelInfo(id: ModelId): ModelInfo | null;
/**
 * Gets fallback chain for a tier (convenience function).
 */
export declare function getFallbackChain(tier: ModelTier): ModelId[];
/**
 * Checks if model is available (convenience function).
 */
export declare function isModelAvailable(id: ModelId): boolean;
/**
 * Estimate the cost of a model invocation based on token counts and
 * the SDK's built-in pricing table.
 *
 * @returns Estimated cost in USD, or 0 if pricing is unavailable for the model.
 */
export declare function estimateCost(model: string, inputTokens: number, outputTokens: number): number;
/**
 * Economy mode model map: normal model → cheaper alternative.
 *
 * Applied at Layer 3 (task-aware auto) and Layer 4 (default) when
 * economy mode is active. Layers 0–2 (explicit preferences) are
 * never substituted — the user's explicit choice always wins.
 *
 * Table source: issue #500
 */
export declare const ECONOMY_MODEL_MAP: Record<string, string>;
/**
 * Applies economy mode substitution to a model ID.
 * Returns the cheaper economy alternative, or the original if no mapping exists.
 */
export declare function applyEconomyMode(model: string): string;
/**
 * Shape of model preference fields within `.squad/config.json`.
 */
export interface ModelPreferenceConfig {
    defaultModel?: string;
    agentModelOverrides?: Record<string, string>;
    economyMode?: boolean;
    defaultReasoningEffort?: string;
    agentReasoningEffortOverrides?: Record<string, string>;
}
/**
 * Reads the economy mode setting from `.squad/config.json`.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @returns True if economyMode is enabled, false otherwise
 */
export declare function readEconomyMode(squadDir: string, storage?: StorageProvider): boolean;
/**
 * Writes the economy mode setting to `.squad/config.json`.
 * Merges with existing config — does not overwrite other fields.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @param enabled - Whether economy mode should be enabled
 */
export declare function writeEconomyMode(squadDir: string, enabled: boolean, storage?: StorageProvider): void;
/**
 * Reads the persistent model preference from `.squad/config.json`.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @returns The defaultModel string if set, or null
 */
export declare function readModelPreference(squadDir: string, storage?: StorageProvider): string | null;
/**
 * Read the active Copilot CLI model when the host exposes it.
 *
 * The explicit environment value wins, followed by COPILOT_HOME and the
 * conventional per-user settings file. Callers opt into this lookup so the
 * normal model resolver remains deterministic in non-Copilot clients.
 */
export declare function readCopilotSessionModel(storage?: StorageProvider): string | null;
/**
 * Reads per-agent model overrides from `.squad/config.json`.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @returns Record of agent name → model ID, or empty object
 */
export declare function readAgentModelOverrides(squadDir: string, storage?: StorageProvider): Record<string, string>;
/**
 * Writes a persistent model preference to `.squad/config.json`.
 * Merges with existing config — does not overwrite other fields.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @param model - Model ID to persist, or null to clear
 */
export declare function writeModelPreference(squadDir: string, model: string | null, storage?: StorageProvider): void;
/**
 * Writes per-agent model overrides to `.squad/config.json`.
 * Merges with existing config — does not overwrite other fields.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @param overrides - Record of agent name → model ID, or null to clear
 */
export declare function writeAgentModelOverrides(squadDir: string, overrides: Record<string, string> | null, storage?: StorageProvider): void;
/**
 * Valid reasoning effort levels, ordered from lowest to highest.
 * "auto" is a permitted stored sentinel that resolvers treat as "not set".
 * Canonical runtime list — import this instead of duplicating. The `satisfies`
 * clause keeps it in lock-step with the canonical {@link SquadReasoningEffort} type.
 */
export declare const VALID_REASONING_EFFORTS: readonly ["low", "medium", "high", "xhigh"];
/** Canonical reasoning-effort union (alias of {@link SquadReasoningEffort}). */
export type ValidReasoningEffort = SquadReasoningEffort;
/**
 * Clamp a requested reasoning effort to the highest level supported by the model.
 *
 * If the model does not support reasoning effort at all (empty or missing
 * supportedEfforts), returns undefined. If the requested effort is within
 * the model's supported range, returns it unchanged. Otherwise, returns the
 * highest effort the model supports.
 *
 * Deliberate: when the requested effort is *below* the model's minimum
 * supported level (e.g. "low" against a model that only supports ["high"]),
 * it is clamped UP to that minimum so a reasoning-capable model always
 * receives a valid level rather than undefined. This upward clamp is
 * intentional — see the clampReasoningEffort tests in model-preference.test.ts.
 *
 * @param requested - The reasoning effort the user/charter requested
 * @param supportedEfforts - The model's supportedReasoningEfforts from listModels()
 * @returns The clamped effort, or undefined if the model doesn't support reasoning effort
 */
export declare function clampReasoningEffort(requested: string | undefined, supportedEfforts: string[] | undefined): string | undefined;
/**
 * Reads the persistent reasoning effort preference from `.squad/config.json`.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @returns The defaultReasoningEffort string if set, or null
 */
export declare function readReasoningEffort(squadDir: string, storage?: StorageProvider): string | null;
/**
 * Reads per-agent reasoning effort overrides from `.squad/config.json`.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @returns Record of agent name → reasoning effort, or empty object
 */
export declare function readAgentReasoningEffortOverrides(squadDir: string, storage?: StorageProvider): Record<string, string>;
/**
 * Writes a persistent reasoning effort preference to `.squad/config.json`.
 * Merges with existing config — does not overwrite other fields.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @param effort - Reasoning effort to persist, or null to clear
 */
export declare function writeReasoningEffort(squadDir: string, effort: string | null, storage?: StorageProvider): void;
/**
 * Writes per-agent reasoning effort overrides to `.squad/config.json`.
 * Merges with existing config — does not overwrite other fields.
 *
 * @param squadDir - Path to the `.squad/` directory
 * @param overrides - Record of agent name → reasoning effort, or null to clear
 */
export declare function writeAgentReasoningEffortOverrides(squadDir: string, overrides: Record<string, string> | null, storage?: StorageProvider): void;
/**
 * Resolves the effective reasoning effort for an agent spawn.
 * Uses a layered priority system matching the model resolution pattern:
 *   Layer 0a: Per-agent persistent override (.squad/config.json agentReasoningEffortOverrides)
 *   Layer 0b: Global persistent config (.squad/config.json defaultReasoningEffort)
 *   Layer 1: Spawn-time override (caller-provided)
 *   Layer 2: Charter preference (agent's ## Model → **Reasoning Effort:** field)
 *   Layer 3: Default (undefined — let SDK/API decide)
 *
 * The value "auto" at any layer is treated as "not set" and falls through.
 *
 * When `supportedEfforts` is provided (from the model's capabilities via
 * listModels()), the resolved effort is clamped to the highest level the
 * model supports. This prevents API errors when a user requests e.g.
 * "xhigh" on a model that only supports up to "high".
 *
 * @param options - Resolution inputs
 * @returns Resolved reasoning effort string, or undefined if unset
 */
export declare function resolveReasoningEffort(options: {
    agentName?: string;
    squadDir?: string;
    spawnOverride?: string | null;
    charterPreference?: string | null;
    /** Model's supportedReasoningEfforts from listModels(). When provided, clamps the result. */
    supportedEfforts?: string[];
    storage?: StorageProvider;
}): string | undefined;
/**
 * Resolves the effective model for an agent spawn using the 5-layer hierarchy:
 *   Layer 0: Persistent config (.squad/config.json defaultModel)
 *   Layer 1: Session-wide user directive ("always use opus")
 *   Layer 2: Charter preference (agent's ## Model section)
 *   Layer 3: Task-aware auto-selection (code → sonnet, docs → haiku)
 *   Layer 4: Default (claude-haiku-4.5)
 *
 * Per-agent overrides from config.json take priority over the global defaultModel.
 *
 * Economy mode modifier: when active (via economyMode option or config.json),
 * shifts model selection at Layer 3 and Layer 4 to cheaper alternatives per
 * ECONOMY_MODEL_MAP. Layers 0–2 (explicit user preferences) are never overridden.
 *
 * @param options - Resolution inputs
 * @returns Resolved model ID
 */
export declare function resolveModel(options: {
    agentName?: string;
    squadDir?: string;
    sessionDirective?: string | null;
    charterPreference?: string | null;
    taskModel?: string | null;
    /** When true, apply economy mode substitution at Layer 3/4. Overrides config. */
    economyMode?: boolean;
    /** Storage provider for config file access. */
    storage?: StorageProvider;
}): string;
//# sourceMappingURL=models.d.ts.map