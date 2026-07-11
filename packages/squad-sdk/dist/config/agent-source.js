/**
 * Agent Source Registry
 * Pluggable agent discovery and loading
 */
import * as path from 'path';
import { FSStorageProvider } from '../storage/index.js';
import { mapWithLimit, mapWithLimitSettled } from '../utils/map-with-limit.js';
/** Directories to scan for agents, in priority order. */
const AGENT_DIRS = ['.squad/agents', '.ai-team/agents'];
/**
 * Bounded concurrency for parallel charter discovery.
 *
 * - LOCAL_LIST_CONCURRENCY: filesystem reads are cheap individually but the
 *   default ulimit on file descriptors is finite. 8 leaves headroom for the
 *   rest of the SDK while still saturating typical 5-10 agent teams.
 * - GITHUB_LIST_CONCURRENCY: GitHub REST API has secondary rate limits on
 *   burst concurrency; 5 stays well clear of those thresholds for typical
 *   team sizes while removing the serial-await bottleneck.
 */
const LOCAL_LIST_CONCURRENCY = 8;
const GITHUB_LIST_CONCURRENCY = 5;
/**
 * Parse charter.md content to extract agent metadata.
 */
export function parseCharterMetadata(content) {
    const result = {};
    const identityMatch = content.match(/##\s+Identity\s*\n([\s\S]*?)(?=\n##|\n---|$)/i);
    if (identityMatch) {
        const section = identityMatch[1];
        const nameMatch = section.match(/\*\*Name:\*\*\s*(.+)/i);
        if (nameMatch)
            result.name = nameMatch[1].trim();
        const roleMatch = section.match(/\*\*Role:\*\*\s*(.+)/i);
        if (roleMatch)
            result.role = roleMatch[1].trim();
        const expertiseMatch = section.match(/\*\*Expertise:\*\*\s*(.+)/i);
        if (expertiseMatch) {
            result.skills = expertiseMatch[1].split(',').map(s => s.trim()).filter(Boolean);
        }
    }
    const modelMatch = content.match(/##\s+Model\s*\n([\s\S]*?)(?=\n##|\n---|$)/i);
    if (modelMatch) {
        const preferredMatch = modelMatch[1].match(/\*\*Preferred:\*\*\s*(.+)/i);
        if (preferredMatch)
            result.model = preferredMatch[1].trim();
    }
    const toolsMatch = content.match(/##\s+Tools?\s*\n([\s\S]*?)(?=\n##|\n---|$)/i);
    if (toolsMatch) {
        result.tools = toolsMatch[1]
            .split('\n')
            .map(line => {
            const m = line.match(/^\s*[-*]\s+`?([^`\s]+)`?/);
            return m ? m[1].trim() : null;
        })
            .filter((t) => t !== null);
    }
    return result;
}
export class LocalAgentSource {
    basePath;
    storage;
    state;
    name = 'local';
    type = 'local';
    constructor(basePath, storage = new FSStorageProvider(), state) {
        this.basePath = basePath;
        this.storage = storage;
        this.state = state;
    }
    /**
     * Resolve the agents directory, preferring .squad/agents over .ai-team/agents.
     */
    async resolveAgentsDir() {
        for (const dir of AGENT_DIRS) {
            const fullPath = path.join(this.basePath, dir);
            if (await this.storage.isDirectory(fullPath))
                return fullPath;
        }
        return null;
    }
    async listAgents() {
        // Use SquadState agents collection when available
        if (this.state) {
            try {
                const names = await this.state.agents.list();
                // Parallelise the per-agent charter reads. Each call hits the
                // storage backend (FS or otherwise). Order is preserved so the
                // resulting manifest list matches the prior sequential behavior.
                const results = await mapWithLimitSettled(names, LOCAL_LIST_CONCURRENCY, async (entryName) => {
                    const content = await this.state.agents.get(entryName).charter();
                    const meta = parseCharterMetadata(content);
                    return {
                        name: meta.name || entryName,
                        role: meta.role || 'agent',
                        source: 'local',
                    };
                });
                return results
                    .filter((r) => r.status === 'fulfilled')
                    .map((r) => r.value);
            }
            catch {
                // Fall through to raw StorageProvider path
            }
        }
        // Fallback: raw StorageProvider scan
        const agentsDir = await this.resolveAgentsDir();
        if (!agentsDir)
            return [];
        let entries;
        try {
            entries = await this.storage.list(agentsDir);
        }
        catch {
            return [];
        }
        // For the raw storage fallback, the prior implementation did NOT
        // catch per-item errors from isDirectory()/read() — they propagated
        // to the caller. Use mapWithLimit (fast-fail) here so a permission
        // error or backend outage surfaces as a thrown error instead of
        // silently producing a partial list.
        const dirFlags = await mapWithLimit(entries, LOCAL_LIST_CONCURRENCY, async (entryName) => {
            const entryPath = path.join(agentsDir, entryName);
            return (await this.storage.isDirectory(entryPath)) ? entryName : null;
        });
        const candidates = dirFlags.filter((name) => name !== null);
        const manifests = await mapWithLimit(candidates, LOCAL_LIST_CONCURRENCY, async (entryName) => {
            const charterPath = path.join(agentsDir, entryName, 'charter.md');
            const content = await this.storage.read(charterPath);
            if (!content)
                return null;
            const meta = parseCharterMetadata(content);
            return {
                name: meta.name || entryName,
                role: meta.role || 'agent',
                source: 'local',
            };
        });
        return manifests.filter((m) => m !== null);
    }
    async getAgent(name) {
        // Use SquadState agents collection when available
        if (this.state) {
            try {
                const handle = this.state.agents.get(name);
                const charter = await handle.charter();
                const meta = parseCharterMetadata(charter);
                // Read history via raw storage (history parsing is more granular in shadow module)
                const agentsDir = await this.resolveAgentsDir();
                const history = agentsDir
                    ? await this.storage.read(path.join(agentsDir, name, 'history.md'))
                    : undefined;
                return {
                    name: meta.name || name,
                    role: meta.role || 'agent',
                    source: 'local',
                    charter,
                    model: meta.model,
                    tools: meta.tools,
                    skills: meta.skills,
                    history,
                };
            }
            catch {
                // Agent not found via state, fall through
            }
        }
        // Fallback: raw StorageProvider
        const agentsDir = await this.resolveAgentsDir();
        if (!agentsDir)
            return null;
        const charterPath = path.join(agentsDir, name, 'charter.md');
        const charter = await this.storage.read(charterPath);
        if (!charter)
            return null;
        const meta = parseCharterMetadata(charter);
        // Optionally read history.md
        const history = await this.storage.read(path.join(agentsDir, name, 'history.md'));
        return {
            name: meta.name || name,
            role: meta.role || 'agent',
            source: 'local',
            charter,
            model: meta.model,
            tools: meta.tools,
            skills: meta.skills,
            history,
        };
    }
    async getCharter(name) {
        // Use SquadState agents collection when available
        if (this.state) {
            try {
                return await this.state.agents.get(name).charter();
            }
            catch {
                return null;
            }
        }
        // Fallback: raw StorageProvider
        const agentsDir = await this.resolveAgentsDir();
        if (!agentsDir)
            return null;
        return await this.storage.read(path.join(agentsDir, name, 'charter.md')) ?? null;
    }
}
/** Parse "owner/repo" format into components. */
function parseOwnerRepo(repo) {
    const parts = repo.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
        throw new Error(`Invalid repo format "${repo}": expected "owner/repo"`);
    }
    return { owner: parts[0], repo: parts[1] };
}
export class GitHubAgentSource {
    name = 'github';
    type = 'github';
    owner;
    repoName;
    branch;
    pathPrefix;
    fetcher;
    constructor(repo, options) {
        const parsed = parseOwnerRepo(repo);
        this.owner = parsed.owner;
        this.repoName = parsed.repo;
        this.branch = options?.ref;
        this.pathPrefix = options?.pathPrefix ?? '.squad/agents';
        this.fetcher = options?.fetcher ?? createDefaultFetcher();
    }
    async listAgents() {
        const entries = await this.fetcher.listDirectory(this.owner, this.repoName, this.pathPrefix, this.branch);
        const dirs = entries.filter(e => e.type === 'dir');
        // Bounded concurrency to avoid GitHub secondary rate limits on burst
        // requests. Five in flight is a conservative ceiling that comfortably
        // covers typical 5-10 agent teams without serial latency, while still
        // far below GitHub's secondary-limit thresholds.
        //
        // Use mapWithLimit (fast-fail) — not mapWithLimitSettled — so 403
        // / rate-limit / auth / network errors surface to the caller instead
        // of being silently dropped. The original `for...await` loop also
        // propagated these errors. Only "charter content is empty" is
        // expected/skipped via the `return null` path.
        const manifests = await mapWithLimit(dirs, GITHUB_LIST_CONCURRENCY, async (dir) => {
            const charterPath = `${this.pathPrefix}/${dir.name}/charter.md`;
            const content = await this.fetcher.getFileContent(this.owner, this.repoName, charterPath, this.branch);
            if (!content)
                return null;
            const meta = parseCharterMetadata(content);
            return {
                name: meta.name || dir.name,
                role: meta.role || 'agent',
                source: 'github',
            };
        });
        return manifests.filter((m) => m !== null);
    }
    async getAgent(name) {
        const charterPath = `${this.pathPrefix}/${name}/charter.md`;
        const charter = await this.fetcher.getFileContent(this.owner, this.repoName, charterPath, this.branch);
        if (!charter)
            return null;
        const meta = parseCharterMetadata(charter);
        let history;
        const historyPath = `${this.pathPrefix}/${name}/history.md`;
        const historyContent = await this.fetcher.getFileContent(this.owner, this.repoName, historyPath, this.branch);
        if (historyContent)
            history = historyContent;
        return {
            name: meta.name || name,
            role: meta.role || 'agent',
            source: 'github',
            charter,
            model: meta.model,
            tools: meta.tools,
            skills: meta.skills,
            history,
        };
    }
    async getCharter(name) {
        const charterPath = `${this.pathPrefix}/${name}/charter.md`;
        return this.fetcher.getFileContent(this.owner, this.repoName, charterPath, this.branch);
    }
}
/** Default fetcher that returns empty results when no real fetcher is configured. */
function createDefaultFetcher() {
    return {
        async listDirectory() {
            return [];
        },
        async getFileContent() {
            return null;
        },
    };
}
export class MarketplaceAgentSource {
    apiEndpoint;
    name = 'marketplace';
    type = 'marketplace';
    constructor(apiEndpoint) {
        this.apiEndpoint = apiEndpoint;
    }
    async listAgents() {
        return [];
    }
    async getAgent(name) {
        return null;
    }
    async getCharter(name) {
        return null;
    }
}
export class AgentRegistry {
    sources = new Map();
    register(source) {
        this.sources.set(source.name, source);
    }
    unregister(name) {
        return this.sources.delete(name);
    }
    getSource(name) {
        return this.sources.get(name);
    }
    async listAllAgents() {
        const results = await Promise.all(Array.from(this.sources.values()).map(s => s.listAgents()));
        return results.flat();
    }
    async findAgent(name) {
        for (const source of this.sources.values()) {
            const agent = await source.getAgent(name);
            if (agent)
                return agent;
        }
        return null;
    }
    async getCharter(name) {
        for (const source of this.sources.values()) {
            const charter = await source.getCharter(name);
            if (charter)
                return charter;
        }
        return null;
    }
}
//# sourceMappingURL=agent-source.js.map