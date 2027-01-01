# agent-run-lifecycle Specification

## Purpose
An agent run is a job queued for one device and worked by a runner on that device. This spec covers the job's life on the server: how it is queued, when a start is refused, held or shared, which job a runner is handed, how a run ends, is stopped, run again or suspended, what the server writes into its transcript, and how runs that went wrong are noticed. The calls a runner makes are in `runners/runner-protocol`. What a run asks a person is in `agents/run-questions-and-approvals`.

## Requirements

### Requirement: Queuing a run needs settings access and a device open to agents

`POST /api/registry/workspaces/:workspaceId/devices/:key/jobs` SHALL queue an agent run only for a caller with `Workspace.Settings.Update`, and only on a device of that workspace registered with `agentTarget`. It SHALL refuse (400) an unknown device with "No device '<key>' in this workspace" and a device not open to agents with "Device '<key>' is not an agent target. Re-register it with agent execution allowed." Otherwise it SHALL answer `{job}`: the run, `queued` unless a gate holds it.

#### Scenario: a run is queued on an agent target

- **WHEN** a run with `agentName: "summarize"` and `instructions: "Summarize the repo"` is queued on `laptop`, a device registered as an agent target
- **THEN** the answer's job has status `queued`, agentName `summarize` and deviceKey `laptop`

#### Scenario: the device is not an agent target

- **WHEN** a run is queued on `laptop`, registered with `agentTarget: false`
- **THEN** it is refused with a message saying the device is not an agent target

#### Scenario: the device is unknown

- **WHEN** a run is queued on `ghost`, which is not a device of the workspace
- **THEN** it is refused with "No device 'ghost' in this workspace"

### Requirement: An admin-only device runs work only for server admins

The server SHALL refuse (403) to queue an agent run or an automation's job on a device marked `adminOnly` unless the person it runs for is a server administrator. The refusal SHALL say "Only a server admin can run agents on '<device name>'."

#### Scenario: a member and an admin queue on an admin-only device

- **WHEN** the device `prod host` is admin-only, a member queues a run with instructions `df -h`, and then a server admin queues the same
- **THEN** the member's start is refused with "Only a server admin can run agents on 'prod host'" and no job is made, and the admin's run is queued

#### Scenario: an automation's job for a member

- **WHEN** the automation `prune` is queued for a member on the admin-only device
- **THEN** it is refused with "Only a server admin" and no job is made

### Requirement: A start with no brief, or too long a one, is refused

The server SHALL refuse (400) a start whose `instructions` are missing or blank ("instructions are required") or, once trimmed, longer than 20,000 characters ("instructions exceed 20000 characters"), and one whose `context` is longer than 200,000 characters ("context exceeds 200000 characters"). A refused start SHALL store nothing.

#### Scenario: no instructions

- **WHEN** a run is queued with only `context: "ctx"`
- **THEN** it is refused with "instructions are required"

#### Scenario: instructions over the limit

- **WHEN** a run is queued with instructions of 20,001 characters
- **THEN** it is refused and nothing is stored

### Requirement: A start's other fields are cleaned, not refused

The server SHALL keep `agentName` to 200 characters (`agent` when absent), `title` to one line of 200 characters, `maxSteps` as 8 when absent, `maxCostUsd` only when it is a positive number (rounded to 4 decimals), `access` only when it is `read`, `write`, `manage` or `full`, `tools` only when it is a list, and `taskIds` (strings, trimmed, de-duplicated, at most 200) only when a `docId` is given. A value it does not keep SHALL be left empty, and the start SHALL go on.

#### Scenario: task ids are cleaned

- **WHEN** a run is queued with `docId: "doc-1"` and `taskIds: ["t1", "t2", "t1", 7, ""]`
- **THEN** the job's taskIds are `["t1", "t2"]`

#### Scenario: tasks without a note

- **WHEN** a run is queued with `taskIds: ["t1"]` and no `docId`
- **THEN** the job's taskIds are empty

#### Scenario: a cost cap sent as text

- **WHEN** a run is queued with `maxCostUsd: "2.5"`
- **THEN** the job's cost cap is 2.5

#### Scenario: a cost cap and level that make no sense

