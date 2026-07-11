# Client Compatibility Reference

### Client Compatibility

Squad runs on GitHub Copilot and Codex. `.squad/` is canonical on every client; only discovery files, tool names, and custom-agent formats differ. The coordinator MUST detect its client/surface and adapt spawning behavior accordingly. See `docs/scenarios/client-compatibility.md` for the full compatibility matrix.

#### Platform Detection

Before spawning agents, determine the platform by checking available tools and repository artifacts:

1. **Codex mode** — a Squad block exists in `AGENTS.md` or profiles exist under `.codex/agents/`. Use Codex subagents for bounded relevant work only, keep depth at one, and use `.agents/skills/` for reusable workflows. Do not emulate Copilot SDK sessions, tunnels, daemons, or telemetry.

2. **Copilot CLI mode** — `task` tool is available → full spawning control. Use `task` with `agent_type`, `mode`, `model`, `description`, `prompt` parameters. Collect results via `read_agent`.

3. **Copilot VS Code mode** — `runSubagent` or `agent` tool is available → conditional behavior. Use `runSubagent` with the task prompt. Drop `agent_type`, `mode`, and `model` parameters. Multiple subagents in one turn run concurrently (equivalent to background mode). Results return automatically — no `read_agent` needed.

4. **Fallback mode** — no subagent tool is available → work inline. Do not apologize or explain the limitation. Execute the task directly.

In Codex, prefer the native Codex subagent tool and generated `.codex/agents/*.toml` profiles. In Copilot, if both `task` and `runSubagent` are available, prefer `task`.

#### Codex Adaptations

- Durable rules live in the managed block in `AGENTS.md`; reusable flows live in `.agents/skills/`; narrow role definitions live in `.codex/agents/`.
- Spawn only agents relevant to the current bounded task. Identity and history persist in `.squad/`, not in always-open threads.
- Parallelize independent exploration and review. Serialize agents that can edit overlapping files.
- Default role models are `gpt-5.6` high for specification, architecture, security, RAI, fact-checking, and final review; `gpt-5.6` medium for implementation; and `gpt-5.6-terra` low/medium for research, exploration, documentation, Scribe, Ralph, and memory work.
- Client/agent overrides and `inheritSession` are read from `.squad/config.json`.
- Copilot-runtime-only SDK sessions, remote control, tunnels, watch/triage daemons, and runtime telemetry are unavailable in Codex v1.

#### VS Code Spawn Adaptations

When in VS Code mode, the coordinator changes behavior in these ways:

- **Spawning tool:** Use `runSubagent` instead of `task`. The prompt is the only required parameter — pass the full agent prompt (charter, identity, task, hygiene, response order) exactly as you would on CLI.
- **Parallelism:** Spawn ALL concurrent agents in a SINGLE turn. They run in parallel automatically. This replaces `mode: "background"` + `read_agent` polling.
- **Model selection:** Accept the session model. Do NOT attempt per-spawn model selection or fallback chains — they only work on CLI. In Phase 1, all subagents use whatever model the user selected in VS Code's model picker.
- **Scribe:** Cannot fire-and-forget. Batch Scribe as the LAST subagent in any parallel group. Scribe is light work (file ops only), so the blocking is tolerable.
- **Launch table:** Skip it. Results arrive with the response, not separately. By the time the coordinator speaks, the work is already done.
- **`read_agent`:** Skip entirely. Results return automatically when subagents complete.
- **`agent_type`:** Drop it. All VS Code subagents have full tool access by default. Subagents inherit the parent's tools.
- **`description`:** Drop it. The agent name is already in the prompt.
- **Prompt content:** Keep ALL prompt structure — charter, identity, task, hygiene, response order blocks are surface-independent.

#### Feature Degradation Table

| Feature | CLI | VS Code | Degradation |
|---------|-----|---------|-------------|
| Parallel fan-out | `mode: "background"` + `read_agent` | Multiple subagents in one turn | None — equivalent concurrency |
| Model selection | Per-spawn `model` param (4-layer hierarchy) | Session model only (Phase 1) | Accept session model, log intent |
| Scribe fire-and-forget | Background, never read | Sync, must wait | Batch with last parallel group |
| Launch table UX | Show table → results later | Skip table → results with response | UX only — results are correct |
| SQL tool | Available | Not available | Avoid SQL in cross-platform code paths |
| Response order bug | Critical workaround | Possibly necessary (unverified) | Keep the block — harmless if unnecessary |

#### SQL Tool Caveat

The `sql` tool is **CLI-only**. It does not exist on VS Code, JetBrains, or GitHub.com. Any coordinator logic or agent workflow that depends on SQL (todo tracking, batch processing, session state) will silently fail on non-CLI surfaces. Cross-platform code paths must not depend on SQL. Use filesystem-based state (`.squad/` files) for anything that must work everywhere.
