# run-move-and-checkpoint: sources

## Code

- `packages/backend/server/src/plugins/registry/jobs.ts`: `uploadCheckpoint`, `readCheckpoint`, `move`, `moveNow`, `handOver`, `finishStaleMove`, `finishStaleMovesTo`, `dropCheckpoints`, `pruneCheckpoints`, `remainingCap`, the limits (`MAX_CHECKPOINT_BYTES`, `CHECKPOINT_KEEP_DAYS`, `MOVE_WAIT_MS`, `LEASE_LAPSE_GRACE_MS`), and the `moved` branch of `report`.
- `packages/backend/server/src/plugins/registry/controller.ts`: the `checkpoint` (upload, download) and `move` routes and their permission checks.
- `packages/backend/server/src/plugins/registry/checkpoint-cron.ts`: the hourly pass that deletes old checkpoints.
- `packages/backend/server/src/models/registry-job.ts`: `saveCheckpoint`, `clearCheckpoint`, `endedWithCheckpoint`, `retarget`, `askMove`, `staleMoves`, `moveJob` (the one transaction), `heldUntil`.
- `packages/backend/server/schema.prisma`: the job's `checkpointKey`, `checkpointSeq`, `checkpointAt`, `moveTo`, `moveAskedAt`, `movedTo` and `movedFrom` columns.
- `tools/agent-runner/src/moved.ts`: `restoreMoved`, `readCheckpoint`, `parseManifest`, `sessionDir`, the two first messages (`resumedPrompt`, `freshPrompt`).
- `tools/agent-runner/src/run-job.ts`: calls the restore for a job with `movedFrom` that is not resuming a suspension, and takes the first device's base commit.
- `tools/agent-runner/src/api.ts`: `downloadCheckpoint`, which reads a 404 as no checkpoint.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-move.tsx`: the "Continue in the cloud" button and when it is offered.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: the app's `move` call, `movedFromLog` (earlier transcripts, 5 moves), and the watch that follows `movedTo`.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-log.tsx`: where the button is shown, and the earlier transcripts put before a continuation's.
- `packages/frontend/core/src/modules/agents/services/executor.ts`: follows a moved job to its continuation while a run is watched (5 moves), and the "Moved to <device>" text.
- `packages/frontend/core/src/modules/agents/services/run-continue.ts`: follows a moved job when a message is sent to a run (5 moves).
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: `enable_move_run_to_cloud`.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/job-moves.spec.ts`: a queued run pointed at the cloud, the hand-over, a lapsed lease, a failed run, the payload and Allow all, stale moves finished on report, claim and read, the refusals, checkpoint upload and download, dropping and pruning, the remaining cap.
- `tools/agent-runner/src/__tests__/moved.spec.ts`: which tar entries are read, the session folder, a full restore in real checkouts, no checkpoint, another repo, a bundle whose base is missing, a session that is not found.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-move.spec.ts`: when "Continue in the cloud" is offered.
- `packages/frontend/core/src/modules/agents/services/run-continue.spec.ts`: a message to a run that moved follows it to its continuation.

## Related specs

- `agents/agent-run-lifecycle`: queuing, claiming, leases, reports and a job's statuses; `moved` is one of them.
- `agents/agent-spend-and-routing`: the cost cap a moved run keeps the rest of, and the session-limit hold a moved run joins on the target device.
- `agents/task-claims`: the tasks a continuation holds on to.
- `agents/run-questions-and-approvals`: "Allow all", which goes with the run.
- `agents/run-review`: the Ask tab a finished run is sent to instead of being moved.
- `runners/runner-protocol`: the report whose answer carries `moveTo`, the status `moved` a runner reports, and a `moved` report nobody asked for, which is taken as a progress report.
- `runners/cloud-agent-runner`: the cloud runner's job directory, checkout and setup, into which a run is restored; the cloud runner stopping a run whose report is answered `moved`.
- `runners/device-registry`: devices, agent targets and admin-only devices.
- `inherited/blob-storage-and-quota`: where checkpoint files are stored.
- `platform/feature-flags`: how `enable_move_run_to_cloud` is switched.
- `workflow: runner/agent-run-checkpoints`: how `wf agent serve` takes a checkpoint, what is in its tar and manifest, and how it answers `moveTo`.
- `gale: terminals/agent-runs`: the editor's rows and board, which show a moved run.

## Requirements with no test

- A running job's runner uploads its checkpoint as raw bytes: the route's body check.
- Checkpoints are refused for a job that is not running, and when empty or too big: the 100 MB limit, and a job that stops while the upload is stored.
- A job's newest checkpoint can be downloaded: the headers, and a file gone from storage.
- A move is refused to a device that cannot take the run: an unknown device and an admin-only device.
- Move checks are made in one order.
- A run no runner has taken is pointed at the other device: the race with a runner taking it.
- A running run whose runner still reports is handed over: a job that ends while the move is asked.
- The continuation keeps the run's output check and Allow all: the `runAfter` taken from the target device.
- The transcripts say why the run moved: the lines for a hand-over the server finished.
- A moved job is final and has one continuation: two moves at once.
- Checkpoints nothing will go on from are deleted when a run ends: a cancelled run's, and a failed run keeping its own.
- Checkpoints are deleted 14 days after their run ended: the hourly schedule and the 100 per pass.
- A checkpoint that cannot be read fails the job.
- Work that cannot be restored is said, or the run is refused: a job with no checkout, and a checkpoint with no bundle.
- A conversation that cannot be resumed starts from the task: the slug limit as part of a restore, and a checkpoint with no session.
- The app shows a move under way and follows the run to its new job.
- The app's log follows a run across its moves: the earlier transcripts in the log.

## Open questions

- The cloud runner uploads no checkpoints and does not answer `moveTo`. A run moved away from the cloud runner waits the 90 seconds and then goes on with no checkpoint. The app offers the move only away from other devices, but the route accepts any target.
- Mismatch with `workflow: runner/agent-run-checkpoints`: a move to a wf device is accepted and its transcript says the run goes on "from checkpoint #<n>", but wf ignores `movedFrom` and never downloads a checkpoint. The run starts over from the task and is not told what the first one did. Should a move to a device whose runner cannot restore be refused?
- Mismatch with `gale: terminals/agent-runs`: the editor lists a `moved` run as going on, shows its board as `ended`, and does not follow `movedTo` to the run that goes on with it.
- The code comments name `docs/MOBILE_AGENTS.md` in the workflow repo as the design; it was not read for this spec.
- A run with no recorded starter can be moved by anyone who may change workspace settings; in practice such runs are the server's own and are refused for that reason.
- Pointing a queued job at another device also restarts the time the job is counted as waiting from. Is a moved job meant to get the full waiting time again?
- The move is not checked against the workspace's monthly agent budget, and the continuation is not counted against the limit on waiting runs.
- The transcript line for a move with no checkpoint says the run "is told what this run did"; what it is given is the path of the first job's transcript file, and only when that transcript was not empty.