- **WHEN** a run is queued with `maxCostUsd: -1` and `access: "root"`
- **THEN** the job has no cost cap and no access level

### Requirement: A start made with an automation's run token is marked as that automation's

When the request that queues a run is signed with an access token named `automation:<automation id>:<run id>`, the job's `startedByAutomation` SHALL be that automation's id. For every other caller it SHALL be null, whatever the request's body says.

#### Scenario: a run token, and other token names

- **WHEN** the token's name is `automation:auto-1:run-1`; or `my laptop`; or `automation:auto-1`
- **THEN** the automation is `auto-1`; none; none

#### Scenario: the body claims an automation

- **WHEN** a person queues a run whose body carries `startedByAutomation: "auto-1"`
- **THEN** the job's `startedByAutomation` is null

### Requirement: An automation's job is queued only on a device open to agents

The server SHALL queue an automation's code as a job of kind `automation` only on a device of the workspace registered with `agentTarget`, with the refusals an agent run gets for an unknown device, a device not open to agents and an admin-only device. The job SHALL carry the automation's id as `agentId` and its name as `agentName` and `title`. The waiting-line limit, shared starts and gates SHALL NOT apply to it.

#### Scenario: an automation on a device not open to agents

- **WHEN** an automation's job is queued on a device registered with `agentTarget: false`
- **THEN** it is refused with a message saying the device is not an agent target

### Requirement: A second start of the same work shares the run already going

When a person starts an agent on named tasks of a note, and a run that is `held`, `queued` or `running` on the same device was started by the same person for the same agent, note, tasks, instructions, model, access, cost cap, tools and skills, with the same context apart from the tasks' statuses, the server SHALL add no job and SHALL answer with that run and `shared: true`. Plan steps, follow-ups, forks, runs on no task and agents whose id contains `:` SHALL never share.

#### Scenario: ten starts at the same moment

- **WHEN** ten starts of task `task-1` for agent `coder` arrive at once
- **THEN** one job exists, all ten answers carry its id, and exactly one of them is not marked `shared`

#### Scenario: the task's status has moved on

- **WHEN** a run on `task-1` has been claimed and the same start arrives again with the context's status lines changed from `[ ]` to `[-]`
- **THEN** the answer is the first run, with status `running` and `shared: true`

#### Scenario: something else is asked

- **WHEN** a start differs in its task, agent, instructions, context text, model or access, or comes from a plan step
- **THEN** it gets a run of its own

#### Scenario: the first run has ended

- **WHEN** the run on `task-1` was cancelled and the same start arrives again
- **THEN** a new job is queued

### Requirement: What two starts' contexts may differ in

Two contexts SHALL count as the same when they differ only in lines starting `Status: `, in a status at the start of a line or list item (a checkbox such as `[ ]` or `[-]`, or a status word such as `QUEUED`), in the count of a line starting `## Task list: <n> of <m> not done yet`, in the line "Started by <who>, which follows this run with agent_run_status.", or in space at the end of lines. Any other difference SHALL make the start a run of its own.

#### Scenario: a status written three ways

- **WHEN** the contexts carry `Status: [ ]` and `[ ] Ship it`; `Status: QUEUED (queued for you; not done yet)` and `QUEUED Ship it`; `Status: [-]` and `[-] Ship it`
- **THEN** all three count as the same, and `[ ] Ship it today` does not

#### Scenario: a task list moves on, then grows

- **WHEN** a list of two tasks goes from "2 of 2 not done yet" to "1 of 2 not done yet" with its lines checked; or a third task is added
- **THEN** the first counts as the same context and the second does not

#### Scenario: a word that only looks like a status

- **WHEN** a line reads `DONENESS check` or `API docs`
- **THEN** it is compared as written

### Requirement: A device's waiting line has a longest length

The server SHALL refuse a start when the device already has `registry.maxWaitingRuns` agent runs that are `held` or `queued` and have never started (default 100, env `NOTESGRAPH_REGISTRY_MAX_WAITING_RUNS`, 0 for no limit). The refusal SHALL say how many are waiting for which device and that this is the most that may. A start that shares a waiting run SHALL NOT be refused, and a run that has started SHALL NOT count.

#### Scenario: the line is full

