# run-move-and-checkpoint Specification

## Purpose
How a run goes on when its machine cannot carry it: the runner on a device sends the server checkpoints of the run (its work, its conversation), and the run's starter can move the run to another device, by default the cloud runner, which restores the newest checkpoint and carries on. This spec covers what the server keeps of a checkpoint and for how long, the move and its hand-over, the job that continues a moved run, and how the cloud runner restores it. How a device's runner takes a checkpoint is specified in wf (`workflow: runner/agent-run-checkpoints`).

## Requirements

### Requirement: A running job's runner uploads its checkpoint as raw bytes

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/checkpoint` SHALL take a checkpoint, a gzipped tar, as the request body (`application/octet-stream`) from a user with `Workspace.Read`, and SHALL answer `{checkpoint: {seq, at, size}}` with its number, the time in epoch seconds and its size in bytes. A body that is not raw bytes SHALL be refused with "Send the checkpoint as the request body with Content-Type: application/octet-stream".

#### Scenario: a checkpoint is uploaded

- **WHEN** the runner of a running job uploads 14 bytes with `seq=8`
- **THEN** the answer carries `seq` 8 and the job reads `checkpointSeq` 8

#### Scenario: a JSON body

- **WHEN** a client posts a JSON array or string to the checkpoint route
- **THEN** it is refused before anything is stored

### Requirement: Checkpoints are refused for a job that is not running, and when empty or too big

The server SHALL refuse a checkpoint for a job that is not running ("Job '<id>' is <status>, not running"), an empty one ("The checkpoint is empty") and one over 100 MB ("The checkpoint is <n> MB; at most 100 MB is kept."), and SHALL answer 404 for an unknown job. When the job stops running while the upload is being stored, the stored file SHALL be deleted and the upload refused with "Job '<id>' stopped running; its checkpoint wasn't kept."

#### Scenario: a job that already moved

- **WHEN** a runner uploads a checkpoint for a job whose status is `moved`
- **THEN** it is refused with a message that the job is not running

#### Scenario: an empty body

- **WHEN** a runner uploads zero bytes for a running job
- **THEN** it is refused with "The checkpoint is empty"

### Requirement: Only a job's newest checkpoint is kept

The server SHALL store an accepted checkpoint in the workspace's blob storage and record it on the job as `checkpointSeq` and `checkpointAt`. It SHALL then delete the file of the checkpoint it replaces, so a job holds at most one. The number SHALL be the `seq` query value when it is a positive integer, else the job's last number plus one, starting at 1.

#### Scenario: a checkpoint replaces the one before it

- **WHEN** a running job that holds checkpoint 7 receives checkpoint 8
- **THEN** the job reads `checkpointSeq` 8, the file of checkpoint 7 is deleted, and one checkpoint file remains

### Requirement: A job's newest checkpoint can be downloaded

`GET /api/registry/workspaces/:workspaceId/jobs/:jobId/checkpoint` SHALL send the job's newest checkpoint to a user with `Workspace.Read`, with `content-type: application/gzip` and its number in the `x-checkpoint-seq` header. It SHALL answer 404 with "Job '<id>' has no checkpoint" when the job holds none, and 404 when the file is gone from storage or the job is unknown.

#### Scenario: read back for the continuation

- **WHEN** checkpoint 8 was uploaded for a job and its checkpoint is downloaded
- **THEN** the same bytes come back with `x-checkpoint-seq: 8`

#### Scenario: no checkpoint

- **WHEN** the checkpoint of a job that never sent one is requested
- **THEN** the answer is 404 with "no checkpoint"

### Requirement: Only a run's starter moves it, with the access queuing a run needs

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/move` with `{deviceKey}` SHALL move the run to that device, or to the cloud runner (`cloud`) when none is named, and answer `{job}` with the job that now carries the run. The caller needs `Workspace.Settings.Update`. A user other than the starter of a run that has one SHALL be refused with "Only the person who started this run can move it."

