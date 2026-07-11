import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  AGENT_CLIENT_ADAPTERS,
  parseAgentClientSelection,
  scaffoldAgentClients,
  validateAgentClientArtifacts,
} from '../packages/squad-cli/src/cli/core/client-scaffolding.js';
import { defineConfig } from '../packages/squad-sdk/src/config/schema.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('agent client selection', () => {
  it('defaults legacy projects to Copilot and expands all clients deterministically', () => {
    expect(parseAgentClientSelection(undefined)).toEqual(['copilot']);
    expect(parseAgentClientSelection('codex')).toEqual(['codex']);
    expect(parseAgentClientSelection('all')).toEqual(['copilot', 'codex']);
  });

  it('keeps Copilot as the typed configuration default for legacy callers', () => {
    expect(defineConfig({}).clients).toEqual(['copilot']);
    expect(AGENT_CLIENT_ADAPTERS.codex).toEqual(expect.objectContaining({
      scaffold: expect.any(Function),
      upgrade: expect.any(Function),
      validate: expect.any(Function),
    }));
  });

  it('adds Codex guidance without replacing existing AGENTS.md content', () => {
    const root = mkdtempSync(join(tmpdir(), 'squad-codex-'));
    const templates = join(root, 'templates');
    tempDirs.push(root);
    mkdirSync(join(templates, 'skills', 'squad'), { recursive: true });
    writeFileSync(join(templates, 'skills', 'squad', 'SKILL.md'), '---\nname: squad\ndescription: Coordinate Squad work.\n---\n');
    writeFileSync(join(root, 'AGENTS.md'), '# Existing project guidance\n');

    scaffoldAgentClients({
      teamRoot: root,
      templatesDir: templates,
      clients: ['codex'],
    });
    scaffoldAgentClients({ teamRoot: root, templatesDir: templates, clients: ['codex'], overwrite: true });

    const guidance = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    expect(guidance).toContain('# Existing project guidance');
    expect(guidance).toContain('<!-- squad:codex:start -->');
    expect(guidance.match(/<!-- squad:codex:start -->/g)).toHaveLength(1);
    expect(readFileSync(join(root, '.agents', 'skills', 'squad', 'SKILL.md'), 'utf8'))
      .toContain('name: squad');
  });

  it('generates an on-demand Codex profile from each canonical agent charter', () => {
    const root = mkdtempSync(join(tmpdir(), 'squad-codex-agent-'));
    const templates = join(root, 'templates');
    tempDirs.push(root);
    mkdirSync(join(templates, 'skills'), { recursive: true });
    mkdirSync(join(root, '.squad', 'agents', 'spec-prd'), { recursive: true });
    writeFileSync(
      join(root, '.squad', 'agents', 'spec-prd', 'charter.md'),
      '# Spec-PRD — Product Vision Engineer\n\nProduces the project PRD.\n',
    );

    scaffoldAgentClients({ teamRoot: root, templatesDir: templates, clients: ['codex'] });

    const profile = readFileSync(join(root, '.codex', 'agents', 'spec-prd.toml'), 'utf8');
    expect(profile).toContain('name = "spec-prd"');
    expect(profile).toContain('model = "gpt-5.6"');
    expect(profile).toContain('model_reasoning_effort = "high"');
    expect(profile).toContain('.squad/agents/spec-prd/charter.md');
  });

  it('backs up a locally edited generated agent profile during upgrade', () => {
    const root = mkdtempSync(join(tmpdir(), 'squad-codex-upgrade-'));
    const templates = join(root, 'templates');
    tempDirs.push(root);
    mkdirSync(join(templates, 'skills'), { recursive: true });
    mkdirSync(join(root, '.squad', 'agents', 'scribe'), { recursive: true });
    mkdirSync(join(root, '.codex', 'agents'), { recursive: true });
    writeFileSync(join(root, '.squad', 'agents', 'scribe', 'charter.md'), '# Scribe — Session Logger\n');
    writeFileSync(join(root, '.codex', 'agents', 'scribe.toml'), '# my local customization\n');

    scaffoldAgentClients({
      teamRoot: root,
      templatesDir: templates,
      clients: ['codex'],
      overwrite: true,
    });

    expect(readFileSync(join(root, '.codex', 'agents', 'scribe.toml.local-backup'), 'utf8'))
      .toBe('# my local customization\n');
    expect(readFileSync(join(root, '.codex', 'agents', 'scribe.toml'), 'utf8'))
      .toContain('gpt-5.6-terra');
  });

  it('backs up locally edited generated skills during upgrade', () => {
    const root = mkdtempSync(join(tmpdir(), 'squad-codex-skill-upgrade-'));
    const templates = join(root, 'templates');
    tempDirs.push(root);
    mkdirSync(join(templates, 'skills', 'squad'), { recursive: true });
    mkdirSync(join(root, '.agents', 'skills', 'squad'), { recursive: true });
    writeFileSync(join(templates, 'skills', 'squad', 'SKILL.md'), 'canonical\n');
    writeFileSync(join(root, '.agents', 'skills', 'squad', 'SKILL.md'), 'local\n');

    scaffoldAgentClients({ teamRoot: root, templatesDir: templates, clients: ['codex'], overwrite: true });

    expect(readFileSync(join(root, '.agents', 'skills', 'squad', 'SKILL.md.local-backup'), 'utf8')).toBe('local\n');
    expect(readFileSync(join(root, '.agents', 'skills', 'squad', 'SKILL.md'), 'utf8')).toBe('canonical\n');
  });

  it('applies Codex model overrides and supports inheriting the session model', () => {
    const root = mkdtempSync(join(tmpdir(), 'squad-codex-models-'));
    const templates = join(root, 'templates');
    tempDirs.push(root);
    mkdirSync(join(templates, 'skills'), { recursive: true });
    mkdirSync(join(root, '.squad', 'agents', 'builder'), { recursive: true });
    writeFileSync(join(root, '.squad', 'agents', 'builder', 'charter.md'), '# Builder\n');
    writeFileSync(join(root, '.squad', 'config.json'), JSON.stringify({
      models: { clientOverrides: { codex: { inheritSession: true } } },
    }));

    scaffoldAgentClients({ teamRoot: root, templatesDir: templates, clients: ['codex'] });
    let profile = readFileSync(join(root, '.codex', 'agents', 'builder.toml'), 'utf8');
    expect(profile).not.toContain('\nmodel =');

    writeFileSync(join(root, '.squad', 'config.json'), JSON.stringify({
      models: { clientOverrides: { codex: {
        default: 'gpt-5.6-terra',
        defaultReasoningEffort: 'low',
        agentOverrides: { builder: 'gpt-5.6' },
        agentReasoningEffortOverrides: { builder: 'high' },
      } } },
    }));
    scaffoldAgentClients({ teamRoot: root, templatesDir: templates, clients: ['codex'], overwrite: true });
    profile = readFileSync(join(root, '.codex', 'agents', 'builder.toml'), 'utf8');
    expect(profile).toContain('model = "gpt-5.6"');
    expect(profile).toContain('model_reasoning_effort = "high"');
  });

  it('reports missing Codex artifacts through the client validation interface', () => {
    const root = mkdtempSync(join(tmpdir(), 'squad-codex-doctor-'));
    const templates = join(root, 'templates');
    tempDirs.push(root);
    mkdirSync(join(templates, 'skills', 'squad'), { recursive: true });
    writeFileSync(join(templates, 'skills', 'squad', 'SKILL.md'), '---\nname: squad\ndescription: Coordinate Squad work.\n---\n');
    scaffoldAgentClients({ teamRoot: root, templatesDir: templates, clients: ['codex'] });
    expect(validateAgentClientArtifacts(root, ['codex'])).toEqual([]);

    unlinkSync(join(root, 'AGENTS.md'));
    expect(validateAgentClientArtifacts(root, ['codex']))
      .toContainEqual(expect.objectContaining({ client: 'codex', artifact: 'AGENTS.md' }));
  });

  for (const selection of ['codex', 'copilot', 'all'] as const) {
    it(`matches the ${selection} scaffold golden fixture`, () => {
      const root = mkdtempSync(join(tmpdir(), `squad-${selection}-golden-`));
      const templates = join(root, 'templates');
      tempDirs.push(root);
      mkdirSync(join(templates, 'skills', 'squad'), { recursive: true });
      mkdirSync(join(root, '.squad', 'agents', 'spec-prd'), { recursive: true });
      writeFileSync(join(templates, 'skills', 'squad', 'SKILL.md'), '---\nname: squad\ndescription: Coordinate Squad work.\n---\n');
      writeFileSync(join(root, '.squad', 'agents', 'spec-prd', 'charter.md'), '# PRD architect\n');

      const clients = parseAgentClientSelection(selection);
      if (clients.includes('copilot')) {
        mkdirSync(join(root, '.github', 'agents'), { recursive: true });
        mkdirSync(join(root, '.github', 'skills', 'squad'), { recursive: true });
        writeFileSync(join(root, '.github', 'agents', 'squad.agent.md'), 'Squad\n');
        writeFileSync(join(root, '.github', 'skills', 'squad', 'SKILL.md'), 'Squad\n');
      }
      scaffoldAgentClients({ teamRoot: root, templatesDir: templates, clients });

      const fixturePath = join(process.cwd(), 'test', 'fixtures', 'client-scaffolds', `${selection}.txt`);
      const expected = readFileSync(fixturePath, 'utf8').trim().split(/\r?\n/);
      for (const artifact of expected) expect(readFileSync(join(root, ...artifact.split('/')), 'utf8')).toBeTruthy();
      expect(validateAgentClientArtifacts(root, clients)).toEqual([]);
    });
  }
});