- **WHEN** the limit is 3 and eight starts of different tasks arrive at once for `laptop`
- **THEN** three jobs exist and five starts are refused with "3 runs are already waiting for 'laptop'"

#### Scenario: one more start of a waiting task

- **WHEN** the line is full and a task that already waits in it is started again
- **THEN** the answer is the waiting run, marked `shared`

#### Scenario: a run leaves the line when it starts

- **WHEN** the line is full, a runner claims one run, and another start arrives
- **THEN** the new start is queued

### Requirement: A run that waited too long to start is refused

Every five minutes, when the registry is enabled, the server SHALL fail each agent run (at most 200 a pass) that is `queued`, never started, not the continuation of a moved run, and has waited longer than `registry.maxWaitMinutes` (default 1440, env `NOTESGRAPH_REGISTRY_MAX_WAIT_MINUTES`, 0 for no limit). A run held to a later time waits from that time. Leaving a hold or moving to another device SHALL restart the wait. The run SHALL end as `error`, the reason in its `error` and transcript.

#### Scenario: an old queued run and others

- **WHEN** the limit is 60 minutes and the sweep runs over a queued run that waited two hours, a running run, a run put back in the queue after starting, a held run and a run queued just now
- **THEN** only the first is refused: its status is `error`, its error says it "waited 1 hour for a free slot on 'laptop'", and `registry.job.finished` is announced for it once

#### Scenario: a hold or a move starts the wait afresh

- **WHEN** two runs waited two hours, and one is then released from its hold and the other pointed at `cloud`
- **THEN** the sweep refuses neither

#### Scenario: a claim and the sweep race

- **WHEN** a runner claims an overdue run at the same moment the sweep runs
- **THEN** exactly one of them gets the run: it is either `running` or `error`

### Requirement: A gate can hold a run before any runner may take it

When a registered gate says it holds a new agent run, the server SHALL create the run as `held`, which no runner can claim, and start the gate on it. If the gate cannot start, the run SHALL fail at once with "Couldn't start its prestart hooks: <reason>". A held run SHALL later be released to `queued`, with the instructions or context the gate rewrote, or failed as `error` with the gate's reason written to its transcript after "⛔". A run no longer held SHALL be left as it is.

#### Scenario: a gate holds the run

- **WHEN** a gate holds runs of agent `a1` and a run of `a1` is queued
- **THEN** the job's status is `held` and the gate was started on it

#### Scenario: the gate cannot start

