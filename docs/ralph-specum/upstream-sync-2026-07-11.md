# Upstream Synchronization Audit — 2026-07-11

## Preservation points

- Original `ralph-specum` tip: `c1d5540b103ab8544adc916248f80f1d8e29ed52`
- Remote backup: `origin/backup/ralph-specum-pre-main-sync`
- Preserved 50-path WIP commit: `3e0a84c8`
- Remote WIP branch: `origin/wip/pre-main-sync-local-changes`
- Upstream stable `main`: `25eae44b53bb2842f15bb2cd71c97a0ad7d6e598`
- Non-rewriting merge commit: `6709b31a`

Both the original fork tip and upstream stable main remain ancestors of the synchronized branch.

## Conflict and WIP reconciliation

The merge kept upstream's current package/source structure for CLI entry points, runtime constants, coordinator prompt, package metadata, workflows, and generated output. Fork behavior was then re-expressed in canonical sources:

- specification charters and templates remain under the Squad template tree;
- new-app and feature routing now loads `squad-prd` and `squad-feature` workflows;
- interviews, approval checkpoints, feature state, domain design fan-out, task approval, implementation routing, Scribe history, RAI, and fact-checking remain available to both clients;
- Copilot fallback chains and build-version naming were reconciled to current upstream rather than retaining stale WIP model assumptions;
- Codex role defaults and overrides are isolated in generated Codex profiles, so they do not mutate Copilot's model catalog;
- generated `dist` files and template mirrors were rebuilt from their canonical sources.

All 50 paths in the preservation commit exist in the synchronized tree. The preservation branch was not deleted or rewritten.

## Verification

- `npm ci`
- SDK and CLI TypeScript builds
- TypeScript lint
- 7,056-test Vitest suite: all functional assertions pass; three Windows parallel-contention suites were rerun alone and passed (33 packaging, 249 template-sync, 2 state-MCP tests)
- documentation markdown/spelling lint
- TypeDoc, Astro, and Pagefind documentation build (642 pages)
- clean-repository dogfood for `--client codex` and `--client all`
- `git diff --check`