#### Scenario: someone else moves the run

- **WHEN** a user who did not start the run posts to its move route
- **THEN** the move is refused and the job is unchanged

### Requirement: A move is refused for a run that cannot go on elsewhere

The server SHALL refuse a move of a job that is not an agent run or whose agent id holds `:` with "Only an agent run someone started can be moved; this one is the server's own.", and of a run whose reported cost has reached its cost cap with "It has spent its $<cap> cap, so it can't go on anywhere." (the cap with two decimals). A move of an unknown job SHALL answer 404 "No job '<id>' in this workspace".

#### Scenario: a monitor's job

- **WHEN** the starter moves a job whose agent id is `monitor:m1`
- **THEN** it is refused as the server's own

#### Scenario: the cap is spent

- **WHEN** the starter moves a failed run that has spent $5 of a $5 cap
- **THEN** it is refused with a message that names the cap

### Requirement: A move is refused to a device that cannot take the run

The server SHALL refuse a move to the device the job is on ("It already runs on <device>."), to an unknown device ("No device '<key>' in this workspace"), to one that is not an agent target ("Device '<key>' is not an agent target. Re-register it with agent execution allowed."), and to an admin-only device by a user who is not a server admin ("Only a server admin can run agents on '<name>'.").

#### Scenario: a device not open to agents

- **WHEN** the starter moves a run to a device that is not an agent target
- **THEN** it is refused with "is not an agent target"

#### Scenario: the device it is on

- **WHEN** the starter moves a run on `laptop` to `laptop`
- **THEN** it is refused with "already runs on laptop"

### Requirement: The cloud runner takes only runs it has a profile for

The server SHALL refuse a move to `cloud` of a job whose model has no cloud run profile with "A <model> run can't go to the cloud runner, which runs Claude Code, Workflow and Research agents.", where `<model>` is the job's model, or "plain" when it has none.

#### Scenario: a shell command job to the cloud

- **WHEN** the starter moves a failed job whose model is `command` to the cloud runner
- **THEN** it is refused with "can't go to the cloud runner"

### Requirement: Move checks are made in one order

The server SHALL check a move in this order and refuse with the first that fails: the job exists, the caller is its starter, the job is a person's agent run, the target is another device, the target exists, is an agent target and is open to the caller, the cloud runner can run the job's model, the cap is not spent, and last the job's status.

#### Scenario: someone else moves a finished run

- **WHEN** a user who did not start a `done` run posts to its move route
- **THEN** the refusal is "Only the person who started this run can move it.", not the one for a finished run

### Requirement: A run that has ended well, was stopped or already moved is not moved

The server SHALL refuse a move of a job whose status is `done` ("It has finished. To go on from it, ask for more in its Ask tab."), `moved` ("It has already moved; it goes on as job <id>.") or `cancelled` ("It was stopped; run it again instead.").

#### Scenario: a finished run

- **WHEN** the starter moves a run that is `done`
- **THEN** the move is refused with "It has finished"

### Requirement: A run no runner has taken is pointed at the other device

Moving a job that is `queued` or `held` SHALL change its device and keep the same job: no new job is made. Its `runAfter` SHALL become the time the target device's queue is held until, if any, and its transcript SHALL gain "↪ Moved to <device> before any runner on <old device> took it.". When a runner takes the job at the same moment the move SHALL be refused with "A runner took it just now; move it again."

#### Scenario: a queued run

- **WHEN** the starter moves a queued job on `laptop` with no device named
- **THEN** the same job id is answered with `deviceKey` `cloud`, it is still `queued`, and its transcript says it moved before any runner took it

### Requirement: A running run whose runner still reports is handed over

Moving a running job whose lease has not lapsed SHALL NOT move it yet. The server SHALL set the job's `moveTo` to the target device, add "↪ Moving to <device>: asked <old device>'s runner to stop and send a last checkpoint." to its transcript, and answer the same job. The runner reads `moveTo` in the answer to its next report. Asking again for the same device SHALL answer the job as it is. A job that ends while the move is asked SHALL refuse it with "Job '<id>' ended just now."

