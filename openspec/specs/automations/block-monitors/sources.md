# block-monitors: sources

## Code

- `packages/backend/server/src/plugins/monitor/controller.ts`: the routes under `/api/workspaces/:workspaceId/monitors`, the wire shapes, who may do what.
- `packages/backend/server/src/plugins/monitor/service.ts`: running a monitor of each kind, taking a job's result, page-change checks, recording a reading, alerts, failures and the pause, the checks on a definition, Test now.
- `packages/backend/server/src/plugins/monitor/extract.ts`: the extractors, the conditions and the block's line.
- `packages/backend/server/src/plugins/monitor/page-diff.ts`: a page's text, the baseline key, the diff and its limits.
- `packages/backend/server/src/plugins/monitor/judge.ts`: the model call that decides whether a page change is one the instructions ask about.
- `packages/backend/server/src/plugins/monitor/cron.ts`: the poll every minute and its batch of 200.
- `packages/backend/server/src/plugins/monitor/index.ts`: the module.
- `packages/backend/server/src/models/monitor.ts`: monitors, due monitors, readings and how many are kept.
- `packages/backend/server/src/models/registry-job.ts`: the job list `GET /:id/runs` reads, newest first.
- `packages/backend/server/schema.prisma`: the `Monitor` and `MonitorReading` tables.
- `packages/backend/server/src/base/utils/ssrf.ts`: the guarded fetch a URL check goes through, and its "too large" error.
- `packages/backend/server/src/base/job/queue/queue.ts`: the queue whose job id keeps one monitor from being queued twice.
- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: the `report_monitor_value` tool.
- `packages/backend/server/src/core/notification/service.ts`: the in-app and email monitor alert.
- `packages/backend/server/src/plugins/registry/push.ts`: the phone push for a monitor alert.
- `packages/frontend/core/src/modules/agents/services/monitors.ts`: the app's client for the API.
- `packages/frontend/core/src/desktop/dialogs/monitor-view.tsx`: the monitor's view: chart, readings, log, setup, ask, and which model Ask goes to.
- `packages/frontend/core/src/desktop/dialogs/monitor-editor.tsx`: the monitor editor: Test, Run, skills.
- `packages/frontend/core/src/modules/agents/services/monitor-chat.ts`: what the Ask tab sends.
- `packages/frontend/core/src/blocksuite/view-extensions/agents/block-runs-widget.ts`: the monitor chip on a block and what it opens.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the three monitor flags and their defaults.

## Tests

- `packages/backend/server/src/plugins/monitor/__tests__/service.spec.ts`: readings, alerts, the pause, command, agent and automation monitors, the instructions an agent is given, the checks on a definition.
- `packages/backend/server/src/__tests__/e2e/monitor/rights.spec.ts`: who may make, change, run, stop and delete each kind of monitor, over HTTP.
- `packages/backend/server/src/plugins/monitor/__tests__/extract.spec.ts`: the extractors, the conditions and the block's line.
- `packages/backend/server/src/plugins/monitor/__tests__/page-diff.spec.ts`: page-change checks, the page text, the diff, the model's part.
- `packages/backend/server/src/__tests__/copilot/mcp-monitor-value.spec.ts`: `report_monitor_value`.
- `packages/frontend/core/src/modules/agents/services/monitors.spec.ts`: the app's client.
- `packages/frontend/core/src/desktop/dialogs/monitor-view.spec.tsx`: the monitor's view, its tabs and where Ask goes.
- `packages/frontend/core/src/modules/agents/services/monitor-chat.spec.ts`: the Ask tab's message.

## Related specs

- `automations/automations`: the `monitor.reading` event trigger, and the automation an automation check starts.
- `agents/agent-run-lifecycle`: the device jobs a command check and an agent monitor queue.
- `notes/dashboards`: charts of a monitor's readings in a note.
- `apps/agent-push-notifications`: the monitor alert push.
- `mcp/mcp-server`: the endpoint `report_monitor_value` is served from.
- `mcp/mcp-write`: `update_block`, which an agent monitor writes its block with.
- `agents/ai-chat`: the server model the Ask tab uses for a check.
- `platform/feature-flags`: `enable_monitor_view`, `enable_monitor_run_button`, `enable_monitor_skills`.

## Requirements with no test

- A monitor belongs to the person who made it: another person's monitor, and a note the caller cannot edit.
- A monitor is created from a definition and read at once.
- A monitor's record says its setup and its last result.
- A definition is checked before it is saved: the `kind`, a command check's needs, the list of sources, an agent monitor's needs, the wording of each refusal but the automation one. That intervals, a URL check's URL and an automation check are refused is tested.
- A check names how its value is extracted: the list of types, the missing pattern, and what a check with no extractor reads. The page-change rule is tested.
- A monitor is updated, resumed and deleted by its maker.
- Due monitors are run by a poll every minute.
- A URL check fetches the page on the server: the request guard, the 20 second and 5 MiB limits, an answer outside 2xx.
- Regex, JSON path and text extractors return a value of at most 500 characters: a regex that matches nothing, an empty response, a list or object as JSON.
- A command check and an agent monitor run as jobs on the monitor's device: the run with no device.
- A monitor that is waiting on a job starts no other.
- A finished job's result becomes the reading: a job that did not end `done`.
- A condition decides whether a reading alerts: `always`, and a threshold with no limit or a reading that is not a number.
- Alerts go out by the channels the monitor asks for: a reading kept when its alert fails.
- Every value and every failure leaves a reading: the 200 kept, the readings route, the `monitor.reading` announcement.
- A page-change check first takes a baseline: the 256,000 character limit and a page with no text.
- A changed page is reported with its diff: the wording of the value.
- A page that changed too much is said so and taken as the new baseline: the one second and 24 KiB limits and the wording of the value. The 1000 line limit is tested.
- A URL check can be tried without saving anything.
- A monitor's device jobs can be listed.
- The app shows a monitor's readings, log, setup and a chat: that the flag gates it.
- Ask goes to the monitor's agent only when one has run: a `research` monitor and an agent monitor that has not run.
- The monitor editor can test, run and assign skills: Test, Run, the skills and the chip with the view off. A refused save showing the server's reason is tested.

## Open questions

- `condition` is not checked when a monitor is saved. One with an unknown `type` writes the block and then fails each run, so the monitor pauses after five.
- A check saved with no `extract` is checked as `number`, and a URL check runs as `number`, but a command or automation check with no `extract` reads its result as `text`. Whether the two defaults should be one is undecided.
- `PATCH` does not re-book `nextRunAt` when the interval changes, so a shorter interval starts only after the old wait. Whether that is meant is undecided.
- An automation check's jobs carry the automation's id, not `monitor:<id>`, so `GET /:id/runs` lists none for it and the view shows it the "web check" text. Whether it should have a log is undecided.
- A monitor created with `enabled: false` still gets its first run, and Run now runs a paused monitor without turning it on. Whether either is meant is undecided.
- A job that is cancelled before a device takes it is not announced as finished, so a monitor waiting on it waits until the 2 hour rule drops the wait.
- A comparison that passes one second is reported as "more than 1000 lines changed".
- A comment in `page-diff.ts` says lines that only moved are not a change. A moved line counts as one removed and one added, so it is reported.
- The schema's comment on `Monitor.source` names `url` and `command` only; `automation` is a third.
- `page-diff.ts` carries a TODO to compare only a page's main text, so navigation and footers stop counting; today the whole page's text is compared.
