# runner-protocol: sources

## Code

- `packages/backend/server/src/plugins/registry/controller.ts`: `RegistryController`: both URL prefixes, `assertEnabled`, and the routes `claimJob`, `runnerStatus`, `reportJob`, `setJobTitle`, `askQuestion`, `getQuestion`, `takeSteers`, `suspendJob`, `logDecision`, `addArtifact`, `uploadCheckpoint`, `downloadCheckpoint` with their permission checks.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `RegistryJobService`: `claimNext`, `claimed`, `agentToken`, `revokeAgentToken`, `revealSecrets`, `runIdentity`, `runnerStatus`, `report`, `setTitle`, `getQuestion`, `takeSteers`, `suspend`, `logDecision`, `addArtifact`, `uploadCheckpoint`, `readCheckpoint`; `JobDto`, `QuestionDto`, `ArtifactDto`, `capChanges`, `safeArtifactName`, `mimeFromName`, and the limits (`MAX_CHANGES_BYTES`, `MAX_ARTIFACT_BYTES`, `MAX_ARTIFACTS_PER_JOB`, `MAX_CHECKPOINT_BYTES`, `MAX_DECISION_FIELD`, `MOVE_WAIT_MS`, `RUN_TOKEN_MARGIN_SECONDS`, `AGENT_TOKEN_DAYS`).
- `packages/backend/server/src/plugins/registry/run-surroundings.ts`: `RunSurroundings`: the shape of a claimed profile's `surroundings`.
- `packages/backend/server/src/models/registry-job.ts`: `RegistryJobModel`: `claim`, `report`, `setTitle`, `suspend`, `addDecision`, `takeSteers`, `saveCheckpoint`, `addArtifact`, `holdClaim`; `parseJobKinds`, `JOB_KINDS`.
- `packages/backend/server/src/plugins/registry/claim.ts`: `parseClaim`, `assertClaim`, `orConflict`: the claim a call sends, and its 409.
- `packages/backend/server/src/plugins/registry/skill-usage.ts` and `packages/backend/server/src/models/agent-skill-use.ts`: the claim check of a skill use.
- `packages/backend/server/src/models/registry-device.ts`: `touchRunner`: records that a runner asked for work, and its version.
- `packages/backend/server/src/plugins/registry/run-progress.ts`: `sideEffects`: the transcript lines the server reads as tool calls, questions, commits and note writes.
- `packages/backend/server/src/plugins/registry/config.ts`: `registry.enabled` and `registry.suspendWaitingMinutes` with their environment variables.
- `packages/backend/server/src/server.ts`: the body parsers: raw `application/octet-stream` up to 100 MB, JSON up to 2 MB; and the global error filter.
- `packages/backend/server/src/base/nestjs/exception.ts`: `mapAnyError`: turns a framework not-found error into the server's own with its default message, and keeps a body parser's 413.
- `packages/backend/server/src/base/error/def.ts`: the default message "Resource not found.".
- `tools/agent-runner/src/api.ts`: the cloud runner's client of these calls, the same ones `wf agent serve` makes; `withClaim` puts the run's claim on every write.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: the report's status check, transcript text and tmux session, cost and tokens, the cap on `changes`, what a claimed job carries, `suspendAfterMs`, the job limit in a claim's answer, marking the runner, decisions, taking messages.
- `packages/backend/server/src/plugins/registry/__tests__/library.spec.ts`: `surroundings` in a claimed job, and a claim when they cannot be read.
- `packages/backend/server/src/plugins/registry/__tests__/run-permissions.spec.ts`: whose the run token is, a claim that does not ask, revoking it at the end and on a cancel.
- `packages/backend/server/src/plugins/registry/__tests__/job-lookups.spec.ts`: the runner's status.
- `packages/backend/server/src/plugins/registry/__tests__/job-moves.spec.ts`: `moveTo`, the `moved` report and its answers, uploading and reading a checkpoint.
- `packages/backend/server/src/plugins/registry/__tests__/artifacts.spec.ts`: uploading a file, safe names, the mime, the refusals.
- `packages/backend/server/src/plugins/registry/__tests__/run-progress.spec.ts`: side effects read from transcript lines.
- `packages/backend/server/src/__tests__/models/registry-job-suspend.spec.ts`: suspending, twice, after an answer, and on an ended job; a report on a suspended job.
- `packages/backend/server/src/__tests__/models/registry-job-events.spec.ts`: a lapsed lease claimed again by another runner.
- `packages/backend/server/src/__tests__/models/registry-job-claim.spec.ts`: each write from a lost claim, from the current one and with none, and writes that race a claim, on a real database.
- `packages/backend/server/src/__tests__/registry/job-claim.spec.ts`: the 409 and 400 of each route over HTTP, and the stored file dropped.
- `tools/agent-runner/src/__tests__/claim.spec.ts`: the cloud runner sends its claim with every write.

## Related specs