- **WHEN** the gate's start fails with `"Check" isn't deployed anywhere yet`
- **THEN** the job's status is `error` and its error starts "Couldn't start its prestart hooks:" followed by that reason

### Requirement: A follow-up continues an ended run on its own device

A start with `continues` naming a job SHALL be queued carrying that id only when the named job is in the workspace, has ended as `done`, `error` or `cancelled`, and ran on the device the start is for, which is not the cloud runner (`cloud`). Otherwise the server SHALL refuse it, saying which: "No job '<id>' in this workspace to follow up", "Job '<id>' hasn't ended yet", "Job '<id>' ran on <device>", or that the cloud runner can't resume a run's session.

#### Scenario: a follow-up on the same device

- **WHEN** a start on `laptop` names an ended run of `laptop` in `continues`
- **THEN** the new job's `continues` is that run's id

#### Scenario: a follow-up that cannot be queued

- **WHEN** `continues` names a run still going, a run that ran on `desk`, an unknown job, or the start is for `cloud`
- **THEN** each is refused and no job is made

### Requirement: A claim hands out the oldest job that can run

A claim SHALL hand the runner the oldest job of the device, by creation time, among the kinds it asked for that is either `queued` and not held back to a later time (`runAfter`), or `running` on a lease that has run out with no move pending. The job SHALL become `running`, claimed by that runner, with a lease of the seconds asked (300 by default), and `startedAt` SHALL be set on its first claim only. Two claims at the same moment SHALL NOT both get one job.

#### Scenario: a lapsed lease is claimed again

- **WHEN** runner `first` claims a job with a lease that has already run out and runner `second` then claims
- **THEN** `second` gets the same job, and the run's recorded states stay `queued`, `running`

#### Scenario: a suspended run is not claimed

- **WHEN** a run is suspended on an open question and a runner claims
- **THEN** the claim returns no job

### Requirement: A device's job limit caps the agent runs held at once

When the device has `maxJobs` set, a claim SHALL hand out no agent run while that many agent runs are `running` on a live lease on the device, counted across all its runners; claims on such a device SHALL be taken one at a time. Automation jobs SHALL NOT count and SHALL still be handed out. With `maxJobs` unset the server SHALL NOT count. A run waiting on its starter holds its slot until it is suspended.

#### Scenario: both slots are held

- **WHEN** `maxJobs` is 2, two agent runs are held, and a runner claims agent jobs
- **THEN** the answer is `{job: null, maxJobs: 2}`

#### Scenario: a full device still takes an automation

- **WHEN** `maxJobs` is 2, two agent runs are held, and a runner claims kinds `agent` and `automation`
- **THEN** only an automation job can be handed out

#### Scenario: runners claim at the same moment

- **WHEN** `maxJobs` is 2, eight runs wait, and eight runners claim at once, three times over
- **THEN** exactly two runs are `running`

### Requirement: A run ends on the report that says so

A report with status `done`, `error` or `cancelled` SHALL end the run, unless the server reads it as a session-limit message (`agents/agent-spend-and-routing`): `finishedAt` is set, the lease is cleared, and a pending move or suspension is dropped. The server SHALL then hand the run's tasks back, and SHALL ask for a push to its starter when the report's status is the one the run ended with.

#### Scenario: a run ends done or failed

- **WHEN** a runner reports status `done`, or `error` with error `boom`
- **THEN** the run's tasks are handed back once

#### Scenario: a progress report

- **WHEN** a runner reports status `running` with `steps: 2`
- **THEN** no tasks are handed back and nothing is pushed

#### Scenario: the end is pushed with where the tasks ended

- **WHEN** a run with a starter is reported `done` with result `PR #1` and its task `b1` was left `COMMITTED`
- **THEN** one push for the finished run is asked for, carrying `{b1: "COMMITTED"}`

### Requirement: A cancelled or moved run takes no further reports

A report on a run that is `cancelled` or `moved` SHALL leave the run as it is: no transcript text, status, result or cost is taken, and the answer is the run as it stands, so its runner sees it must stop. A late `done` or `error` report on a cancelled run SHALL ask for no push.

#### Scenario: a late report on a cancelled run

- **WHEN** a runner reports `done` with result `too late` on a run its starter cancelled
- **THEN** the run stays `cancelled` and no push is sent

#### Scenario: a late report on a moved run

- **WHEN** a runner reports `done` on a run that has moved
- **THEN** the answer's job has status `moved`

#### Scenario: a cancel lands between a report's read and its write

- **WHEN** a runner reports `done` with transcript text, and the run is cancelled after the server read it and before it wrote
- **THEN** the run stays `cancelled` with no lease, the text is not in its transcript, and the answer's job has status `cancelled`

### Requirement: A report from a claim since lost is refused

Each claim SHALL give the job a new `claimSeq`, which the claim's answer carries. A report or session-limit requeue that sends `claim` SHALL be taken only while the job still holds that claim; one from an earlier claim (its lease lapsed and the job was claimed again, by another runner or the same one) SHALL be refused with 409, and nothing of it is taken: no transcript text, status, result, cost or lease. A report without `claim`, from an older runner, SHALL be taken as before.

#### Scenario: a runner reports after its job was claimed again

- **WHEN** runner `a` claims a job, its lease lapses, runner `b` claims the job, and `a` reports `done` with its claim
- **THEN** `a` is answered 409, and the job stays `running`, claimed by `b` on `b`'s lease, with none of `a`'s result or text

#### Scenario: a runner back before its job was claimed again

- **WHEN** a runner whose lease lapsed reports with its claim before any other claim
- **THEN** the report is taken, its lease is renewed, and the transcript says "✓ Back in contact"

### Requirement: The cloud runner stops a run whose claim is lost

The runner's other writes to a job are refused as its reports are (`runners/runner-protocol`). The cloud runner SHALL stop the run at the first write refused for its claim, report no end for it, and leave the saved files of a run it was suspending to the new claim.