#### Scenario: a laptop that is still reporting

- **WHEN** the starter moves a running job whose runner reported a moment ago
- **THEN** the answer is the same job with `moveTo` `cloud`, still `running`, with no `movedTo`

### Requirement: A report of moved completes the hand-over

When the runner of a job with `moveTo` set reports `status: "moved"`, the server SHALL first record what the report carries (cost, tokens, transcript), then end the job as `moved`, set `movedTo` to a new job queued on the target device, and answer the moved job. It SHALL NOT announce the job as finished: no `registry.job.finished` event and no push are sent, and its tasks are not handed back.

#### Scenario: the runner hands over

- **WHEN** a job with `moveTo: "cloud"` reports `status: "moved"`, `costUsd: 2` and a last transcript line
- **THEN** the job is `moved`, a queued job on `cloud` has `movedFrom` set to it, and no finished event is emitted

### Requirement: A run that lost its runner, or failed, moves at once

Moving a running job whose lease has lapsed (it has no lease, or the lease ended more than 30 seconds ago) or a job whose status is `error` SHALL end it as `moved` and queue its continuation in the same call, from the checkpoint the server already holds, and answer the continuation.

#### Scenario: a laptop that went to sleep

- **WHEN** the starter moves a running job whose lease ended 120 seconds ago
- **THEN** the answer is a new job on `cloud` with `movedFrom` set, and the first job is `moved` with `movedTo` naming it

#### Scenario: a failed run

- **WHEN** the starter moves a job whose status is `error`
- **THEN** the job becomes `moved` and its continuation is queued

### Requirement: A hand-over the runner does not finish is finished by the server

A job with `moveTo` set SHALL be moved without its runner once its lease lapses or 90 seconds have passed since the move was asked. The server SHALL do this when the runner next reports, when the job is read, and when the target device's runner asks for work (up to 20 such jobs each time, oldest first). When that move fails, the job SHALL be left as it was.

#### Scenario: a runner that never answers the move

- **WHEN** a job was asked to move more than 90 seconds ago and its runner reports `status: "running"`
- **THEN** the report's answer is the job as `moved`, and a later report of `done` from that runner is answered `moved` too

#### Scenario: the cloud runner asks for work

- **WHEN** a job was asked to move to `cloud` 10 seconds ago, its lease ended 60 seconds ago, and the cloud runner claims
- **THEN** the job is `moved` and its continuation is queued on `cloud`

#### Scenario: someone looks at the run

- **WHEN** a job whose move went stale is read
- **THEN** it is read as `moved` with `movedTo` set

### Requirement: The continuation carries the run

The job a moved run goes on as SHALL be a new queued agent job on the target device with `movedFrom` naming the first job and the same agent id and name, instructions, context, model, tools, step limit, target note and block, title, tasks, skills, starter, access level and starting automation. The tasks the first job's claim had moved to in progress SHALL go with it and stay in progress.

#### Scenario: what goes with the run

- **WHEN** a job on note `doc-1` with task `task-1` in progress is handed over
- **THEN** its continuation has the same `docId`, `taskIds` `["task-1"]` and the same started tasks

### Requirement: The continuation keeps the run's output check and Allow all

Of the first job's payload the continuation SHALL keep only `output`. "Allow all" SHALL be set on the continuation when the first job had it. The continuation's `runAfter` SHALL be the time the target device's queue is held until, if any.

#### Scenario: the payload

- **WHEN** a failed job whose payload holds `output` and `forkOf` is moved, and another whose payload holds only `forkOf`
- **THEN** the first continuation's payload is `{output}` and the second's is empty

#### Scenario: Allow all

- **WHEN** a failed job with "Allow all" set is moved
- **THEN** its continuation has `allowAllTools` true

