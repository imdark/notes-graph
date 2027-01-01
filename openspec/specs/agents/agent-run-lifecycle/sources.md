# agent-run-lifecycle: sources

## Code

- `packages/backend/server/src/plugins/registry/jobs.ts`: `RegistryJobService`: `enqueue`, `enqueueAutomation`, `releaseHeld`, `failHeld`, `refuseOverdue`, `get`, `list`, `rerun`, `claimNext`, `claimed`, `report`, `ended`, `cancel`, `noteLostRunner`, `noteUnclaimed`, `followedJob`, `toJobDto`, `sliceLog`, `parseTaskIds`, `parseUsd`, `parseTitle`, `automationOfToken`, and the limits (`MAX_INSTRUCTIONS`, `MAX_CONTEXT`, `MAX_TITLE`, `MAX_TASKS`, `LEASE_LAPSE_GRACE_MS`, `UNCLAIMED_AFTER_MS`, `RUNNER_QUIET_MS`).
- `packages/backend/server/src/models/registry-job.ts`: `RegistryJobModel`: `createInLine`, `listOverdue`, `refuseOverdue`, `claim`, `claimWithin`, `claimOldest`, `countHeld`, `report`, `afterLostRace`, `requeue`, `leaveHeld`, `failAfterEnd`, `cancel`, `suspend`, `wake`, `appendLog`, `noteLeaseLapsed`, `noteUnclaimed`, `list`, `latestStates`, `listRunningForWatch`, `recentDurations`, `recentRunLengths`; `JOB_TERMINAL`, `JOB_LOG_CAP`, `MAX_LISTED_JOBS`, `logStamp`, `backInContactNote`, `ReportRefused`.
- `packages/backend/server/migrations/20261231000000_registry_job_claim_seq/migration.sql`: the `claim_seq` a report is checked against.
- `tools/agent-runner/src/serve.ts`, `api.ts` (`withClaim`), `run-tools.ts` (`orCancelled`) and `paid.ts`: the cloud runner sends its claim with every write and stops on a 409.
- `packages/backend/server/src/plugins/registry/controller.ts`: the routes `enqueueJob`, `listJobs`, `getJob`, `rerunJob`, `cancelJob`, their permission checks, and the token name passed to `enqueue`.
- `packages/backend/server/src/plugins/registry/duplicate-starts.ts`: `mayShareRun`, `sameStart`, `comparableContext`: when a second start shares a run.
- `packages/backend/server/src/plugins/registry/job-gates.ts`: `JobGates`: the gates that hold a new run.
- `packages/backend/server/src/plugins/registry/waiting-line-cron.ts`: `WaitingLineCron`: the five-minute sweep of overdue runs.
- `packages/backend/server/src/plugins/registry/job-watch.ts`: `JobWatchCron`, `trouble`, `troubleText`, `SEVERITY`: the watch on running jobs.
- `packages/backend/server/src/plugins/registry/run-progress.ts`: `runKind`, `quietLimit`, `quietLimits`, `sideEffects`, `minutes`, `RUN_KIND_NAMES`.
- `packages/backend/server/src/plugins/registry/agent-profiles.ts`: `ACCESS_LEVELS`, and the profiles whose `workdir` makes a run a `code` run.
- `packages/backend/server/src/plugins/registry/config.ts`: `registry.maxWaitingRuns`, `registry.maxWaitMinutes` and their environment variables.
- `packages/backend/server/migrations/20261230000000_registry_job_events/migration.sql`: the table and triggers that record each change of a run's state.
- `packages/backend/server/src/plugins/automations/service.ts`: registers the gate and calls `releaseHeld`, `failHeld` and `failAfterEnd`.
- `packages/backend/server/src/models/registry-device.ts`: `runnerSeenAt`, `maxJobs` and `adminOnly`, read here.
- `packages/backend/server/src/base/nestjs/exception.ts`: `mapAnyError`: why the 404 of an unknown job on the read, cancel and rerun routes carries no message of its own.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/use-run-actions.ts`: `useRunActions`: Run again on the desktop.
- `packages/frontend/core/src/mobile/pages/workspace/agents.tsx`: the phone's agents page and its own Run again.
- `packages/frontend/core/src/modules/agents/services/run-session.ts`: `queues`, `onDeviceBusy`: when a run waits for the one going on this device.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: queuing, gates, the brief's limits, task ids, the cost cap and level, transcript offsets and stamps, admin-only devices, the job limit, ending and cancelling, the lost-contact and nothing-is-picking-up notes, the push at the end.
- `packages/backend/server/src/__tests__/models/registry-waiting-line.spec.ts`: shared starts, the full line, claims that race, overdue runs, on a real database.
- `packages/backend/server/src/__tests__/models/registry-job-events.spec.ts`: the record of states.
- `packages/backend/server/src/__tests__/models/registry-job-suspend.spec.ts`: suspending, waking, cancelling a suspended run.
- `packages/backend/server/src/__tests__/models/registry-job-report.spec.ts`: a report from a lost claim, a runner back before a new claim, a report racing a cancel, on a real database.
- `tools/agent-runner/src/__tests__/automation-jobs.spec.ts`: reports carry the claim; a refused report stops the run without an error report.
- `tools/agent-runner/src/__tests__/claim.spec.ts`, `suspend.spec.ts` and `paid.spec.ts`: a refused write stops the run, tells the agent to stop, keeps a suspended run's files and spends nothing.
- `packages/backend/server/src/plugins/registry/__tests__/duplicate-starts.spec.ts`: what counts as the same context.
- `packages/backend/server/src/plugins/registry/__tests__/job-continues.spec.ts`: follow-ups.
- `packages/backend/server/src/plugins/registry/__tests__/job-lookups.spec.ts`: running a run again.
- `packages/backend/server/src/plugins/registry/__tests__/job-started-by-automation.spec.ts`: the run token's name, a start marked with its automation, and a rerun that keeps it.
- `packages/backend/server/src/plugins/registry/__tests__/job-watch.spec.ts`: lost, silent, idle and long runs, the push's line, and the sweep.
- `packages/backend/server/src/plugins/registry/__tests__/run-progress.spec.ts`: the kinds of run and their quiet limits.
- `packages/backend/server/src/plugins/registry/__tests__/job-moves.spec.ts`: a moved run takes no further reports and is not announced as finished.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/use-run-actions.spec.tsx`: Run again from a page of runs and from the run's own note, a busy device, a deleted agent.

