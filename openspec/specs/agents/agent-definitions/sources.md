# agent-definitions: sources

## Code

- `packages/frontend/core/src/modules/agents/stores/agents.ts`: the agent row, its two tables, how a row is read (`toAgent`), `agentKind`, the move between scopes.
- `packages/frontend/core/src/modules/agents/entities/agents.ts`: the merged list, personal first, and the enabled list.
- `packages/frontend/core/src/modules/agents/services/agents.ts`: `agentsFor$`, create, update, delete, duplicate, move, `setEnabled`; `newDraft` and `DEFAULT_AGENT_TOOLS`, which nothing calls.
- `packages/frontend/core/src/modules/agents/services/agent-templates.ts`: `AGENT_TEMPLATES` and the templates defined here.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: the model names, `CLOUD_DEVICE_KEY`, `savedPlacement`, `editorHarness`, `AGENT_SKILLS`, `defaultSkillsFor`.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/index.tsx`: the Agents settings: the two lists, the "New agent" menu, duplicate, move, delete.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/agent-editor.tsx`: the editor: what can be saved, which fields show, the default tools.
- `packages/frontend/core/src/modules/db/schema/schema.ts`: the `agents` table in the workspace and the user-data schemas.
- `packages/backend/server/src/plugins/registry/agent-profiles.ts`: the profiles (`PROFILES`, `profileFor`), the skill catalog, the access levels (`withAccess`, `parseAccess`), what always asks (`alwaysAsks`, `permissionAlwaysAsks`), the code, workflow and research automations, `keepUnpushed`, `wfProjectStep`, `fetchSourceTool`, `paidTool`.
- `packages/backend/server/src/plugins/registry/shell-commands.ts`: reads a shell command into the commands it runs, for the always-ask check.
- `packages/backend/server/src/plugins/registry/profile-requires.ts`: the `tools` setup step (`requiresStep`, `withRequires`).
- `packages/backend/server/src/plugins/registry/media-profiles.ts`: the media profiles and the render wrapper that frames and checks a video.
- `scripts/code-graph.mjs`: what the `code_*` tools run: the questions, the groups an answer lists, the character limit.
- `scripts/lib/code-graph-index.mjs`: the parsed-file cache, and which declaration a call or import leads to.
- `scripts/lib/code-graph-parse.mjs`: the tree-sitter queries for each language.
- `scripts/code-mentions.mjs`: what `code_mentions` runs: its input and the JSON it prints.
- `scripts/lib/code-mentions.mjs`: which mentions are linked, the reasons the others are not, the links to pushed commits.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `profile` and `claimed` (the profile sent with a claimed job), `enqueue` (stores the level, full starts with Allow all), `ask` (the read-level refusal).

## Tests

- `packages/frontend/core/src/modules/agents/services/agent-templates.spec.ts`: the templates' placement, targets, skills and instructions; unique ids.
- `packages/frontend/core/src/modules/agents/services/remote-runner.spec.ts`: `savedPlacement` and `editorHarness`.
- `packages/frontend/core/src/modules/agents/services/notes-health.spec.ts`: the notes-health template is in the list and runs on the server's runner.
- `packages/backend/server/src/plugins/registry/__tests__/agent-access.spec.ts`: the four levels' tools, an unknown level, and every always-ask case.
- `packages/backend/server/src/plugins/registry/__tests__/profile-tools.spec.ts`: each profile's prompt against its tools.
- `packages/backend/server/src/plugins/registry/__tests__/paid-tools.spec.ts`: the one paid tool, its estimate, and the refusal without `PAID_APPROVED`.
- `packages/backend/server/src/plugins/registry/__tests__/profile-requires.spec.ts`: the `tools` step.
- `packages/backend/server/src/plugins/registry/__tests__/media-profiles.spec.ts`: rendering to a profile and its limits (skipped where ffmpeg and Python are missing).
- `packages/backend/server/src/plugins/registry/__tests__/keep-unpushed.spec.ts`: the `keep unpushed work` step.
- `packages/backend/server/src/plugins/registry/__tests__/wf-project.spec.ts`: the `wf project` step.
- `packages/backend/server/src/plugins/registry/__tests__/fetch-source.spec.ts`: `fetch_source`.
- `packages/backend/server/src/plugins/registry/__tests__/skill-notes.spec.ts`: a job's skill list replaces the defaults, with catalog names and skill notes.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: a job keeps its level, full starts with Allow all, the read-level refusal; the code profile's tools.
- `scripts/lib/code-graph.test.mjs`: the symbol index's answers on a small repo made for the test.
- `scripts/lib/code-mentions.test.mjs`: what is linked and what is not, and the links' commits and lines, on a small repo made for the test.

