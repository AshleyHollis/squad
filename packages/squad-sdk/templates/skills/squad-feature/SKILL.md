---
name: squad-feature
description: >-
  Specify a new feature or material change. Use automatically for new-feature
  requests and explicitly for $squad-feature. Runs discovery, research,
  requirements approval, domain design, task approval, then implementation.
---

# Squad feature workflow

Treat `.squad/` as the source of truth. Read the project constitution, PRD, roadmap/index, decisions, `.squad/agents/spec-feature/charter.md`, and the feature-state, interview, design, and task-decomposition skills before acting.

Create or resume `.squad/specs/{NNN}-{slug}/` and maintain `state.json` plus `.progress.md`. Every artifact must follow the header and state rules in the `spec-feature` charter.

## Gated lifecycle

1. **Discovery** — classify intent and impact, inspect the codebase, interview only for user decisions, then write `goals.md`.
2. **Research** — investigate repository patterns, dependencies, security/RAI implications, test commands, and current external facts when needed; write `research.md`.
3. **Requirements approval** — propose approaches with trade-offs, write testable `requirements.md`, present a walkthrough, and wait for Approve / Review / Request changes.
4. **Domain design fan-out** — delegate bounded design questions to only the relevant project agents. Parallelize read-only or independent domains, keep depth at one, and serialize overlapping writers. Synthesize the approved result in `design.md`.
5. **Tasks approval** — use the task workflow and decomposition skills to write vertically sliced `tasks.md` with dependencies, agent ownership, tests, and acceptance evidence. Wait for approval.
6. **Implementation** — only after task approval, dispatch relevant implementation agents. Prefer test-first execution, review each slice, and update state/history at checkpoints without concurrent writes.

Interviews and approvals are mandatory by default. Only an explicit `quick` or `skip interviews` request may auto-approve phases; record assumptions and the opt-out in `.progress.md`.

After every checkpoint, use the Scribe workflow to update decisions, histories, and orchestration logs. Persist identity and knowledge in `.squad/`, never in permanently open threads.
