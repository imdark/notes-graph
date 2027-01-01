# skill-library: sources

## Code

- `packages/backend/server/src/plugins/registry/library/service.ts`: `LibraryService`: list, preview, import, analyse, save an analysis, approve permissions, prepare a device, remove, serve a file; `settle` marks an ended analysis failed.
- `packages/backend/server/src/plugins/registry/library/controller.ts`: the `/library` endpoints and who may call each.
- `packages/backend/server/src/plugins/registry/library/source.ts`: reading a link (`parseRepoUrl`, `refCandidates`), frontmatter, names and descriptions, `findInTree` with the file limits, `skillFromFile`, `agentFromFile`, `safeRelativePath`.
- `packages/backend/server/src/plugins/registry/library/github.ts`: `GitHubRepoReader`: the commit a link points at, the file list, file text, and the error sentences.
- `packages/backend/server/src/plugins/registry/library/analysis.ts`: `cleanAnalysis`, `approvable`, the analysing job's body and context limit.
- `packages/backend/server/src/plugins/registry/library/refs.ts`: `library:<id>` refs, the paths files are served at, `grantFor`.
- `packages/backend/server/src/models/library.ts`: the stored item; `upsert` clears the analysis and approvals of a changed item.
- `packages/backend/server/src/plugins/registry/skill-notes.ts`: skill notes: the title rule, the name, `renderSkillMd`, `pickNoteSkills`, `SkillNoteService` (list, for a job, render).
- `packages/backend/server/src/plugins/registry/skill-text.ts`: `SkillTextService`: skills as text for runs in the app, the 24 ref limit and the catalog cache.
- `packages/backend/server/src/plugins/registry/skill-usage.ts`: `SkillUsageService`: recording a skill call and ranking the gaps.
- `packages/backend/server/src/models/agent-skill-use.ts`: the ledger rows and the grouped count of missed calls.
- `packages/backend/server/src/plugins/registry/controller.ts`: the `/skills`, `/skills/text`, `/skills/:docId/SKILL.md`, `/jobs/:jobId/skill-uses` and `/skill-gaps` endpoints.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `profile` and `libraryGrant`: note and library skills and approved permissions added to a claimed job.
- `packages/backend/server/src/plugins/registry/run-surroundings.ts`: `declaredNeeds`: the commands and secret names the items of a job declare.
- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: the MCP tools `import_skills` and `save_library_analysis` (`libraryTools`).
- `packages/backend/server/src/plugins/registry/releases/service.ts`: `token`: the workspace's `GITHUB_TOKEN` secret, else the server's.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/skill-library/index.tsx`: the Skill library page, the import box, `agentDraftFromLibrary`.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/index.tsx`: "New agent" then "From GitHub…" (`ImportAgentsDialog`).
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/agent-editor.tsx`: the Skills list in the agent editor.
- `packages/frontend/core/src/modules/agents/services/skills-prompt.ts`: `skillsSection` and the two budgets.
- `packages/frontend/core/src/modules/agents/services/executor.ts`: `skillsPrompt`: skills in the prompt of a run in the app and its log line.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: the app's calls to the library and skills endpoints; `isSkillNoteTitle`.
- `packages/frontend/core/src/blocksuite/block-suite-header/menu/export-skill.tsx`: "Export as SKILL.md".
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flags `enable_skill_library` and `enable_agent_skills_everywhere`.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/library.spec.ts`: links, frontmatter, finding skills and agents, cleaning an analysis, what may be approved, what a job gets, preview, import, approve, prepare, serving files.
- `packages/backend/server/src/plugins/registry/__tests__/skill-notes.spec.ts`: skill note titles and names, rendering, refs, which notes a job gets.
- `packages/backend/server/src/plugins/registry/__tests__/skill-text.spec.ts`: skills as text: notes, library, catalog names, refs dropped, a failing skill.
- `packages/backend/server/src/plugins/registry/__tests__/skill-usage.spec.ts`: recording a call, refused bodies, ranking gaps, limit and since.
- `packages/frontend/core/src/modules/agents/services/skills-prompt.spec.ts`: the skills section, shares and cuts.

## Related specs

