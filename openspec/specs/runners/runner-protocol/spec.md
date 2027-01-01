# runner-protocol Specification

## Purpose
The HTTP contract between the server and a runner: a program on a device (`wf agent serve`, or the cloud runner) that asks for the device's next job, works it, and tells the server how it goes. A runner claims a job, reports on it to keep its lease, and uses the job's own endpoints to name it, ask its starter something, take messages, log decisions, send files and checkpoints back, and give its slot up while it waits. What the server does with a run's state is in `agents/agent-run-lifecycle`; the runners' side is in `workflow: runner/agent-job-runner` and `runners/cloud-agent-runner`.

## Requirements

### Requirement: The runner endpoints are served on two paths and need the registry on

Every endpoint here SHALL be served under `/api/registry/workspaces/:workspaceId` and, for older runners, under `/api/inventory/workspaces/:workspaceId`. Each SHALL need a signed-in user or a personal access token, and SHALL answer 404 while `registry.enabled` is off (the default; env `NOTESGRAPH_REGISTRY_ENABLED`). That 404 SHALL carry the server's general message "Resource not found.", not a message of the registry's own.

#### Scenario: the registry is off

- **WHEN** a runner claims a job on a server whose registry is not enabled
- **THEN** the answer is 404 with "Resource not found."

### Requirement: A missing job or question answers 404, a bad request 400

An endpoint here SHALL answer 404 for a job that is not in the workspace and 400 with a message that says what is wrong for a request it refuses, except the 409 of a claim since lost. The 404 of report, title and the runner's status SHALL carry only "Resource not found."; the 404 of the other endpoints SHALL say "No job '<id>' in this workspace", and for a question that is not that job's, "No question '<id>' on job '<jobId>'".

#### Scenario: a report on a job that is not there

- **WHEN** a runner reports on a job id that is not in the workspace
- **THEN** the answer is 404 with "Resource not found."

#### Scenario: messages taken for a job that is not there

- **WHEN** a runner takes the messages of job `ghost`, which is not in the workspace
- **THEN** the answer is 404 with "No job 'ghost' in this workspace"

### Requirement: A request body has a longest size

The server SHALL refuse with 413, before the endpoint sees it, a JSON body over 2 MB, which bounds the transcript text and the changes one report can carry, and a raw `application/octet-stream` body over 100 MB, which bounds an artifact and a checkpoint.

#### Scenario: a report that is too big

- **WHEN** a runner sends a report whose JSON body is over 2 MB
- **THEN** the answer is 413 and nothing is taken from the report

### Requirement: A runner's own calls need only workspace read

Claiming, reporting, naming the run, asking, polling a question, taking messages, suspending, logging a decision and sending or fetching artifacts and checkpoints SHALL need `Workspace.Read` on the workspace, not settings access, so a runner's token cannot change the fleet. A claim that asks for kind `automation` SHALL need `Workspace.Settings.Update`, because it hands over workspace secrets.

#### Scenario: a claim for automations

- **WHEN** a user with only `Workspace.Read` claims with `kinds: ["automation"]`
- **THEN** the claim is refused

### Requirement: A claim asks for the device's next job

`POST .../devices/:key/jobs/claim` with `{runnerId, leaseSeconds, kinds, version}` SHALL answer `{job, maxJobs}`: the job handed to this runner, or `job: null` when there is none for it, and the number of jobs the device is set to run at once (`null` leaves it to the runner). `runnerId` SHALL default to `runner` and the lease to 300 seconds. `kinds` SHALL keep only `agent` and `automation`; with none of them, the claim is for `agent`, so an older runner is never handed code it cannot run.

#### Scenario: nothing to do

- **WHEN** a runner claims on a device with no job waiting
- **THEN** the answer's `job` is `null`

#### Scenario: both slots are held

- **WHEN** the device is set to 2 jobs at once and holds two agent runs
- **THEN** the answer is `{job: null, maxJobs: 2}`

#### Scenario: the device has no limit set

- **WHEN** the device's job limit is unset
- **THEN** the answer carries `maxJobs: null` with the job

### Requirement: Asking for work marks the device's runner as listening

Every claim, whether or not it hands out a job, SHALL record on the device that a runner asked for work now (written at most every 30 seconds, at once for a new version) and the `version` it sent (a string, cut to 100 characters). A failure to record it SHALL NOT fail the claim. `GET .../devices/:key/runner` SHALL need `Workspace.Read` and answer `{runner: {deviceKey, seenAt, version, maxJobs, running, queued}}`, with `seenAt` in epoch seconds, and 404 for an unknown device.