## Related specs

- `runners/runner-protocol`: the calls a runner makes (claim, report, suspend), their request and answer shapes, the registry switch, and what counts as a side effect in a transcript.
- `agents/run-questions-and-approvals`: questions, permissions, "Allow all" and messages to a run.
- `agents/task-claims`: what queuing, claiming and ending do to a run's tasks.
- `agents/agent-spend-and-routing`: the monthly budget that refuses a start, and the session limit that puts a run back in the queue and holds new starts.
- `agents/run-move-and-checkpoint`: moving a run, the `moved` status, and when checkpoints are dropped.
- `agents/run-review`: a run's changes, rating, forks and artifacts.
- `agents/plans`: plan steps, which hear of a cancelled step through `registry.job.finished`.
- `agents/agent-definitions`: access levels and the profile a claimed run gets.
- `automations/agent-run-hooks`: the prestart hooks behind a gate, and end hooks that fail a run after it ended.
- `automations/automations`: when an automation's job is queued, its payload and its run token.
- `apps/agent-push-notifications`: what is pushed when a run ends or is in trouble, and when a push is held back.
- `mcp/mcp-agent-control`: `start_agent_run` and the catch-up of a run.
- `runners/device-registry`: devices, `agentTarget`, `adminOnly`, `maxJobs`.
- `workflow: runner/agent-job-runner`: `wf agent serve`, the runner the transcript notes point to.
- `gale: terminals/agent-runs`: the editor's list of runs, and starting, repeating and stopping them.

## Requirements with no test

