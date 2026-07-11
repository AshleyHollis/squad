/**
 * Communication adapter factory — creates the right adapter based on config.
 *
 * Reads `.squad/config.json` for the `communications` section.
 * Falls back to FileLog (always available) if nothing is configured.
 *
 * @module platform/comms
 */
import { join } from 'node:path';
import { FSStorageProvider } from '../storage/fs-storage-provider.js';
import { FileLogCommunicationAdapter } from './comms-file-log.js';
import { GitHubDiscussionsCommunicationAdapter } from './comms-github-discussions.js';
import { ADODiscussionCommunicationAdapter } from './comms-ado-discussions.js';
import { detectPlatform, getRemoteUrl, parseGitHubRemote, parseAzureDevOpsRemote } from './detect.js';
const storage = new FSStorageProvider();
/**
 * Read communication config from `.squad/config.json`.
 */
function readCommsConfig(repoRoot) {
    const configPath = join(repoRoot, '.squad', 'config.json');
    if (!storage.existsSync(configPath))
        return undefined;
    try {
        const raw = storage.readSync(configPath) ?? '';
        const parsed = JSON.parse(raw);
        if (parsed.communications && typeof parsed.communications === 'object') {
            return parsed.communications;
        }
    }
    catch { /* ignore */ }
    return undefined;
}
/**
 * Create a communication adapter based on config or auto-detection.
 *
 * Priority:
 * 1. Explicit config in `.squad/config.json` → `communications.channel`
 * 2. Auto-detect from platform: GitHub → GitHubDiscussions, ADO → ADOWorkItemDiscussions
 * 3. Fallback: FileLog (always works)
 */
export async function createCommunicationAdapter(repoRoot) {
    const config = readCommsConfig(repoRoot);
    // Explicit config wins
    if (config?.channel) {
        return createAdapterByChannel(config.channel, repoRoot, config);
    }
    // Auto-detect from platform
    const platform = detectPlatform(repoRoot);
    const remoteUrl = getRemoteUrl(repoRoot);
    if (platform === 'github' && remoteUrl) {
        const info = parseGitHubRemote(remoteUrl);
        if (info) {
            return new GitHubDiscussionsCommunicationAdapter(info.owner, info.repo);
        }
    }
    if (platform === 'azure-devops' && remoteUrl) {
        const info = parseAzureDevOpsRemote(remoteUrl);
        if (info) {
            // Read ADO config for org/project override
            const configPath = join(repoRoot, '.squad', 'config.json');
            let adoOrg = info.org;
            let adoProject = info.project;
            if (storage.existsSync(configPath)) {
                try {
                    const raw = storage.readSync(configPath) ?? '';
                    const parsed = JSON.parse(raw);
                    const ado = parsed.ado;
                    if (ado?.org && typeof ado.org === 'string')
                        adoOrg = ado.org;
                    if (ado?.project && typeof ado.project === 'string')
                        adoProject = ado.project;
                }
                catch { /* ignore */ }
            }
            return new ADODiscussionCommunicationAdapter(adoOrg, adoProject);
        }
    }
    // Fallback: file-based logging (always available)
    return new FileLogCommunicationAdapter(repoRoot);
}
async function createAdapterByChannel(channel, repoRoot, config) {
    const remoteUrl = getRemoteUrl(repoRoot);
    switch (channel) {
        case 'github-discussions': {
            if (!remoteUrl)
                throw new Error('No git remote — cannot create GitHub Discussions adapter');
            const info = parseGitHubRemote(remoteUrl);
            if (!info)
                throw new Error(`Cannot parse GitHub remote: ${remoteUrl}`);
            return new GitHubDiscussionsCommunicationAdapter(info.owner, info.repo);
        }
        case 'ado-work-items': {
            if (!remoteUrl)
                throw new Error('No git remote — cannot create ADO Discussions adapter');
            const info = parseAzureDevOpsRemote(remoteUrl);
            if (!info)
                throw new Error(`Cannot parse ADO remote: ${remoteUrl}`);
            return new ADODiscussionCommunicationAdapter(info.org, info.project);
        }
        case 'teams-graph': {
            const { TeamsCommunicationAdapter } = await import('./comms-teams.js');
            const teamsConfig = (config?.adapterConfig?.['teams-graph'] ?? readTeamsConfig(repoRoot) ?? {});
            return new TeamsCommunicationAdapter(teamsConfig);
        }
        case 'file-log':
            return new FileLogCommunicationAdapter(repoRoot);
        default:
            return new FileLogCommunicationAdapter(repoRoot);
    }
}
/**
 * Read Teams-specific config from `.squad/config.json`.
 * Looks for `communications.adapterConfig['teams-graph']` (preferred)
 * then falls back to legacy `communications.teams` key.
 */
function readTeamsConfig(repoRoot) {
    const configPath = join(repoRoot, '.squad', 'config.json');
    if (!storage.existsSync(configPath))
        return undefined;
    try {
        const raw = storage.readSync(configPath) ?? '';
        const parsed = JSON.parse(raw);
        const comms = parsed.communications;
        // Prefer adapterConfig['teams-graph'] for consistency with CommunicationConfig
        const adapter = comms?.adapterConfig;
        if (adapter?.['teams-graph'] && typeof adapter['teams-graph'] === 'object') {
            return adapter['teams-graph'];
        }
        // Legacy fallback: communications.teams
        if (comms?.teams && typeof comms.teams === 'object') {
            return comms.teams;
        }
    }
    catch { /* ignore */ }
    return undefined;
}
//# sourceMappingURL=comms.js.map