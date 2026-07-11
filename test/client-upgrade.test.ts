import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { runUpgrade } from '../packages/squad-cli/src/cli/core/upgrade.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

describe('client-aware upgrade', () => {
  it('upgrades a Codex-only squad without adding Copilot-only surfaces', async () => {
    const root = mkdtempSync(join(tmpdir(), 'squad-codex-upgrade-'));
    roots.push(root);
    mkdirSync(join(root, '.squad', 'agents', 'spec-prd'), { recursive: true });
    writeFileSync(join(root, '.squad', 'config.json'), JSON.stringify({ clients: ['codex'] }));
    writeFileSync(join(root, '.squad', 'agents', 'spec-prd', 'charter.md'), '# PRD architect\n');
    writeFileSync(join(root, 'AGENTS.md'), '# User rules\n');

    await runUpgrade(root, { force: true, clients: ['codex'] });

    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toContain('# User rules');
    expect(existsSync(join(root, '.agents', 'skills', 'squad-prd', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(root, '.codex', 'agents', 'spec-prd.toml'))).toBe(true);
    expect(existsSync(join(root, '.github', 'agents', 'squad.agent.md'))).toBe(false);
    expect(existsSync(join(root, '.github', 'skills'))).toBe(false);
    expect(existsSync(join(root, '.github', 'workflows'))).toBe(false);
    expect(existsSync(join(root, '.mcp.json'))).toBe(false);
    expect(JSON.parse(readFileSync(join(root, '.squad', 'config.json'), 'utf8')).clients).toEqual(['codex']);
  });
});