### Requirement: A moved run keeps what is left of its cost cap

The continuation's `maxCostUsd` SHALL be the first job's cap less what it had spent, rounded to four decimals and never less than $0.01, or `null` when the first job had no cap.

#### Scenario: part of the cap is spent

- **WHEN** a job with a $5 cap that reported $2 spent is handed over
- **THEN** its continuation's cap is $3

#### Scenario: the edges

- **WHEN** the cap is `null` with $3 spent, $5 with $1.25 spent, $5 with nothing reported, or $5 with $9 spent
- **THEN** what is left is `null`, 3.75, 5 and 0.01

### Requirement: Both transcripts say where the run went and what it goes on from

The first job's transcript SHALL gain "↪ Moved to <device> (<why>). It goes on there as job <id>, from <from>." and the continuation's "↪ Goes on from job <id> on <device> (<why>), from <from>.". `<from>` SHALL be "checkpoint #<n> (<time>)", with the checkpoint's time as ISO 8601 text or "time unknown", or, with none, "no checkpoint, so it starts over and is told what this run did".

#### Scenario: a hand-over from checkpoint 7

- **WHEN** a job on `laptop` holding checkpoint 7 is handed over to `cloud`
- **THEN** its transcript says "Moved to cloud (moved by you)" and the continuation's says "Goes on from job <id> on laptop" and "checkpoint #7"

#### Scenario: a run that sent no checkpoint

- **WHEN** a failed job that never sent a checkpoint is moved
- **THEN** both transcripts say "no checkpoint"

### Requirement: The transcripts say why the run moved

The `<why>` in both lines SHALL be "moved by you" after the runner handed the job over, "lost contact with <device>" for a running job moved at once, "it failed on <device>" for a failed one, and, when the server finished the hand-over itself, "moved by you; lost contact with <device>" for a lapsed lease or "moved by you; <device>'s runner didn't send a last checkpoint" otherwise.

#### Scenario: a laptop that went to sleep

- **WHEN** a running job whose lease lapsed is moved from `laptop`
- **THEN** its transcript says "lost contact with laptop"

#### Scenario: a runner that took too long

- **WHEN** the server finishes a hand-over asked more than 90 seconds ago for a job whose runner still reports
- **THEN** the job's transcript says "didn't send a last checkpoint"

### Requirement: A moved job is final and has one continuation

The server SHALL end a job as `moved` and create its continuation as one step, so two moves at once, or a move and the job's end, leave at most one continuation; the one that loses SHALL be refused with "Job '<id>' changed just now (it ended, or moved); look at it again.". A `moved` job SHALL take nothing more from its runner: later reports are answered with the moved job and change nothing, and a session-limit stop does not put it back in a queue.

#### Scenario: the old runner comes back

- **WHEN** a laptop wakes and reports `done` for a job that moved while it slept
- **THEN** the answer is the job as `moved` and nothing is recorded

### Requirement: Checkpoints nothing will go on from are deleted when a run ends

When a job ends as `done` or `cancelled` the server SHALL delete its checkpoint, and, when the job continued a moved one, the checkpoint of the job it came from. A job that ends as `error` SHALL keep its checkpoint, so it can be moved. A failure to delete SHALL NOT fail the report or the cancel.

#### Scenario: the continuation finishes

- **WHEN** a job that continued a moved job reports `done`
- **THEN** the moved job's checkpoint file is deleted and the moved job holds no checkpoint

### Requirement: Checkpoints are deleted 14 days after their run ended

Every hour, when the registry API is enabled, the server SHALL delete the checkpoints of jobs that ended (as `done`, `error`, `cancelled` or `moved`) more than 14 days ago, up to 100 per pass, oldest first. A pass SHALL NOT start while the one before it is still going.

#### Scenario: a failed run from 15 days ago

- **WHEN** the hourly pass runs and a job that failed 15 days ago still holds a checkpoint
- **THEN** the checkpoint file is deleted and the job holds none