#### Scenario: a claim that finds nothing

- **WHEN** runner `mac-1` claims on `laptop` and no job is waiting
- **THEN** the answer is no job, and `laptop` is marked as having a runner

#### Scenario: the runner's status

- **WHEN** the runner of `cloud` last asked for work at 2026-11-26T22:39:22Z with version `3dfc3284`, the device is set to 2 jobs, and it has 2 running and 1 queued
- **THEN** the status is `{deviceKey: "cloud", seenAt: <that time in epoch seconds>, version: "3dfc3284", maxJobs: 2, running: 2, queued: 1}`

### Requirement: A claimed agent job carries how to run it

A claimed agent job SHALL be the job as the server holds it (times in epoch seconds) plus `profile`, how to run it, or `null` when the job's model is not a known agent, and `suspendAfterMs`: `registry.suspendWaitingMinutes` (default 10, env `NOTESGRAPH_AGENT_SUSPEND_WAITING_MINUTES`) in milliseconds, or `null` when it is 0. `profile` and `suspendAfterMs` SHALL be in claims only. `continues` and `movedFrom` name the job to resume or restore from.

#### Scenario: how long a question may wait

- **WHEN** `suspendWaitingMinutes` is 10, or 0, or not configured
- **THEN** the claimed job's `suspendAfterMs` is 600000, or `null`, or `null`

#### Scenario: a model that is not an agent

- **WHEN** a job whose model is `command`, or none, is claimed
- **THEN** its `profile` is `null`

### Requirement: A claimed agent job says where it runs and what its skills need

The `profile` SHALL carry `surroundings`: the device's `key` and `name`, the `commands` and `secrets` its library items declare, each with the items that do, and for each secret `saved`, whether the workspace has one of that name. It SHALL hold no secret's value. What cannot be read SHALL be left out (`saved` is then `null`) and the job claimed all the same.

#### Scenario: two skills read the same secret

- **WHEN** a job has the analyzed library skills `pdf` and `forms`, both declaring `SHARED_KEY`, and the workspace has a secret of that name
- **THEN** `surroundings.secrets` has `{name: "SHARED_KEY", skills: ["pdf", "forms"], saved: true}`

#### Scenario: the device and the secret names cannot be read

- **WHEN** both look-ups fail
- **THEN** the job is claimed, with the device's key alone and `saved: null`

### Requirement: A claimed agent job carries its own token when asked

A claim with `runToken` exactly `true` SHALL hand out an agent job with `runToken`, an access token for that run alone, which the runner gives the agent in place of its own. The token's owner SHALL be the user the runner signed in as, not the one who started the run. A claim that does not ask, or for which no token can be made, SHALL hand the job out without one. What the token may do is in `platform/access-tokens`.

#### Scenario: a runner that asks

- **WHEN** a runner signed in as one user claims, with `runToken: true`, an agent job another user started
- **THEN** the job carries a `runToken` owned by the runner's user

#### Scenario: a runner that does not ask

- **WHEN** a runner claims an agent job without `runToken`
- **THEN** the job has no `runToken` and no token is made

### Requirement: A run's token ends with the run

A `runToken` SHALL be in claims only and expire after 7 days. It SHALL be revoked when the run ends, is cancelled or moves to another device, and when the same job is claimed again with `runToken`.

#### Scenario: the run ends

- **WHEN** the run is reported `done`, or is cancelled
- **THEN** its token stops signing requests in

### Requirement: A claimed automation job carries its secrets

A claimed job of kind `automation` SHALL carry `secrets`: the workspace secrets its payload names, read at the claim, with names that have no secret left out, plus `NOTESGRAPH_WORKSPACE` and `NOTESGRAPH_TOKEN`, an access token for the automation's creator that expires 120 seconds after the run's timeout, which counts as at least 60 seconds. `secrets` SHALL be in claims only and never in a job read or listing.

#### Scenario: a secret was removed since the run was queued

- **WHEN** an automation job names secrets `A` and `B`, and only `A` still exists at the claim
- **THEN** `secrets` has `A` and no `B`

### Requirement: A report sends progress or the result

