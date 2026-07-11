import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentClient } from '@bradygaster/squad-sdk';

export type { AgentClient };

export type AgentClientSelection = AgentClient | 'all';

export interface AgentClientScaffoldOptions {
  teamRoot: string;
  agentFileRoot?: string;
  templatesDir: string;
  clients?: readonly AgentClient[];
  overwrite?: boolean;
}

export interface AgentClientScaffoldResult {
  createdFiles: string[];
  updatedFiles: string[];
  skippedFiles: string[];
}

export interface AgentClientAdapter {
  readonly id: AgentClient;
  scaffold(options: AgentClientScaffoldOptions): AgentClientScaffoldResult;
  upgrade(options: AgentClientScaffoldOptions): AgentClientScaffoldResult;
  validate(teamRoot: string, agentFileRoot?: string): AgentClientValidationIssue[];
}

export interface AgentClientValidationIssue {
  client: AgentClient;
  artifact: string;
  message: string;
}

const CODEX_GUIDANCE_START = '<!-- squad:codex:start -->';
const CODEX_GUIDANCE_END = '<!-- squad:codex:end -->';
const CODEX_GUIDANCE = `${CODEX_GUIDANCE_START}
## Squad workflow

- Treat \`.squad/\` as the canonical project, team, decision, and memory state.
- For a new application, invoke \`$squad-prd\`; for a new feature, invoke \`$squad-feature\`.
- Interview and checkpoint by default. Honor an explicit \`quick\` or \`skip interviews\` request.
- Use project agents from \`.codex/agents/\` for bounded domain work. Keep delegation depth at one, parallelize independent read-heavy work, and serialize overlapping writes.
- Persist decisions and agent knowledge back to \`.squad/\`; do not rely on long-lived subagent threads as memory.
${CODEX_GUIDANCE_END}`;

function emptyResult(): AgentClientScaffoldResult {
  return { createdFiles: [], updatedFiles: [], skippedFiles: [] };
}

function writeCodexGuidance(root: string, result: AgentClientScaffoldResult, overwrite = false): void {
  const agentsPath = join(root, 'AGENTS.md');
  const existing = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8') : '';
  const start = existing.indexOf(CODEX_GUIDANCE_START);
  const end = existing.indexOf(CODEX_GUIDANCE_END);
  let next: string;

  if (start !== -1 && end >= start) {
    const currentBlock = existing.slice(start, end + CODEX_GUIDANCE_END.length);
    if (overwrite && currentBlock !== CODEX_GUIDANCE) copyFileSync(agentsPath, `${agentsPath}.squad-local-backup`);
    next = existing.slice(0, start) + CODEX_GUIDANCE + existing.slice(end + CODEX_GUIDANCE_END.length);
    result.updatedFiles.push(agentsPath);
  } else {
    const separator = existing.length > 0 && !existing.endsWith('\n\n')
      ? (existing.endsWith('\n') ? '\n' : '\n\n')
      : '';
    next = existing + separator + CODEX_GUIDANCE + '\n';
    (existing ? result.updatedFiles : result.createdFiles).push(agentsPath);
  }

  writeFileSync(agentsPath, next, 'utf8');
}

function copyCodexSkills(options: AgentClientScaffoldOptions, result: AgentClientScaffoldResult): void {
  const sourceRoot = join(options.templatesDir, 'skills');
  if (!existsSync(sourceRoot)) return;

  for (const entry of readdirSync(sourceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const source = join(sourceRoot, entry.name);
    const destination = join(options.teamRoot, '.agents', 'skills', entry.name);
    if (existsSync(destination) && !options.overwrite) {
      result.skippedFiles.push(destination);
      continue;
    }
    const sourceSkill = join(source, 'SKILL.md');
    const destinationSkill = join(destination, 'SKILL.md');
    if (options.overwrite && existsSync(sourceSkill) && existsSync(destinationSkill)) {
      const existing = readFileSync(destinationSkill, 'utf8');
      if (existing !== readFileSync(sourceSkill, 'utf8')) copyFileSync(destinationSkill, `${destinationSkill}.local-backup`);
    }
    mkdirSync(destination, { recursive: true });
    cpSync(source, destination, { recursive: true, force: options.overwrite ?? false });
    (existsSync(destination) && options.overwrite ? result.updatedFiles : result.createdFiles).push(destination);
  }
}

interface CodexModelOverride {
  default?: string;
  defaultReasoningEffort?: 'low' | 'medium' | 'high';
  agentOverrides?: Record<string, string>;
  agentReasoningEffortOverrides?: Record<string, 'low' | 'medium' | 'high'>;
  inheritSession?: boolean;
}

function readCodexModelOverride(teamRoot: string): CodexModelOverride {
  const configPath = join(teamRoot, '.squad', 'config.json');
  if (!existsSync(configPath)) return {};
  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8')) as { models?: { clientOverrides?: { codex?: CodexModelOverride } } };
    return config.models?.clientOverrides?.codex ?? {};
  } catch {
    return {};
  }
}