- Queuing a run needs settings access and a device open to agents: the permission check (the tests call the service, not the route).
- A start with no brief, or too long a one, is refused: the 200,000-character limit on `context`.
- A start's other fields are cleaned, not refused: the cuts of `agentName` and `title`, the default of 8 steps, `tools` that is not a list, the 200-task cap and the rounding of the cost cap.
- A start made with an automation's run token is marked as that automation's: that the route reads the token's name (the tests cover the name and the service).
- An automation's job is queued only on a device open to agents: all but the admin-only refusal.
- A second start of the same work shares the run already going: that a start differing in cost cap, tools or skills gets a run of its own.
- What two starts' contexts may differ in: space at the end of lines.
- A run that waited too long to start is refused: the five-minute schedule, the 200 a pass, and the check that the registry is enabled.
- A gate can hold a run before any runner may take it: the rewritten instructions or context on release, and the "⛔" line of a failed held run.
- A claim hands out the oldest job that can run: the oldest-first order among several queued jobs, and `runAfter` at the claim.
- Cancelling stops a run that has not ended: the permission check, the 404, and `registry.job.finished` for a plan's step.
- Running a run again queues a new job as it was asked for: the permission check, the 404, and the refusal of a job that is not an agent run.
- Run again in the app starts the run's agent on the same blocks: the phone's agents page, which has code of its own.
- Run again starts nothing when the agent or the blocks are not known: the blocks that were not recorded, and the phone.
- Every transcript line is stamped and only the tail is kept: the 200,000-character cap and the count of dropped characters (the tests cover the stamps and reading from an offset).
- The watch says what is wrong in one line: the lost line's wording apart from the sweep's case, and the `high` and `medium` levels.
- A kind of run's quiet limit comes from its past runs: that the last 200 `done` runs are the ones read.
- Runs are listed newest first with filters: every filter, the order, the limits and the refusals. Only the missing transcript is tested.
- One run is read with its transcript from an offset: the 404.
- A run's start and end are announced to the rest of the server: the fields of `registry.job.started`.

## Open questions

- On the phone Run again shows no toast, while the desktop Agents page does. The new run shows at the top of the phone's page, or in its queue. Should the phone say it too?
- The read, cancel and rerun routes raise their 404 with the text "No job '<id>' in this workspace", but the server's error mapping answers every such 404 with "Resource not found." Routes that raise the server's own not-found error (asking, answering, suspending) do carry that text. Whether the plain 404 is meant is undecided.
- A report with status `running` on a run that already ended `done` or `error` sets it back to `running` with a new lease, and the same report on a `held` or `queued` run makes it `running` with no claim: only `cancelled` and `moved` runs are protected. Whether a report should be able to do either is undecided.
- A second ending report on an ended run announces `registry.job.finished` again and asks for the push again. A late report on a cancelled run announces it too and hands its tasks back again, although cancelling itself announces nothing unless the run is a plan's step.
- `maxSteps` and `leaseSeconds` are turned into numbers with no check, so a value that is not a number, or a negative lease, reaches the database call as it is.
- The transcript cap counts characters, not bytes.
- The watch on running jobs runs every five minutes whether or not the registry is enabled; the sweep of overdue runs checks it first.
- The nothing-is-picking-up note counts 60 seconds from when the run was created, not from when it was last queued, so a run put back in the queue after a suspension gets it at once when its runner is quiet.
- The comment on the nothing-is-picking-up note says the cloud runner has no device row. A run can only be queued on a device that has one.
- The lines a failed gate and an end hook write after "⛔" are appended as they are: unlike the waiting limit's line, they do not start a new line when the transcript ended mid-line.
- `.claude/skills/verify-notes-graph/features/agents.md` describes how to check these flows by hand. It is a how-to, not a contract, and nothing in the spec rests on it alone.
- Mismatch with `workflow: runner/agent-run-interaction`: a claimed job's `suspendAfterMs` is not read by wf and it never calls `suspend`, so a run waiting on a question on a wf device keeps its slot for as long as the person takes.
- Mismatch with `workflow: tools/wf-tools-mcp`: `wf agent runs` has no mark for the statuses `held` and `moved` and shows such a run with `?`.
- Mismatch with `gale: terminals/agent-runs`: the editor does not know the status `held`. A held run's board is fetched once, shown as `ended` and never fetched again, its log is not kept up with, and its menu has no `Stop it`.
- Mismatch with `gale: terminals/agent-runs`: a run waiting for an answer keeps the status `running` and says so only in `state`, which the editor does not read, so it shows the run as working.
- Mismatch with `gale: terminals/agent-runs`: the jobs listing holds automation jobs too. The editor offers `Run it again` on them, and the server refuses with "Only agent runs can be run again from here."
- Mismatch with `gale: terminals/agent-runs`: the editor takes any transcript line that starts `✓` for the end of the run, so "✓ Back in contact with <device>" reads as its end, and the server's lines that start `⚠`, `⏸`, `↪`, `✉`, `◆` or `⛔` read as the agent's words.