#### Scenario: the agent uses a tool after its job was claimed again

- **WHEN** a cloud run's job was claimed again, and before its next heartbeat the agent names the run, logs a decision, sends a file or asks a question
- **THEN** the tool answers "Stop: the job was claimed again by another run. Do not continue the task." and the run is stopped

### Requirement: Cancelling stops a run that has not ended

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/cancel` SHALL need `Workspace.Settings.Update`. A run that has not ended SHALL become `cancelled` with `finishedAt` set, its lease and any suspension cleared, and its tasks handed back. A run that has already ended SHALL be returned unchanged. An unknown job, or one of another workspace, SHALL answer 404. Cancelling SHALL push nothing, and SHALL emit `registry.job.finished` only when the run is a plan's step.

#### Scenario: a cancelled run hands its tasks back

- **WHEN** a run on tasks is cancelled
- **THEN** its tasks are handed back once

#### Scenario: a suspended run is cancelled, then answered

- **WHEN** a run suspended on a question is cancelled and the question is answered afterwards
- **THEN** the run stays `cancelled`

### Requirement: Running a run again queues a new job as it was asked for

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/rerun` SHALL need `Workspace.Settings.Update` and SHALL queue, as the caller and through the checks of any start, a new job on the same device with the old run's agent, instructions, context, model, tools, skills, step and cost limits, access level, note, block, title, tasks and starting automation, and no transcript, outcome or changes. A job that is not an agent run SHALL be refused with "Only agent runs can be run again from here."

#### Scenario: a failed run is run again

- **WHEN** a run on `cloud` for agent `klzk`, model `workflow`, note `journal` and block `todo-1` that failed with "Stream closed" is run again
- **THEN** a new job is queued on `cloud` with the same agent, model, instructions, context, note and block, and with no error and no transcript

#### Scenario: an automation's run is run again

- **WHEN** a run that automation `auto-1` started is run again
- **THEN** the new job's `startedByAutomation` is `auto-1`

#### Scenario: an unknown job

- **WHEN** a job id that is not in the workspace is run again
- **THEN** the answer is 404 and no job is made

### Requirement: Run again in the app starts the run's agent on the same blocks

`Run again` on a run in the app SHALL start the run's agent, as it is set up now, on the note and blocks the run was on. From the note's Agents panel and the block's runs dialog it SHALL open the Agents side panel. From the desktop Agents page and the phone's agents page it SHALL stay on the page.

#### Scenario: from the Agents page

- **WHEN** a run of the agent `Coder` is run again on the desktop Agents page
- **THEN** the agent starts once on the run's target, no note and no side panel opens, and a toast says "Running Coder again"

#### Scenario: from the run's own note

- **WHEN** the same run is run again in the note's Agents panel
- **THEN** the agent starts once, the side panel shows its Agents tab, and there is no toast

### Requirement: Run again on the desktop Agents page says whether the run started or waits

On the desktop Agents page `Run again` SHALL show the toast "Running <agent> again". When the agent runs on this device and another run is going on it, the toast SHALL be "<agent> is queued" with "It starts when the run going on this device ends."

#### Scenario: this device is busy

- **WHEN** `Coder` runs on this device, a run is going on it, and a run of `Coder` is run again
- **THEN** the toast says "Coder is queued"

### Requirement: Run again starts nothing when the agent or the blocks are not known

When the run's agent was deleted, `Run again` SHALL start nothing and say "Can't run it again" with "<agent> has been deleted." When the blocks the run was on were not recorded, it SHALL start nothing and say "Can't run it again" with "Which blocks it ran on wasn't recorded.", on the desktop followed by "Select them and run the agent with Ctrl/⌘ K."

#### Scenario: the agent is gone

- **WHEN** a run whose agent was deleted is run again
- **THEN** no run starts and an error says the agent has been deleted

### Requirement: A suspended run holds no slot and its answer queues it again

When a runner suspends a running run on an open question, the server SHALL clear the run's lease, so that it holds no slot and no runner claims it, keep its status `running`, and write "⏸ Suspended" with the reason to its transcript once. When that question is answered, or allowed by "Allow all", the run SHALL become `queued` again with "▶ Answered: queued to go on from where it stopped." in its transcript. A late report SHALL NOT give a suspended run a lease.

