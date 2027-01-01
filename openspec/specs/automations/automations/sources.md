# automations: sources

## Code

- `packages/backend/server/src/plugins/automations/controller.ts`: the routes under `/api/workspaces/:workspaceId/automations`, the checks on a definition and on code, the wire shapes.
- `packages/backend/server/src/plugins/automations/service.ts`: starting a run, the job payload, retries, events, calls between automations, tools runs, the describing run.
- `packages/backend/server/src/plugins/automations/triggers.ts`: the trigger types, their checks, the next schedule time, event matching.
- `packages/backend/server/src/plugins/automations/cron.ts`: the poll every minute.
- `packages/backend/server/src/plugins/automations/text-triggers.ts`: the watcher for text and task triggers, the search and its limits.
- `packages/backend/server/src/plugins/automations/task-triggers.ts`: what an open task is, and a task run's input.
- `packages/backend/server/src/plugins/registry/task-status.ts`: how a block's task status is read (`readStatus`).
- `packages/backend/server/src/plugins/automations/requires.ts`: the list of tools, the check put in front of the code, the check, install and update code.
- `packages/backend/server/src/plugins/automations/describe-run.ts`: the description's shape and the agent run that writes one.
- `packages/backend/server/src/plugins/automations/hooks.ts`: the list of templates (the hook behaviour in this file is `automations/agent-run-hooks`).
- `packages/backend/server/src/plugins/automations/nightly-templates.ts`: the two nightly templates.
- `packages/backend/server/src/base/utils/secret-patterns.ts`: the secrets the learn template blanks in its examples.
- `packages/backend/server/src/plugins/automations/youtube-transcript-template.ts`: the shell template with a tools list.
- `packages/backend/server/src/plugins/automations/index.ts`: the module.
- `packages/backend/server/src/models/automation.ts`: versions, deployments, runs, how many runs are kept, the run records the text and task triggers look up.
- `packages/backend/server/schema.prisma`: the `Automation`, `AutomationVersion`, `AutomationDeployment` and `AutomationRun` tables, their defaults and cascades.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `enqueueAutomation` (the job's fields, the device checks, admin-only devices), the `registry.job.started` and `registry.job.finished` events, and the run token's name.
- `packages/backend/server/src/models/doc.ts`: raises `doc.updated` when a note's record is written.
- `packages/backend/server/src/core/doc/adapters/workspace.ts`: raises `doc.snapshot.updated`, which the text and task triggers listen to.
- `packages/backend/server/src/core/permission/types.ts`: which workspace roles hold `Workspace.Read` and `Workspace.Settings.Update`.
- `packages/frontend/core/src/components/automations/index.tsx`: the Automations page: list, runs, tools checks, Fix it, what only owners and admins see.
- `packages/frontend/core/src/components/automations/editor.tsx`: the editor.
- `packages/frontend/core/src/components/automations/describe.ts`: how the page words triggers and run states, and what the editor refuses.
- `packages/frontend/core/src/components/automations/run-failure.ts`: the failure handed to the Fix it agent.
- `packages/frontend/core/src/modules/agents/services/automation-tools.ts`: how the app reads tools runs, and the install and update questions.
- `packages/frontend/core/src/modules/agents/services/automation-hand-off.ts`: which automations are offered by hand and the input they get.
- `packages/frontend/core/src/modules/agents/services/automations.ts`: the app's client for the API.
- `packages/frontend/core/src/components/hooks/notesgraph/use-register-agent-commands.tsx`: the "Run automation" palette commands.
- `packages/frontend/core/src/blocksuite/view-extensions/agents/block-actions.ts`: automations in a line's assign menu.
- `packages/frontend/core/src/components/capture/hand-off.tsx`: automations in the capture hand-off list.
- `docs/reference/automations.md`: the reference for people writing automations.

## Tests

- `packages/backend/server/src/plugins/automations/__tests__/service.spec.ts`: starting runs, the payload, time limits, finishing, retries, tools runs, events, the doc.updated limit, calls.
- `packages/backend/server/src/__tests__/models/automation-retry-wait.spec.ts`: when a retry can be claimed, that it holds up nothing else on its device, and what calls it off, on a real database.
- `packages/backend/server/src/plugins/automations/__tests__/triggers.spec.ts`: trigger checks, next run time, time zones, event matching.
- `packages/backend/server/src/plugins/automations/__tests__/text-triggers.spec.ts`: text triggers end to end against a fake note.
- `packages/backend/server/src/plugins/automations/__tests__/task-triggers.spec.ts`: task triggers.
- `packages/backend/server/src/plugins/automations/__tests__/requires.spec.ts`: the tools list and the check, install and update code run against a fake `sh`.
- `packages/backend/server/src/plugins/automations/__tests__/describe-run.spec.ts`: the description and the describing run.
- `packages/backend/server/src/plugins/automations/__tests__/nightly-templates.spec.ts`: the nightly templates' code.
- `packages/backend/server/src/plugins/automations/__tests__/youtube-transcript-template.spec.ts`: the YouTube template's code.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: an automation job is refused on an admin-only device when it runs for someone who is not a server admin.
- `packages/frontend/core/src/components/automations/describe.spec.ts`: trigger wording and editor checks.
- `packages/frontend/core/src/components/automations/run-failure.spec.ts`: the Fix it failure.
- `packages/frontend/core/src/modules/agents/services/automation-tools.spec.ts`: reading tools runs, the install and update questions and their summaries.
- `packages/frontend/core/src/modules/agents/services/automation-hand-off.spec.ts`: which automations are offered and their input.
- `packages/frontend/core/src/components/capture/hand-off.spec.tsx`: automations in the capture hand-off list, with the flag on and off.

## Related specs

- `automations/agent-run-hooks`: `hook` triggers, what a hook run does to an agent run, webhook tokens and `POST /api/automations/hooks/:token`.
- `automations/workspace-secrets`: the secrets an automation names.
- `automations/block-monitors`: the `monitor.reading` event, and monitors that run an automation.
- `runners/runner-protocol`: the claim that hands a runner the job with its secrets and run token.
- `runners/cloud-agent-runner`: how the cloud runner executes `node` automation code and its `notesgraph` helpers.
- `workflow: runner/device-automations`: how `wf` runs `node`, `shell` and `actions` automations on a device.
- `agents/agent-run-lifecycle`: queuing a job on a device, admin-only devices, the job's end.
- `agents/agent-definitions`: the `describe-automation` profile.
- `mcp/mcp-agent-control`: the `automation_*` tools (runs with trigger type `agent`), `automation_run_status` and `set_automation_description`.
- `platform/access-tokens`: the run's access token.
- `platform/feature-flags`: `enable_automation_hand_off`, `enable_automation_run_fix`, `enable_automation_tools`.
- `notes/living-answers`: what the living answers template calls.
- `capture/discover-feed`: what the Discover template calls.
- `capture/virtual-views`: what the YouTube and WhatsApp templates feed.

## Requirements with no test

- Reading automations needs workspace read and changing them needs settings access (no test checks the refusals).
- An automation is created from a name and a list of triggers.
- A definition's description, note, secrets and switch are cleaned: all but the description's shape.
- A definition's runtime, time limit and retries are checked.
- A run's time limit is capped by its runtime: the cap when saving. The cap when sending is tested.
- Automations are listed and read with their deployments, versions and code.
- An update changes only the fields given and books the schedule again: the route. The next run time is tested.
- Deleting an automation removes everything kept for it.
- Code is kept in numbered versions.
- A deployment points one device at one version.
- Run now starts a manual run of the deployed version: the route, and the refusal for a named target. "isn't deployed anywhere yet" is tested.
- An automation's job is named after the automation.
- A run goes only to a device that takes its creator's code: the unknown device and the device that is not an agent target. The admin-only refusal is tested.
- A run's input is at most 256 KiB.
- A run follows its job to an end: `queued` to `running` at the claim, the revoked token, the 100,000 character cut.
- A failed run is tried again while attempts remain: a disabled automation is not retried.
- A retry waits 1, 5, then 15 minutes: which version a retry runs. The waits are tested.
- Runs are listed newest first and only the newest are kept.
- Schedules are started by a poll every minute.
- A workspace event starts the automations that listen for it: `run.started`, `run.failed` and `monitor.reading` being raised. Matching and `job.finished` are tested.
- Each event offers fixed fields to filter on.
- A text match that had its run starts no other in that note: the 20,000 character and 200 match limits.
- Text searches and waiting matches are bounded: the limits of 10, 500 and 5000.
- One automation's run can start another, without cycles: the refusal of a `caller` with a missing id.
- The server offers templates to start from: the route and the full list of ids.
- The Automations page lets only owners and admins change things.
- The app checks a shell automation's tools and asks before installing: the check after a save, the flag and the menu items. The questions and summaries are tested.
- The app offers runnable automations beside the agents: the flag in the palette and the line menu. The choice of automations, the input and the capture list with the flag off are tested.
- The app offers Fix it on a run that failed: the flag and the owner or admin rule.

## Open questions

- Every update re-books the schedule from now, so renaming an automation with an interval trigger restarts its interval. Whether that is meant is not said anywhere.
- Run now starts a disabled automation, while schedules, events, note triggers, webhooks and retries skip it. Whether that is meant is not said anywhere.
- Creating an automation with `enabled: false` and a schedule trigger still sets `nextRunAt`; only an update clears it. The poll skips it either way, but the list shows a next run for an automation that is off.
- A text search that passes 150 ms throws, and the triggers of the automations after it are not looked at for that snapshot.
- "One run per match" rests on the run record, and only the 200 newest runs are kept. After that the note's history is what stops a second run.
- A text match is recorded by its text and note, not by its trigger, so two text triggers of one automation that match the same text share one run.
- A first look at a note waits one second before reading its history. Whether that is long enough on a busy server is not tested.
- The doc says emptying a description later does not start another describing run. Saving unchanged code while version 1 is the latest answers version 1 again, which does start one when the description is empty.
- A job's end is announced when a runner reports on it. An automation job cancelled before any runner claimed it gets no such report, so its run stays `queued`.
- `AutomationRun.spawnedJobIds` is in the schema and nothing writes or reads it.
- The schema comment on `AutomationRun.trigger` lists five trigger types; runs also carry `hook`, `text`, `task`, `call`, `agent`, `check`, `install` and `update`.
- The doc names the template "Learn from agent runs nightly"; the code names it "Learn from agent runs and conversations nightly". The doc's opening list of triggers leaves out text and task triggers.
- Mismatch with `workflow: runner/device-automations`: automation code on a wf device gets no `notesgraph` helper and no `crypto`, only `secrets.NOTESGRAPH_TOKEN` and `secrets.NOTESGRAPH_WORKSPACE`. The Discover, living answers, interview and nightly templates call `notesgraph.fetch`, so deployed to a wf device each fails with "notesgraph is not defined". Nothing on the page says so.