- `agents/agent-definitions`: the skill catalog, each model's default skills, the `analyze-library` and `prepare-device` profiles, and which commands and tools always ask.
- `agents/agent-run-lifecycle`: queuing and claiming the jobs this capability starts.
- `agents/run-questions-and-approvals`: asking before a tool that is not allowed, which approved permissions skip.
- `agents/plans`: the role recorded with a plan step's skill call.
- `runners/cloud-agent-runner`: fetching a job's skills and their files into the run, and sending each skill call to the ledger.
- `runners/runner-protocol`: the claim that carries the profile with its skills.
- `mcp/mcp-server`: how MCP tools are listed and called.
- `platform/feature-flags`: how the two flags are switched.
- `automations/workspace-secrets`: where the `GITHUB_TOKEN` secret is kept.
- `platform/release-and-deploy`: the other reader of that token.
- `agents/on-device-ai`: the on-device model whose context sets the 6,000 character budget.
- `workflow: notes/skills-from-notes`: wf's own rendering of "Skill:" notes into SKILL.md files.
- `workflow: runner/agent-job-runner`: wf's runner, which fetches a claimed job's skills.

## Requirements with no test

- The library is read by workspace members and changed by those who may change its settings.
- The library lists its items with their analysis: the order, and the fields other than `agent`.
- A link is read at one commit: the unknown-ref error and the 400 for a bad `sha`.
- An import stores the chosen items with their files: the message for chosen items that are gone, and a file dropped for its path at import (the path rule itself is tested).
- Only permissions the analysis found, and none that always asks, can be approved: the 400 for a body that is not a list and the 404 for an unknown item.
- GitHub is read with the workspace's token when it has one.
- Each folder with a SKILL.md is a skill, with its text files: the limits of 40 files and 1 MiB.
- Items are named and described from their own files: the first of two same-named items, and the limit of 100.
- Importing again updates the item of the same kind and name: the clearing of approvals and analysis for changed content (the test's stand-in store only resets the state).
- Each new or changed item is analysed by an agent run: the failed state when no run can start, an unchanged failed item left alone, and the cut of the context.
- A job gets only the skill notes it names, from its own workspace: a job with no starter.
- An analysis is saved through the MCP tool and replaces the earlier one: the tool itself and its permission check.
- An analysis whose run ended without saving reads as failed.
- An item can be removed.
- Agents can import through an MCP tool.
- Skill notes are listed and served to those who can read them.
- The app can export a skill note.
- The server gives the text of skills for runs in the app: the limit of 24 refs, the hour-long cache and the older copy served on failure.
- A run in the app reads its skills in its prompt, within a budget: the log line and which runs get which budget.
- The app has a Skill library page in workspace settings.
- An imported agent file becomes an agent on the Cloud runner.
- The agent editor offers catalog, note and library skills.

## Open questions

- A preview marks an item `same` when its main file and its file paths match the library's; an import treats it as changed when a file's text differs too. A skill whose script changed but whose SKILL.md did not shows as "already imported" and starts unticked, though importing it would update it and clear its approvals.
- `LibraryImportError` carries a status (404, 429, 502) that nothing reads: every import and preview failure is answered as 400.
- An import with a `sha` reads the repository at that commit without checking it is the commit the link's ref points at, or one the preview showed.
- A job status of `moved` counts as ended, so an analysing run that was moved to another device marks its item failed even if the moved run later saves.
- Skill notes are found by a title starting with "skill", up to 500 notes, with no check for the trash: a trashed "Skill:" note is still listed and still served.
- An agent item's `tools` and `model` are shown in the library, but the agent made from it gets neither: it runs Claude Code with the profile's tools.
- The app's check for a skill note title (`isSkillNoteTitle`) accepts "Skill: !!!", which the server does not name; the export item is shown and the download then fails with 404.
- A removed library item, or a skill note renamed away from "Skill:", stays in the agent's saved skills as a ref that no run gets; nothing tells the user.
- A preview counts a skill's files by size and extension only; the import then drops a file whose path has a character outside letters, digits, spaces and `_.@+()-`, without saying so. The preview's count can be higher than what is stored.
- The title rule allows spaces before "Skill:", but notes are found by a title that starts with "skill". Whether a title stored with leading spaces is ever listed depends on how titles are stored, which this capability does not decide.
- The Skill library page upper-cases the first letter of a row's state, so an item for macOS reads "MacOS only".
- `import_skills` takes no `sha`: a preview through the tool and the import after it can read two different commits.
- The frontmatter key `allowed-tools` of a SKILL.md is read (`skillFromFile`) but used nowhere: it is not stored, shown or approved.