#### Scenario: suspend, then answer

- **WHEN** a run waiting on a question is suspended twice on that question and the question is then answered "The blue one"
- **THEN** after the suspension the device holds 0 runs, a claim returns nothing, the transcript has one "⏸ Suspended" line and the question is still open; after the answer the run is `queued` and the next claim gets it

#### Scenario: a late report

- **WHEN** the suspended run's runner reports status `running` with `steps: 3`
- **THEN** the run has no lease and is still suspended

#### Scenario: Allow all that does not cover the permission

- **WHEN** a run is suspended on a permission, "Allow all" is turned on leaving that permission open, and then turned on covering it
- **THEN** the run stays `running` and suspended after the first, and is `queued` after the second

#### Scenario: an answer and the suspension race

- **WHEN** the answer and the suspension arrive at the same moment
- **THEN** the run is `queued` if it was suspended and `running` if not, and never left suspended

### Requirement: Every transcript line is stamped and only the tail is kept

The server SHALL put the time it received the text, as `[<ISO time>] `, in front of every line it appends to a run's transcript that is not empty. It SHALL keep the last 200,000 characters of a transcript and count what it dropped, so that offsets into the transcript stay absolute. The notes this spec names for lost contact, a queued run nothing picks up, a suspension, an answer and the waiting limit SHALL each start on a line of their own, also when the runner's last text ended mid-line.

#### Scenario: a chunk with several lines

- **WHEN** the text "tail", a line break, "→ read_file", two line breaks, "ok" and a line break is appended at 2026-10-03T12:00:00.000Z to a transcript that ends mid-line
- **THEN** "→ read_file" and "ok" each get `[2026-10-03T12:00:00.000Z] ` in front, and "tail" and the empty line get none

#### Scenario: a note after text that ended mid-line

- **WHEN** the transcript ends "cloning…" with no line break and the lost-contact note is written
- **THEN** the note starts on a new line and ends with a line break

### Requirement: A run whose runner went quiet says so in its transcript

When someone reads a `running` run whose lease ran out more than 30 seconds ago, the server SHALL write one line, once per lapsed lease, starting "⚠ Lost contact with <device>." naming the runner, when the lease ran out, and whether another runner would carry on from its last checkpoint or from the beginning. The run SHALL stay `running`. When a report next arrives for the run, the server SHALL write "✓ Back in contact with <device>" with the minutes since the lease ran out (at least 1), once.

#### Scenario: the lease ran out ten minutes ago

- **WHEN** a run on `laptop` claimed by `mac-1` whose lease ran out ten minutes ago is read twice
- **THEN** its transcript says "Lost contact with laptop", names `mac-1` and the lease time, the note is written once, and the status is still `running`

#### Scenario: only just late, or not running

- **WHEN** the lease ran out 5 seconds ago, or has not run out, or the run is `done` or `queued`
- **THEN** no note is written

#### Scenario: the runner comes back

- **WHEN** the lease ran out at 11:58:35 and the runner reports at 12:36:29, after the lost-contact note was written
- **THEN** the transcript gains "✓ Back in contact with laptop" saying "38 min after its lease ran out", and a later report adds no second line

#### Scenario: nobody looked while it was away

- **WHEN** a runner reports after its lease ran out, and the transcript never said contact was lost for that lease
- **THEN** no back-in-contact line is written

### Requirement: A queued run that nothing is picking up says so in its transcript

When someone reads a `queued` run that was created at least 60 seconds ago, is not held back to a later time, and whose device's runner has not asked for work in the last 2 minutes, the server SHALL write one line, once per job, starting "⏳ Nothing on <device> is picking up runs" that says when the runner last asked for work, if it ever did, and to start one with `wf agent serve` on the device's host.

#### Scenario: the runner last asked half an hour ago

- **WHEN** a run queued 5 minutes ago on `laptop`, host `my-mac`, whose runner last asked for work 30 minutes ago, is read twice
- **THEN** its transcript says "Nothing on laptop is picking up runs" and "`wf agent serve` on my-mac", once

#### Scenario: no note is due

- **WHEN** the run was queued 12 seconds ago, or the runner asked for work 30 seconds ago, or the run is held to an hour from now, or its device has no record
- **THEN** no note is written