### Requirement: The cloud runner restores a moved run before the agent starts

For a job with `movedFrom`, the cloud runner SHALL, before the agent starts, write the first job's transcript, when it has one, to `moved-from/transcript.log` in the job's directory and download the first job's checkpoint. With no checkpoint (a 404) it SHALL write "↪ Job <id> sent no checkpoint, so this run starts over from the task." to the transcript and start the agent on the task, told that its work did not come along. A run resumed after a suspension SHALL NOT be restored again.

#### Scenario: no checkpoint

- **WHEN** the cloud runner starts a moved job whose first job sent no checkpoint
- **THEN** the agent's first message starts with the task and says the work "did not come along"

#### Scenario: the old transcript

- **WHEN** the first job's transcript reads "what the laptop did"
- **THEN** `moved-from/transcript.log` holds that text

### Requirement: Only a checkpoint's own files are unpacked

The cloud runner SHALL read from a checkpoint only regular files named `manifest.json`, `work.bundle`, `session.jsonl` or `handoff.md` (a leading `./` allowed) and write them under `moved-from/` in the job's directory. Directories, links, other names and names with a path SHALL be ignored.

#### Scenario: a tar with other entries

- **WHEN** a checkpoint holds `./manifest.json`, `session.jsonl`, `../evil`, `nested/work.bundle`, a link named `work.bundle` and `notes.txt`
- **THEN** only `manifest.json` and `session.jsonl` are read

### Requirement: A checkpoint that cannot be read fails the job

The cloud runner MUST fail the job for a checkpoint that unpacks to more than 400 MiB, one with no `manifest.json` ("The checkpoint has no manifest") and one whose manifest is not a JSON object ("The checkpoint's manifest is not an object"). For a checkpoint it reads it SHALL write "↪ Restoring checkpoint #<n> of job <id>" to the transcript, followed by the device and time the manifest gives.

#### Scenario: no manifest

- **WHEN** a checkpoint holds `session.jsonl` and no `manifest.json`
- **THEN** the job fails with "The checkpoint has no manifest"

### Requirement: The run's work is restored into the job's checkout

When the manifest names a snapshot commit and the checkpoint holds `work.bundle`, the cloud runner SHALL fetch the bundle into the job's checkout, put the checkout at the commit the run was on with the run's uncommitted changes uncommitted and unstaged again, and rename the branch to the run's branch (keeping its own when that name is taken). The agent SHALL work in the subfolder of the checkout the run worked in. The run's changes SHALL be counted from the commit the first device started from.

#### Scenario: the work comes back

- **WHEN** a checkpoint taken in subfolder `pkg` on branch `personal-1-feature`, with one modified and one untracked file, is restored
- **THEN** the checkout is at the run's commit on that branch, both files are uncommitted and nothing is staged, the agent's directory is `pkg`, and the transcript says "2 files uncommitted"

### Requirement: Work that cannot be restored is said, or the run is refused

When the manifest names a snapshot commit, the cloud runner SHALL fail the job when the checkpoint's repo is another repo than the runner's ("This run worked in <repo>, and the cloud runner only has <repo>, so it can't go on here.") or when the job has no git checkout to restore into. When the bundle is missing, cannot be fetched or cannot be checked out, it SHALL write "Work: not restored" with the reason, go on, and tell the agent the work did not come along.

#### Scenario: another repo

- **WHEN** a checkpoint of a run in one repo is restored by a runner set up for another
- **THEN** the job fails, naming both repos

#### Scenario: a base the remote never had

- **WHEN** the bundle needs a commit that only the first device has
- **THEN** the work is not restored, the agent is told it "most likely started from a commit that was never pushed", and the run goes on

### Requirement: The run's conversation is resumed when it can be found