- `agents/agent-run-lifecycle`: which job a claim hands out, the job limit, how a run ends, and what suspending does.
- `agents/run-questions-and-approvals`: what the server does with a question or permission, and how messages are sent.
- `agents/run-move-and-checkpoint`: when a move is asked, what the continuation is, and how long a checkpoint is kept.
- `agents/run-review`: reading a run's artifacts and its recorded changes.
- `agents/agent-definitions`: what is in a claimed job's `profile`.
- `agents/agent-spend-and-routing`: a report read as a session-limit message, and the cost a report carries.
- `agents/skill-library`: `jobs/:jobId/skill-uses`, another call a runner makes.
- `automations/automations`: automation jobs and what their payload is.
- `automations/workspace-secrets`: the secrets a claimed automation job carries.
- `platform/access-tokens`: the tokens a runner signs in with.
- `runners/device-registry`: devices and `maxJobs`.
- `runners/cloud-agent-runner`: the cloud runner's side of these calls.
- `mcp/mcp-agent-control`: the catch-up that reports a run's side effects.
- `workflow: runner/agent-job-runner`: `wf agent serve`: claiming, reporting, cancelling.
- `workflow: runner/agent-run-interaction`: asking, steering, titles and artifacts from inside a run. It has no tool for the decision log.
- `workflow: runner/agent-run-checkpoints`: making and uploading a checkpoint, and handing a moved run over.
- `workflow: runner/agent-run-records`: the `changes` a device's runner reports.
- `workflow: runner/device-automations`: running a claimed automation job on a device.

## Requirements with no test

- The runner endpoints are served on two paths and need the registry on: all of it (no test calls the routes).
- A missing job or question answers 404, a bad request 400: the status codes and which 404 carries which message (the tests call the service and check the 400s' messages only).
- A request body has a longest size: all of it.
- A runner's own calls need only workspace read: all of it.
- A claim asks for the device's next job: the defaults for `runnerId` and the lease, and the filter on `kinds`.
- Asking for work marks the device's runner as listening: the 30-second spacing, the cut of `version`, and the 404.
- A claimed agent job carries its own token when asked: a token that cannot be made.
- A run's token ends with the run: revoking it on a move.
- A claimed automation job carries its secrets: all of it.
- A report sends progress or the result: the 404.
- Each report renews the lease: the 300-second default and `leaseSeconds`.
- Cost, tokens and changes in a report are cleaned: the cut of `tmuxSession`, and negative or non-numeric cost and tokens.
- The agent names its run: all of it.
- A runner asks and then polls for the answer: the poll's `jobStatus` and its 404.
- A runner gives its slot up while a question waits: the answer's shape and the 404 (the tests are on the model).
- A running job adds rows to its decision log: the transcript line.
- A running job sends files back: the refusal of a body that is not raw bytes, and of a file over 100 MB as a request (the test is on the service).
- A runner uploads its newest checkpoint and a later job fetches it: the route's body check, the 100 MB limit, the content type and the `x-checkpoint-seq` header.

## Open questions

- The route raises its 404s for a disabled registry and for an unknown job on report and title with texts of its own ("Registry API is not enabled on this server", "No job '<id>' in this workspace"). The server's error mapping replaces both with "Resource not found.", so no caller sees them. Whether the texts or the plain 404 are meant is undecided.
- An artifact or checkpoint over 100 MB never reaches the check that would answer "capped at 100 MB" or "at most 100 MB is kept": the raw body parser has the same limit and answers 413 first.
- A report with status `running` is taken for a job in any status but `cancelled` and `moved`: it makes a `queued` or `held` job `running` without a claim, and reopens one that ended `done` or `error`.
- `leaseSeconds` is turned into a number with no check, on the claim and on a report. A negative value gives a lease that has already run out.
- The poll of a question returns any row kept with the job's questions, so a message sent to the run or a decision-log row reads back as a question.
- The comment on the job's wire shape says a single-job read carries `artifacts`. The read loads them and leaves them out; a run's files are read at `jobs/:jobId/artifacts`.
- The title can be set on a job in any status, an ended one included.
- A `moved` report on a job with no move asked is taken as a progress report, and renews the lease.
- The header `x-checkpoint-seq` is left out when the stored checkpoint has no number.
- Mismatch with `workflow: runner/agent-job-runner`: a report over 2 MB is answered 413, and wf keeps the same unsent transcript for its next report, so every later report, the last one included, is refused too, the lease runs out and the run is claimed again. Should the runner split a long transcript, or the server take it?
- Mismatch with `workflow: runner/agent-job-runner`: wf does not read `gates`, a tool's `paid` or `headroom` in a claimed job's `profile`. On a wf device a gated tool (`mcp__automation__render`) runs with no "Approve" given, and a paid tool always refuses to run.
- Mismatch with `workflow: runner/agent-job-runner`: a library skill or a skill note is given in `profile.skills` as a server path (`/api/registry/...`), which needs the runner's token. wf opens the value as a full URL with no token, so on a wf device such a skill is left out and nothing says so. It does not fetch a skill's `files` either.
- Mismatch with `workflow: runner/agent-job-runner`: wf sends no `version` with a claim, so the runner status of a wf device always has `version: null`.
- Mismatch with `workflow: runner/agent-run-interaction`: an upload's 404 means the job is not in the workspace. wf reads it as "This NotesGraph server does not take artifacts yet".