## Related specs

- `agents/agent-run-lifecycle`: how a run of an agent is queued, claimed and ended.
- `agents/run-questions-and-approvals`: how a permission request is put to a person and what "Allow all" does once pressed.
- `agents/agent-memory-and-rules`: the Agent rules and the recalled memory the server adds to a profile's system prompt.
- `agents/agent-spend-and-routing`: the cost cap, and the `routing` the server adds to a profile.
- `agents/skill-library`: skill notes, library skills and the permissions approved for them.
- `agents/video-agents`: what the `video-editor` and `video-maker` profiles' tools do, and their tool gates.
- `capture/research`: OmniSeek, and a research run's curl that reads a public page without asking.
- `mcp/mcp-server`: the write targets a run below the full level is held to.
- `runners/runner-protocol`: the claim call that returns the job and its profile.
- `runners/cloud-agent-runner`: how the server's runner carries out a profile's setup, tools and teardown.
- `workflow: runner/agent-job-runner`: how `wf agent serve` runs a claimed job with its profile.
- `workflow: runner/device-automations`: how wf carries out a profile's setup steps and tools.
- `workflow: runner/cloud-runner-contract`: `wf agent prepare-task` and the wf configuration layout the `wf project` step writes.
- `apps/plugin-platform`: the plugin API that lists and installs agent templates.
- `platform/feature-flags`: `enable_video_maker`.

## Requirements with no test

- Agents are personal or workspace rows.
- A stored agent is read without values this build does not know.
- An agent with no kind gets one from where it runs.
- An agent is offered only when enabled and for its targets.
- The editor refuses to save an agent that cannot be offered or run.
- Permission level and cost cap are kept only on agents that run as jobs.
- An agent can be duplicated, moved between scopes and deleted.
- A new agent is made for one person or for the workspace.
- The editor offers harnesses by where the agent runs.
- A device that is no longer offered stays selected.
- A new agent can start from a template: the menu and the feature flag. The templates and their unique ids are tested.
- Templates place their agents where they can run: `video-editor`, `video-maker` and `ponytail-review`.
- A claimed agent job carries the profile of its model: the 24 hour tool timeout and the list of models.
- Each profile names its MCP servers, work directory and default skills.
- Research and device preparation allow a few more tools: the `prepare-device` look-ups.
- A Claude Code job works in its own worktree on its own branch.
- A Workflow job is prepared as a wf task: the checkout and `prepare-task` steps. The `wf project` step is tested.
- A research job can download public sources into its own folder: the 120 second and 52,428,800 byte limits.
- A profile installs the command-line tools it needs before the agent starts: the `apt-get` path on Linux.
- Video output is framed and limited by a named media profile: the file size limit on a final render.

## Open questions

- `docs/reference/agents-on-blocks.md` is a design note marked "Status: design". It says phase 1 is web only with read-only tools, lists nine tools, and names files (`services/tools.ts`) that do not exist. The code has since added remote and cloud runs, write access, kinds and permission levels. The note was not used as a source.
- The agent editor offers 13 skills (`AGENT_SKILLS`), while the server's catalog has 17: the four HyperFrames skills are missing from the editor. A video-maker agent whose skills were changed in the editor keeps them only because the editor starts from the model's default list.
- A blank new agent in the editor gets `list_documents` among its five default tools, while `DEFAULT_AGENT_TOOLS` in `services/agents.ts` lists `search_blocks` instead. `newDraft`, which uses that list, is not called.
- The same level names are kept in two places, the app (`AGENT_ACCESS_LEVELS`) and the server (`ACCESS_LEVELS`), with nothing that checks they agree.
- `manage` and `full` give the same allowed tools; they differ only in that `full` starts with Allow all. Whether `manage` should also differ in what the MCP server lets it write is decided in `mcp/mcp-server`.
- The media profile limits are the platforms' limits "as they were in December 2026", by the file's own comment. Nothing refreshes them.