function codexModelForAgent(name: string, charter: string, override: CodexModelOverride): { model?: string; effort?: 'low' | 'high' | 'medium' } {
  if (override.inheritSession) return {};
  const roleText = `${name} ${charter}`.toLowerCase();
  let defaults: { model: string; effort: 'high' | 'medium' };
  if (/spec-|architect|\blead\b|security|reviewer|\brai\b|fact.?checker/.test(roleText)) {
    defaults = { model: 'gpt-5.6', effort: 'high' };
  } else if (/scribe|ralph|explor|research|document|\bdocs\b|memory|triage/.test(roleText)) {
    defaults = { model: 'gpt-5.6-terra', effort: 'medium' };
  } else {
    defaults = { model: 'gpt-5.6', effort: 'medium' };
  }
  return {
    model: override.agentOverrides?.[name] ?? override.default ?? defaults.model,
    effort: override.agentReasoningEffortOverrides?.[name] ?? override.defaultReasoningEffort ?? defaults.effort,
  };
}

function writeCodexAgentProfiles(options: AgentClientScaffoldOptions, result: AgentClientScaffoldResult): void {
  const agentsRoot = join(options.teamRoot, '.squad', 'agents');
  if (!existsSync(agentsRoot)) return;
  const modelOverride = readCodexModelOverride(options.teamRoot);

  for (const entry of readdirSync(agentsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
    const charterPath = join(agentsRoot, entry.name, 'charter.md');
    if (!existsSync(charterPath)) continue;

    const destination = join(options.agentFileRoot ?? options.teamRoot, '.codex', 'agents', `${entry.name}.toml`);
    if (existsSync(destination) && !options.overwrite) {
      result.skippedFiles.push(destination);
      continue;
    }

    const charter = readFileSync(charterPath, 'utf8');
    const { model, effort } = codexModelForAgent(entry.name, charter, modelOverride);
    const relativeCharter = `.squad/agents/${entry.name}/charter.md`;
    const content = `name = ${JSON.stringify(entry.name)}
description = ${JSON.stringify(`Squad ${entry.name} profile; follows ${relativeCharter}.`)}
${model ? `model = ${JSON.stringify(model)}\n` : ''}${effort ? `model_reasoning_effort = ${JSON.stringify(effort)}\n` : ''}developer_instructions = """
Read ${relativeCharter} completely before starting work and follow it as the source of truth for your role, boundaries, and collaboration protocol.
Read .squad/decisions.md and the relevant project/spec artifacts before acting.
Handle only the bounded task delegated by the coordinator. Return a concise result and persist durable decisions through the charter's .squad workflow.
Do not spawn subagents. Do not edit files that overlap another active writer's scope.
"""
`;

    mkdirSync(join(options.agentFileRoot ?? options.teamRoot, '.codex', 'agents'), { recursive: true });
    const existed = existsSync(destination);
    if (existed && options.overwrite) {
      const existing = readFileSync(destination, 'utf8');
      if (existing !== content) copyFileSync(destination, `${destination}.local-backup`);
    }
    writeFileSync(destination, content, 'utf8');
    (existed ? result.updatedFiles : result.createdFiles).push(destination);
  }
}

const copilotAdapter: AgentClientAdapter = {
  id: 'copilot',
  scaffold: () => emptyResult(),
  upgrade: () => emptyResult(),
  validate(teamRoot, agentFileRoot = teamRoot) {
    return validateClientArtifacts('copilot', teamRoot, agentFileRoot);
  },
};

const codexAdapter: AgentClientAdapter = {
  id: 'codex',
  scaffold(options) {
    const result = emptyResult();
    const root = options.agentFileRoot ?? options.teamRoot;
    writeCodexGuidance(root, result, options.overwrite);
    copyCodexSkills(options, result);
    writeCodexAgentProfiles(options, result);
    return result;
  },
  upgrade(options) {
    return this.scaffold({ ...options, overwrite: true });
  },
  validate(teamRoot, agentFileRoot = teamRoot) {
    return validateClientArtifacts('codex', teamRoot, agentFileRoot);
  },
};

export const AGENT_CLIENT_ADAPTERS: Readonly<Record<AgentClient, AgentClientAdapter>> = {
  copilot: copilotAdapter,
  codex: codexAdapter,
};

/**
 * Parse a CLI/config client selection into a stable, de-duplicated client list.
 * Missing values intentionally preserve the historical Copilot-only behavior.
 */
export function parseAgentClientSelection(selection?: string | readonly string[]): AgentClient[] {
  if (selection === undefined) return ['copilot'];

  const requested = Array.isArray(selection) ? selection : [selection];
  const expanded = requested.flatMap(value => value === 'all' ? ['copilot', 'codex'] : [value]);
  const clients: AgentClient[] = [];

  for (const value of expanded) {
    if (value !== 'copilot' && value !== 'codex') {
      throw new Error(`Unsupported agent client "${value}". Expected copilot, codex, or all.`);
    }
    if (!clients.includes(value)) clients.push(value);
  }

  return clients;
}

/** Scaffold every requested prompt-native client through the shared client seam. */
export function scaffoldAgentClients(options: AgentClientScaffoldOptions): AgentClientScaffoldResult {
  const combined = emptyResult();
  for (const client of options.clients ?? ['copilot']) {
    const adapter = AGENT_CLIENT_ADAPTERS[client];
    const result = options.overwrite ? adapter.upgrade(options) : adapter.scaffold(options);
    combined.createdFiles.push(...result.createdFiles);
    combined.updatedFiles.push(...result.updatedFiles);
    combined.skippedFiles.push(...result.skippedFiles);
  }
  return combined;
}

/** Validate the minimum discoverable artifacts for each configured client. */
export function validateAgentClientArtifacts(
  teamRoot: string,
  clients: readonly AgentClient[],
  agentFileRoot: string = teamRoot,
): AgentClientValidationIssue[] {
  return clients.flatMap(client => AGENT_CLIENT_ADAPTERS[client].validate(teamRoot, agentFileRoot));
}

function validateClientArtifacts(client: AgentClient, teamRoot: string, agentFileRoot: string): AgentClientValidationIssue[] {
  const issues: AgentClientValidationIssue[] = [];
  const requireArtifact = (client: AgentClient, artifact: string, absolutePath: string) => {
    if (!existsSync(absolutePath)) {
      issues.push({ client, artifact, message: `${client} artifact is missing: ${artifact}` });
    }
  };

  if (client === 'copilot') {
    requireArtifact(client, '.github/agents/squad.agent.md', join(agentFileRoot, '.github', 'agents', 'squad.agent.md'));
    requireArtifact(client, '.github/skills/squad/SKILL.md', join(teamRoot, '.github', 'skills', 'squad', 'SKILL.md'));
    return issues;
  }

  const agentsPath = join(agentFileRoot, 'AGENTS.md');
  requireArtifact(client, 'AGENTS.md', agentsPath);
  if (existsSync(agentsPath) && !readFileSync(agentsPath, 'utf8').includes(CODEX_GUIDANCE_START)) {
    issues.push({ client, artifact: 'AGENTS.md', message: 'AGENTS.md is missing the managed Squad Codex guidance block' });
  }
  requireArtifact(client, '.agents/skills/squad/SKILL.md', join(teamRoot, '.agents', 'skills', 'squad', 'SKILL.md'));

  return issues;
}