`POST .../jobs/:jobId/report` SHALL take any of `status`, `result`, `error`, `steps`, `costUsd`, `tokens`, `logAppend`, `tmuxSession`, `leaseSeconds`, `changes` and `claim` (the `claimSeq` the claim's job carried), and answer `{job}` as the server now holds it, or 404 for an unknown job. A `status` other than `running`, `done`, `error`, `cancelled` or `moved` SHALL be refused with "status must be one of running, done, error, cancelled, moved". Fields left out SHALL keep their values.

#### Scenario: an unknown status

- **WHEN** a runner reports `status: "exploded"`
- **THEN** it is refused with a message starting "status must be one of"

#### Scenario: transcript text and the tmux session

- **WHEN** a runner reports `status: "running"`, `logAppend: "→ read_file\n"` and `tmuxSession: "wf-job-1234abcd"`
- **THEN** the text is appended to the transcript and the answer's job has `tmuxSession: "wf-job-1234abcd"`

### Requirement: Every write to a job is refused from a claim since lost

A report or other write whose `claim` is not the job's current one SHALL be answered 409 and change nothing, whatever the job's status, and also when the job is claimed again while the call is under way; a file already stored for that call is deleted. A call without `claim`, from an older runner, SHALL be taken as before. What a refused report means for the run is in `agents/agent-run-lifecycle`.

#### Scenario: a checkpoint from the runner that lost the job

- **WHEN** runner `a` claims a job, its lease lapses, runner `b` claims the job and uploads a checkpoint, and `a` uploads one with its own claim
- **THEN** `a` is answered 409, and the job's newest checkpoint is still `b`'s

#### Scenario: messages asked for by the runner that lost the job

- **WHEN** a message waits for a job that `b` now holds, and `a` takes the messages with its own claim
- **THEN** `a` is answered 409, and `b`'s next take has the message

#### Scenario: a runner that sends no claim

- **WHEN** a runner names a running job's run and sends no `claim`
- **THEN** the title is taken

### Requirement: A runner sends its claim with each write

Reporting, naming the run, asking, taking messages, suspending, logging a decision and recording a skill use SHALL take `claim` in the JSON body; sending an artifact or a checkpoint SHALL take it as a query parameter. One that is not a whole number SHALL be refused with 400 "claim must be an integer". Polling a question and fetching a checkpoint take no `claim`.

#### Scenario: a claim that is not a number

- **WHEN** a runner sends an artifact with `?claim=x`
- **THEN** the answer is 400 with "claim must be an integer"

### Requirement: Each report renews the lease

A report that does not end the run SHALL set the job's lease to now plus `leaseSeconds`, or 300 seconds when it sends none. A runner that sends no report before the lease runs out SHALL be treated as gone: the job can be claimed again by any runner of the device. A report on a suspended job SHALL NOT give it a lease.

#### Scenario: a runner stops reporting

- **WHEN** a job's lease has run out and another runner of the device claims
- **THEN** that runner is handed the job

#### Scenario: a report on a suspended job

- **WHEN** a runner reports `status: "running"` on a job it suspended
- **THEN** the job still has no lease

### Requirement: The answer to a report tells the runner to stop

The job in the answer to a report SHALL have status `cancelled` when its starter stopped it and `moved` when it now goes on as another job; nothing the report sent is taken in either case. While a move is asked, the answer SHALL carry `moveTo`, the device to hand the job to, and the runner answers by reporting `status: "moved"` once its last checkpoint is uploaded. A `moved` report with no move asked SHALL be taken as a progress report.

#### Scenario: a report after a cancel

- **WHEN** a runner reports `done` on a job that was cancelled
- **THEN** the answer's job has status `cancelled`

#### Scenario: the runner hands the job over

- **WHEN** a move to `cloud` was asked and the runner reports `status: "moved"` with `costUsd: 2` and `logAppend: "last words\n"`
- **THEN** the answer's job has status `moved` and `movedTo` names the job it goes on as

#### Scenario: a runner that never answers the move

- **WHEN** a move was asked more than 90 seconds ago and the runner reports `status: "running"`
- **THEN** the answer's job has status `moved`, and a later `done` report gets `moved` again

### Requirement: Cost, tokens and changes in a report are cleaned

The server SHALL keep `costUsd` as a number not below 0 and `tokens` as a whole number not below 0, and ignore either when it is not a number. It SHALL keep `tmuxSession` to 200 characters. It SHALL keep `changes` only with the report that ends the run, only when it is an object, and within 200,000 bytes of JSON: over that, `git.patch` is emptied and `git.truncated` set; if still over, `files` is emptied and `filesDropped` set; if still over, `changes` is dropped.

#### Scenario: cost and tokens

- **WHEN** a runner reports `done` with `costUsd: 0.4213` and `tokens: 1200.4`
- **THEN** the job keeps a cost of 0.4213 and 1200 tokens

#### Scenario: a patch over the limit

- **WHEN** the final report's `changes` has notes, files and a `git.patch` of 200,000 characters
- **THEN** the kept `changes` has an empty `git.patch`, `git.truncated: true`, and the notes and files as sent

#### Scenario: changes that are not an object

- **WHEN** `changes` is a string, an array or `null`
- **THEN** nothing is kept

### Requirement: The agent names its run

`POST .../jobs/:jobId/title` with `{title}` SHALL set the run's title to the text on one line, cut to 200 characters, and answer `{job}`. It SHALL refuse a title with nothing left ("title is required"), answer 404 for an unknown job, and SHALL NOT renew or shorten the job's lease.

#### Scenario: a title with line breaks

- **WHEN** the title is sent as two lines
- **THEN** it is kept as one line, with the break as a single space

### Requirement: A runner asks and then polls for the answer

`POST .../jobs/:jobId/questions` SHALL answer `{question}` with `id`, `kind`, `text`, `detail`, `options`, `attachments`, `answer`, `allowed`, `createdAt` and `answeredAt` (epoch seconds; `answeredAt` null while it waits). `GET .../jobs/:jobId/questions/:questionId` SHALL answer `{question, jobStatus}`, so that a runner waiting on an answer also sees its job was cancelled, and 404 "No question '<id>' on job '<jobId>'" for a question that is not that job's.

#### Scenario: a permission the server allows on the spot

- **WHEN** a run with "Allow all" posts the permission `Allow Edit?`
- **THEN** the question in the answer is already allowed, so the runner's first look finds it answered

#### Scenario: a question under the wrong job

- **WHEN** a runner polls a question id that belongs to another job
- **THEN** the answer is 404

### Requirement: A runner takes the messages sent to its job

`POST .../jobs/:jobId/steer/take` SHALL answer `{steers, jobStatus}`, where `steers` holds each message not yet taken as `{id, text, createdAt}`, oldest first, and each message is handed out once. For a job that is not `running` it SHALL answer an empty list with the job's status.

#### Scenario: one message waits

- **WHEN** "Skip tests" was sent to a running job and its runner takes twice
- **THEN** the first answer's `steers` has that text and the second's is empty

#### Scenario: the job was cancelled

- **WHEN** the runner takes messages for a cancelled job
- **THEN** the answer is `{steers: [], jobStatus: "cancelled"}`

### Requirement: A runner gives its slot up while a question waits

`POST .../jobs/:jobId/suspend` with `{questionId}` SHALL answer `{suspended, jobStatus}`. `suspended` SHALL be true when the job is now suspended on that question, also when the call is repeated, and false when the question is already answered or is not that job's, or the job is not running; `jobStatus` then says whether the job ended. An unknown job SHALL answer 404. What suspending does to the run is in `agents/agent-run-lifecycle`.

#### Scenario: suspended twice

- **WHEN** a runner whose first reply was lost suspends the same job on the same question again
- **THEN** both answers say `suspended: true`, and the job is suspended once

#### Scenario: the answer got there first

- **WHEN** the question was answered before the suspend arrived
- **THEN** `suspended` is false and the job is still `running`

#### Scenario: the job was cancelled

- **WHEN** a runner suspends a job that was cancelled
- **THEN** `suspended` is false

### Requirement: A running job adds rows to its decision log

`POST .../jobs/:jobId/decisions` with `{decision, why, evidence, result}` SHALL add a row for a job that is `running` and answer `{decision: {id, decision, why, evidence, result, at}}`. `decision` and `why` SHALL be required ("decision is required", "why is required"); each field is trimmed and cut to 2,000 characters, and an empty `evidence` or `result` is `null`. The server SHALL also write "◆ Decided: <decision> (why: <why>)" to the transcript. Rows are only added, never changed.

#### Scenario: a decision with evidence

- **WHEN** a running job logs `decision: "  Split the migration  "`, `why: "The lock would block writes"` and `evidence: "EXPLAIN shows a table lock"`
- **THEN** the row has decision "Split the migration", that why and evidence, and `result: null`

#### Scenario: a missing field, or an ended job

- **WHEN** `why` or `decision` is left out, or the job is `done`
- **THEN** it is refused and no row is added

### Requirement: A running job sends files back

`POST .../jobs/:jobId/artifacts?name=<file name>` SHALL take the file as the raw body with `Content-Type: application/octet-stream`, for a job that is `running`, and answer `{artifact: {id, key, name, mime, size, url, createdAt}}`. It SHALL refuse an empty file, a file over 100 MB and a job that already sent 40 files.

#### Scenario: a preview is stored

- **WHEN** the running job `job-12345678-abcd` sends `preview.mp4` of 9 bytes
- **THEN** the answer's artifact has size 9, mime `video/mp4` and the url `/api/workspaces/<workspace>/blobs/<key>`, and the job's artifact list has it

#### Scenario: refused files

- **WHEN** the job is `done`, the file is empty, or the job already sent 40 files
- **THEN** each is refused: "is done, not running", "The file is empty", "at most 40 per run"

#### Scenario: a body that is not raw bytes

- **WHEN** the file is sent as JSON
- **THEN** it is refused with "Send the file as the request body with Content-Type: application/octet-stream"

### Requirement: An artifact is stored under a safe name and a key of its own

The server SHALL keep of an artifact's name only its last path segment, with other characters than letters, digits, `_`, `.` and `-` turned into `-`, at most 80 characters, and `artifact` when nothing is left or no name is sent. It SHALL store the file as a workspace blob keyed `agent-<first 8 characters of the job id>-<random hex>-<name>`, one path segment. Its `mime` SHALL be what storage detects, else what the name's extension says, else `application/octet-stream`.

#### Scenario: the key of a preview

- **WHEN** the job `job-12345678-abcd` sends `preview.mp4`
- **THEN** the artifact's key starts `agent-job-1234-`, ends `-preview.mp4` and has no `/`

#### Scenario: unsafe names

- **WHEN** the name is `edit/preview.mp4`, `../../etc/passwd`, empty, or 200 characters long
- **THEN** the kept name is `preview.mp4`, `passwd`, `artifact`, or 80 characters

#### Scenario: a type from the extension

- **WHEN** storage detects no type and the name is `preview.MP4`, `strip.png` or `master.srt`
- **THEN** the mime is `video/mp4`, `image/png` or `text/plain`

### Requirement: A runner uploads its newest checkpoint and a later job fetches it

`POST .../jobs/:jobId/checkpoint?seq=<n>` SHALL take a gzipped tar as the raw `application/octet-stream` body for a `running` job, refuse an empty one or one over 100 MB, number it `seq` when that is a positive whole number and one more than the last otherwise, keep only the newest, and answer `{checkpoint: {seq, at, size}}`. `GET .../jobs/:jobId/checkpoint` SHALL answer the bytes as `application/gzip` with the header `x-checkpoint-seq`, or 404 "Job '<id>' has no checkpoint".

#### Scenario: a new checkpoint replaces the old one

- **WHEN** a running job with a stored checkpoint uploads another with `seq=8`
- **THEN** the answer's `seq` is 8, the old checkpoint's blob is deleted, and fetching the checkpoint returns the new bytes with sequence 8

#### Scenario: refused or missing

- **WHEN** a checkpoint is uploaded for a job that has moved, an empty one is uploaded, or a job with no checkpoint is fetched
- **THEN** the answers are "not running", "The checkpoint is empty" and "has no checkpoint"

### Requirement: The server reads a run's side effects from its transcript lines

The server SHALL count as a run's side effects, timed by each line's stamp, the transcript lines that are a tool call, written `→ <tool>  <input>`, or a question, written `? asking you: …`, also inside a subagent's lines, which start with `↳`. Plain text and tool results SHALL NOT count. For an automation job every non-empty line SHALL count.

#### Scenario: tool calls and a question among text

- **WHEN** a transcript has a start line, a line of plain text, `→ Read`, a result line, `→ Bash`, a subagent's `    ↳ → mcp__notesgraph__update_task`, `? asking you: Which repo?`, another `→ Bash`, and two more lines of text
- **THEN** it counts 4 tool calls and 1 question, and the last side effect is the second `→ Bash`

#### Scenario: only text and results

- **WHEN** a transcript has only "Thinking.", a result line and "Status: still working"
- **THEN** it has no side effects

#### Scenario: an automation's output

- **WHEN** an automation job's transcript has the lines "fetched 3 items" and, four minutes later, "wrote the summary"
- **THEN** its last side effect is the second line

### Requirement: Commits and note writes are told from a tool call's line

Among a transcript's tool calls, the server SHALL count as a note write a call of an `mcp__notesgraph__` tool whose name starts `update_`, `create_`, `append_`, `delete_`, `link_`, `draw_`, `reply_`, `file_task` or `ensure_journal`, and as a commit a call whose input has `git commit`, `task-git.sh commit` or `wf done`.

#### Scenario: two commits and a note write

- **WHEN** a transcript has `→ Read`, `→ Bash` with the command `git commit -m "fix sync"`, a subagent's `→ mcp__notesgraph__update_task`, and `→ Bash` with `scripts/task-git.sh commit "x"`
- **THEN** it counts 4 tool calls, 2 commits and 1 note write
