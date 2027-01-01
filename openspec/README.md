# NotesGraph specs

NotesGraph is a local-first notes app (web, desktop, Android) with a server, agents that work on notes, and a cloud agent runner. The parts inherited from AFFiNE are specified coarsely, under `inherited/`; what was built here is specified in depth.

These specs say what the code does today. They were written from the code and its tests at `5f334ecf` (2026-12-30), brought up to date with `stage` through #714, and are kept current by the rule in `CLAUDE.md`: a change to behaviour updates the matching spec in the same PR.

## Layout

Each capability is a folder under `specs/<domain>/<capability>/`:

- `spec.md`: the requirements, in OpenSpec's format.
- `sources.md`: the code, tests and docs the spec was derived from, the requirements that have no test, and open questions.

Check them with `scripts/check-specs.sh`. It runs OpenSpec's strict validation and checks that every path a `sources.md` lists still exists.

## How a spec is written

- **As built.** A requirement is in only if the code does it today. What is intended but not built, and anything unclear, goes under "Open questions" in `sources.md`. Add no requirement the code does not meet.
- **What can be observed.** Name what a caller or a person can see: endpoints, events, tool names, commands, files, messages, and real limits with their values. Leave function and class names to `sources.md`.
- **One behaviour per requirement**, with SHALL or MUST, in at most 500 characters, and at least one scenario with a WHEN and a THEN. Take scenarios from existing tests where there are any.
- **A contract is specified once, in the repo that serves it.** NotesGraph serves the MCP tools (`mcp/*`), the runner protocol (`runners/runner-protocol`), the terminal events (`runners/remote-terminal`), the Gale events (`runners/gale-bridge`) and the notes API (`platform/notes-api`). The side that calls refers to it: `workflow: <capability>` is in the wf repo's `openspec/specs`, and `gale: <capability>` in Gale's.
- **Nothing private.** No server addresses, emails, tokens, note content or licensing statements.
- **No open holes.** This repo is public. A missing check or a leak that someone could use is not written here while it is open, not even as an open question: tell the owner privately. Once it is fixed, specify the check.
- **`sources.md`** has the headings `## Code`, `## Tests`, `## Related specs`, `## Requirements with no test` and `## Open questions`. Under Code and Tests, each bullet starts with one path in backticks, from the repo's root.

A small change edits the spec directly. A large feature can start as a proposal with `/opsx:propose`, whose delta is merged into the spec when the work is archived.

## Capabilities

### agents

- `agents/agent-definitions`: Agents, templates, profiles and access levels
- `agents/agent-memory-and-rules`: What agents remember and are told: facts, the Agent rules note and its scoped sections, goals
- `agents/agent-run-lifecycle`: An agent run from queued to finished: queue, claim, report, cancel, rerun, suspend, gates and waiting lines
- `agents/agent-spend-and-routing`: Budgets, spend, session limits and which model a run gets
- `agents/ai-chat`: Chat with an AI in the app, inline AI actions, bring-your-own key (not the MCP endpoint or embeddings)
- `agents/on-device-ai`: AI that runs in the browser
- `agents/plans`: Several roles working one task in steps
- `agents/run-move-and-checkpoint`: Checkpoints of a run and moving a laptop run to the cloud
- `agents/run-questions-and-approvals`: What a run asks a person: questions, permission requests, allow all, and steering a run while it works
- `agents/run-review`: Reviewing a finished run: its changes, asking about it, rating, artifacts, the share link
- `agents/skill-library`: Importing, analysing and using skills; skills kept as notes
- `agents/task-claims`: Stops two agents taking one task
- `agents/video-agents`: Agents that edit and make videos

### apps

- `apps/agent-push-notifications`: Answering agents from the phone: what is pushed, when, and the push policy
- `apps/android-app`: The Android app: native shell, share-in, widget, lock, offline index
- `apps/desktop-app`: The desktop app: tray, quick ask, recording, updates
- `apps/plugin-platform`: Plugins: the SDK, the marketplace server, agent-made plugins

### automations

- `automations/agent-run-hooks`: Automations that gate or finish agent runs, and incoming webhook tokens
- `automations/automations`: Versioned JavaScript automations on triggers: the API, versions, runs, limits
- `automations/block-monitors`: A block whose value is refreshed on a schedule
- `automations/machine-health-monitoring`: Learns a machine's normal and flags anomalies
- `automations/workspace-secrets`: Named secrets for automations

### capture