### Requirement: Running runs are watched for trouble and never stopped for it

Every five minutes the server SHALL look over the running jobs and flag one whose lease ran out over 10 minutes ago (lost). Of the others, unless a question of its is unanswered, it SHALL flag one with no side effect for longer than its kind's quiet limit (silent when no line was written either, else idle), else one running over 30 minutes and over 3 times the median of its agent's last 20 `done` runs, given at least 5 (long). It SHALL ask for a push to a flagged run's starter and stop no run.

#### Scenario: a lost runner

- **WHEN** a run's lease ran out 11 minutes ago
- **THEN** it is flagged lost; one whose lease ran out 3 minutes ago is not

#### Scenario: silent, unless waiting on someone

- **WHEN** a run started 60 minutes ago last wrote a line 40 minutes ago and has no past runs to go on
- **THEN** it is flagged silent since that line; the same run with an open question is not flagged

#### Scenario: text but no side effects

- **WHEN** a research run last called a tool 25 minutes ago, wrote status lines since, and its quiet limit is 20 minutes
- **THEN** it is flagged idle since the tool call; with a limit of 30 minutes it is not flagged

#### Scenario: a runaway

- **WHEN** a run has run 40 minutes and its agent's last five runs took 10, 12, 9, 11 and 10 minutes
- **THEN** it is flagged long; with only four past runs it is not

#### Scenario: the sweep

- **WHEN** the sweep finds a healthy run, a run whose lease ran out 30 minutes ago, and a silent run with no starter
- **THEN** two are flagged, one push goes to the lost run's starter saying "its runner stopped checking in 30 min ago", and the lost run is read so that its transcript gets the note

### Requirement: The watch says what is wrong in one line

The push the watch asks for SHALL carry one line: for lost, "its runner stopped checking in <time> ago"; for silent, "nothing in its log for <time>"; for idle, "no tool calls, commits, note writes or questions for <time>, past the <limit> a <kind of run> usually takes"; for long, "running <time>, about <n>× its usual <time>". Times SHALL be whole minutes ("42 min"), or hours from two hours up ("3 h"). Lost, silent and idle SHALL be asked for as `high`, long as `medium`.

#### Scenario: silent and long

- **WHEN** a run wrote nothing for 42 minutes; or has run 180 minutes where its agent usually takes 30
- **THEN** the lines are "nothing in its log for 42 min" and "running 3 h, about 6× its usual 30 min"

#### Scenario: idle

- **WHEN** a research run has had no side effect for 25 minutes and its quiet limit is 20 minutes
- **THEN** the line is "no tool calls, commits, note writes or questions for 25 min, past the 20 min a research run usually takes"

### Requirement: A kind of run's quiet limit comes from its past runs