When the checkpoint holds `session.jsonl` and the manifest a session id of letters, digits, `_` and `-`, the cloud runner SHALL place the file as `projects/<slug>/<id>.jsonl` under Claude Code's config directory (`CLAUDE_CONFIG_DIR`, else `~/.claude`), where `<slug>` is the working directory with every character but letters and digits replaced by `-`, and SHALL resume that session, saying "Conversation: resumed" in the transcript.

#### Scenario: the session folder

- **WHEN** the working directory is `/work/jobs/ab-12/repo` and the config directory `/h/.claude`
- **THEN** the session is placed under `/h/.claude/projects/-work-jobs-ab-12-repo`

### Requirement: A conversation that cannot be resumed starts from the task

The cloud runner SHALL start the agent from the task, and say why in the transcript, when the checkpoint has no `session.jsonl` or no usable session id ("Conversation: not in the checkpoint, so it starts from the task."), when the working directory's slug is longer than 200 characters ("Conversation: the working directory is too long to resume in."), or when Claude Code does not find the placed session ("Conversation: Claude Code doesn't find the restored session, so it starts from the task.").

#### Scenario: a very long working directory

- **WHEN** the working directory's slug is longer than 200 characters
- **THEN** no session is placed

#### Scenario: a session Claude Code does not find

- **WHEN** the placed session is not found
- **THEN** the run does not resume, and its first message is the task followed by a note that the work is restored and where the old transcript is

### Requirement: A restored run is told where it is and what was lost

A run that resumes its conversation SHALL first be told that it was moved from the first device to the cloud runner, whether the repo was restored, and that anything done after the checkpoint is lost. It SHALL also be told its working directory now and before, its branch, the files it changed outside the repo that stayed behind, what it wrote in `handoff.md`, and to ask again if it was waiting on an answer. A run that does not resume SHALL get the task first, then the same facts.

#### Scenario: a resumed run

- **WHEN** a run from `laptop` resumes with a changed working directory and a file changed outside the repo
- **THEN** its first message says "moved from laptop to the cloud runner", gives the new directory and names the outside file

### Requirement: The app offers Continue in the cloud on a device run

With the `enable_move_run_to_cloud` flag on, the run's log SHALL offer "Continue in the cloud" for a run that became a job on a device other than the cloud runner and is running (its job not yet moved) or failed. It SHALL NOT be offered for a run on the cloud runner, a run in the browser, or one that finished or was stopped.

#### Scenario: where it is offered

- **WHEN** a laptop run is running, waiting to start, or failed
- **THEN** the button is offered

#### Scenario: where it is not

- **WHEN** the run is on the cloud runner, its job is `moved`, it is done or cancelled, or it never became a job
- **THEN** the button is not offered

### Requirement: The app shows a move under way and follows the run to its new job

Pressing "Continue in the cloud" SHALL ask the server to move the run's job to `cloud`. While the job has `moveTo` set, the log SHALL show "Moving to the cloud: waiting for <device> to send its last checkpoint." in place of the button. An answer with the same job SHALL be notified as "Moving to the cloud". For another job the app SHALL attach the run's row to it and its device and notify "Continues in the cloud". A refused move SHALL show "Couldn't move the run" with the server's reason.

#### Scenario: a hand-over under way

- **WHEN** the server answers the same job with `moveTo` set
- **THEN** the app says the device is sending its last checkpoint and the run's row stays on that job

#### Scenario: a move at once

- **WHEN** the server answers a new job on `cloud`
- **THEN** the run's row now follows that job

### Requirement: The app's log follows a run across its moves

The app SHALL follow a job whose status is `moved` to the job named by `movedTo` when it watches a run, and SHALL show, before a continuation's transcript, the transcripts of the jobs it came from, oldest first, going back at most 5 moves. A run the app is watching when its job changes SHALL get the text "Moved to <device>; it goes on there from its last checkpoint."

#### Scenario: a log opened on the continuation

- **WHEN** the log of a job with `movedFrom` set is opened
- **THEN** it starts with the first job's transcript, followed by the continuation's