- `capture/calendar-integration`: Google or CalDAV events and their notes
- `capture/discover-feed`: A feed based on your notes
- `capture/link-cards`: Link previews, page reading, transcripts and video: the link-card sidecar's /clip/* routes
- `capture/research`: Research runs: OmniSeek search and reading, reviews, starting when the sidecar is down
- `capture/virtual-views`: Outside sources shown as notes: YouTube, RSS, Slack, mail, Drive, WhatsApp
- `capture/web-clipper`: The browser extension that files pages, and its server API

### inherited

- `inherited/accounts-workspaces-sharing`: Sign-in, workspace roles, sharing, people's comments, Google directory sync
- `inherited/admin-and-billing`: The admin panel, payments and email
- `inherited/blob-storage-and-quota`: Attachments and their limits
- `inherited/block-editor`: Page editing: blocks, inline formatting, the slash menu
- `inherited/databases-and-views`: Table, kanban and Gantt data views
- `inherited/doc-organization`: Folders, tags, collections, favorites, trash
- `inherited/edgeless-canvas`: The whiteboard, now an optional plugin
- `inherited/import-export`: Importing and exporting notes, including WhatsApp chats
- `inherited/local-first-sync`: Offline notes, live sync and history
- `inherited/quick-search`: Ctrl+K search and commands

### mcp

- `mcp/claude-code-plugin`: The Claude Code plugin in this repo: its marketplace, the MCP server it sets up, its options, its skills and the check that they match their source
- `mcp/mcp-agent-control`: MCP tools that start and follow agent work: start_agent_run, catch_up, one tool per runnable automation
- `mcp/mcp-comments`: MCP tools for comments: read, reply, comment on text
- `mcp/mcp-create-content`: MCP tools that make rich content: diagrams, canvas, widgets, flashcards, plugins, attachments
- `mcp/mcp-read-and-search`: MCP tools that read: read_document, search tools, list and outline tools, links, graph queries, notes_health
- `mcp/mcp-server`: The MCP endpoint: transport, auth, the write gate, run attribution, write targets, the secret guard, untrusted-text wrapping
- `mcp/mcp-write`: MCP tools that change notes: create and update documents, blocks, sections, tasks, delete_blocks; stale-write protection

### notes

- `notes/bulk-note-edits`: Batches of note edits: propose, approve, undo
- `notes/dashboards`: Task and monitor charts in a note
- `notes/duplicate-notes`: Finds duplicate notes
- `notes/folder-sync`: Mirrors notes to local Markdown files
- `notes/journal`: The daily page: to-do roll-up, weather, sections
- `notes/living-answers`: Keeps the answer to a standing question current
- `notes/note-graph`: The graph of links between notes
- `notes/note-timeline`: A note's timeline tab
- `notes/projects-and-boards`: Nested projects, members, board and Gantt
- `notes/read-aloud`: Speaks a note
- `notes/sidebar-layout`: Editable sidebar sections
- `notes/task-lines`: Org-style task lines: statuses, dates, repeats
- `notes/voice-dictation`: Speech to tasks or text

### platform

- `platform/access-tokens`: Personal access tokens: making, scoping and checking them
- `platform/feature-flags`: Feature flags stamped with the commit that added them, and what the server reports about them
- `platform/notes-api`: The /api/notes HTTP API
- `platform/production-operations`: How production runs: the image deploy, sidecars, migrations, health checks
- `platform/release-and-deploy`: Releases: stage to main, the production deploy, rollback, the APK build, the Deployments screen
- `platform/search-index-and-embeddings`: The keyword and semantic index and the embedding sidecar
- `platform/specs-page`: The Specs page: the running release's specs, packed by the deploy and shown read-only

### runners

- `runners/cloud-agent-runner`: The cloud runner: jobs run in an isolated container with the Claude Agent SDK
- `runners/device-registry`: Machines, their folders, status, health and limits
- `runners/gale-bridge`: How an agent reaches a Gale editor open in a workspace: gale:hello, gale:list, gale:call, gale:reply
- `runners/remote-terminal`: A live terminal on a machine, through the server: terminal:* and ai:signal events, sessions
- `runners/runner-credentials-and-guards`: The cloud runner's credential proxy, push guard, approval gate and the rules it shares with wf
- `runners/runner-protocol`: The HTTP contract a runner (wf agent serve, the cloud runner) uses: devices/:key/jobs/claim, then jobs/:id report, questions, steer/take, checkpoint, artifacts, title, suspend