The quiet limit of a kind of run SHALL be the median length of that kind's runs among the workspace's last 200 runs that ended `done`, held between 10 and 30 minutes, and 30 minutes while there are fewer than 5 of that kind. The kinds SHALL be `automation` (an automation's job), `research` (model `research`), `code` (a model that works in a repository checkout) and `agent` (any other).

#### Scenario: medians inside and outside the bounds

- **WHEN** past runs took 12, 14, 16, 18 and 20 minutes; or 1, 2, 2, 3 and 4 minutes; or 60 to 100 minutes; or there are only two
- **THEN** the limit is 16 minutes; 10 minutes; 30 minutes; 30 minutes

#### Scenario: the kind of a run

- **WHEN** a job has model `workflow` or `claude-code`; model `research`; kind `automation`; model `claude` or none
- **THEN** its kind is `code`; `research`; `automation`; `agent`

### Requirement: The server records each change of a run's state

The server SHALL keep one record per change of a run's state, with the time. The state is the run's status (`held`, `queued`, `running`, `done`, `error`, `cancelled`, `moved`), except that a running run with a question or permission open to the person is `waiting`. Progress reports, a lapsed lease claimed again, messages sent to the run, decision-log rows, hand-offs and permissions answered on the spot SHALL add no record. Reads and listings SHALL carry the newest as `state` and `stateSince`.

#### Scenario: a run with one question

- **WHEN** a run is claimed, reports progress five times, asks a question, is answered, and is reported `done` twice
- **THEN** its states are `queued`, `running`, `waiting`, `running`, `done`

#### Scenario: two questions open

- **WHEN** a run asks a question and a permission and only the question is answered
- **THEN** its state stays `waiting` until the permission is answered too

#### Scenario: other ways a status changes

- **WHEN** a run is put back in the queue and cancelled; a held run is failed; a done run is failed afterwards; a run is moved
- **THEN** the states are `queued`, `running`, `queued`, `cancelled`; `held`, `error`; `queued`, `running`, `done`, `error`; and `queued`, `running`, `moved`

#### Scenario: an answer after the run ended

- **WHEN** a run waiting on a question is cancelled and the question is answered afterwards
- **THEN** its states are `queued`, `running`, `waiting`, `cancelled`

### Requirement: Runs are listed newest first with filters

`GET /api/registry/workspaces/:workspaceId/jobs` SHALL need `Workspace.Read` and answer `{jobs}`, newest first, without transcripts. It SHALL filter by `device`, `status`, `kind`, `docId`, `agentId`, `since` (ended at or after an ISO time), `createdSince` and `createdUntil` (queued at or after, at or before) and `q` (in the title or transcript, any case). `limit` SHALL be a positive integer; 50 are returned by default and never more than 500. A bad date, `q` or `limit` SHALL be refused.

#### Scenario: the next page of a long list

- **WHEN** runs are listed again with `createdUntil` set to the `createdAt` of the last run listed
- **THEN** that run comes first, followed by the runs queued before it

#### Scenario: a listing leaves the transcript out

- **WHEN** runs are listed
- **THEN** no job in the answer has `log`, `questions` or `changes`

#### Scenario: bad filters

- **WHEN** `since` is not a date, `q` is 201 characters long, or `limit` is `0`
- **THEN** each is refused: "since must be an ISO date", "q must be at most 200 characters", "limit must be a positive integer"

### Requirement: One run is read with its transcript from an offset

`GET /api/registry/workspaces/:workspaceId/jobs/:jobId` SHALL need `Workspace.Read` and answer `{job}` with the transcript from `logFrom` (default 0) as `log`, `logFrom` and `logEnd`, plus the run's questions, messages, decision log and recorded changes. Offsets SHALL be absolute and count code points. A reader behind the kept tail SHALL get all that is kept and the offset where it starts. An unknown job, or one of another workspace, SHALL answer 404.

#### Scenario: read from an offset

- **WHEN** the transcript is "step 1\nstep 2\n" and `logFrom` is 7
- **THEN** `log` is "step 2\n", `logFrom` is 7 and `logEnd` is 14

#### Scenario: the head was dropped

- **WHEN** 100 characters were dropped, "tail text" is kept, and `logFrom` is 105, or 20
- **THEN** with 105 `log` is "text" and `logEnd` is 109; with 20 `log` is "tail text" and `logFrom` is 100

#### Scenario: emoji count as one

- **WHEN** the transcript is "✅ done 🎉 ok" and `logFrom` is 8
- **THEN** `log` is " ok" and `logEnd` is 11

#### Scenario: nothing was recorded as changed

- **WHEN** a run with no recorded changes is read
- **THEN** the job's `changes` is `null`

### Requirement: A run's start and end are announced to the rest of the server

Each time a runner claims a job the server SHALL emit `registry.job.started` with the workspace, job, agent, device and kind, and for an agent run SHALL move its tasks to in progress. When a run ends by a report, a failed gate or the waiting limit, it SHALL emit `registry.job.finished` with the same fields plus status, result, error and the statuses its tasks were left in. A claim that hands out nothing SHALL emit nothing.

#### Scenario: a claim starts the run's tasks

- **WHEN** a runner claims a job on tasks, and another claim finds no job
- **THEN** the tasks are started once, for the first claim only

#### Scenario: a run refused for waiting too long

- **WHEN** the waiting limit refuses one queued run
- **THEN** `registry.job.finished` is emitted once, with that job's id and status `error`

#### Scenario: a run that moved

- **WHEN** a runner hands its run over and the run becomes `moved`
- **THEN** no `registry.job.finished` is emitted for it
