---
name: squad-prd
description: >-
  Create or revise the PRD for a new application. Use automatically when the
  user asks to build, start, or plan a new app, and explicitly for $squad-prd.
  Interviews and approval checkpoints are required unless the user says quick
  or skip interviews.
---

# Squad PRD workflow

Treat `.squad/` as the source of truth. Read `.squad/agents/spec-constitution/charter.md`, `.squad/agents/spec-prd/charter.md`, `.squad/decisions.md`, and any existing `.squad/project/` artifacts completely before acting.

## Default workflow

1. Discover facts from the repository before asking the user. Do not ask questions the code or existing Squad state can answer.
2. Run the constitution interview when `.squad/project/constitution.md` is missing. Ask one coherent round at a time and wait for the response.
3. Present the constitution for approval. Do not continue until the user approves or explicitly requests the shortened path.
4. Run the adaptive PRD interview defined by the `spec-prd` charter. Skip questions already answered in the conversation or project state.
5. Write `.squad/project/prd.md` with vision, target users, value, v1 scope, exclusions, first-session journey, constraints, quality attributes, stack preferences, risks, and measurable success criteria.
6. Present a plain-language walkthrough and require an Approve / Review / Request changes checkpoint.
7. After approval, update `.squad/decisions.md`, the relevant agent histories, and the orchestration log using the Scribe workflow. Stop before architecture or implementation unless the user explicitly asks to continue.

Use project agent profiles from `.codex/agents/` only for bounded work. Keep delegation depth at one. Parallelize independent research or review; serialize writers touching the same artifacts.

## Shortened path

Only an explicit `quick` or `skip interviews` request enables the shortened path. Infer unanswered details conservatively, label assumptions, generate the artifacts, and treat the phase as approved while still recording decisions and history.

Never implement product code during this workflow.
