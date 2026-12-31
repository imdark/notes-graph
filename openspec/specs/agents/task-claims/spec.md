# task-claims Specification

## Purpose
A run that works on task lines in a note marks them as taken, so a second agent going down the same list does not pick them up, and hands them back when it ends without finishing them. The server does this around a device or cloud job; the app does it for a run it carries itself. This spec also covers the second start of the very same request, which shares the first run instead of adding one. What a task line is and how its status is shown is in `notes/task-lines`.

## Requirements

### Requirement: A job names the task lines it is on

A request to queue an agent run MAY carry `taskIds`, the ids of blocks in the note named by `docId`. The server SHALL keep only the strings among them, trimmed, each cut to 200 characters, with empty ones and repeats removed, and at most 200 of them. It SHALL keep none when the request has no `docId`. A job SHALL read back its `taskIds`.

#### Scenario: repeats and non-strings

- **WHEN** a run is queued on note `doc-1` with `taskIds` `["t1", "t2", "t1", 7, ""]`
- **THEN** the job's `taskIds` are `["t1", "t2"]`

#### Scenario: no note

- **WHEN** a run is queued with `taskIds` `["t1"]` and no `docId`
- **THEN** the job has no task ids

### Requirement: The server reads a line's status from its chip, its typed prefix or its checkbox

The server SHALL read a block's status, in this order, from: a status chip (a first character of the text carrying an `orgStatus` attribute, whose value is the status); a typed prefix followed by whitespace, which is `[ ]`, `[x]`, `[X]`, `[-]` or a word of 2 to 25 capital letters, `_` or `-` starting with a letter; or, for a checkbox item, `[X]` when ticked and `[ ]` when not. A block with none of these SHALL NOT count as a task.

#### Scenario: a chip, a typed word, a checkbox and a plain line

- **WHEN** the statuses are read of a line with a `COMMITTED` chip, a line typed "DEPLOYED live now", an unticked checkbox, a line "just a line" and an id that matches no block
- **THEN** the result is `COMMITTED`, `DEPLOYED` and `[ ]` for the first three, and nothing for the other two

### Requirement: A job's to-do tasks are marked queued when it is asked for

When an agent run is queued, the server SHALL set each of its tasks whose status is `[ ]` or `TODO` to `QUEUED`. A task in any other status, a block that is not a task and an id that matches no block SHALL be left as they are. A second start that shares an existing run SHALL NOT mark anything.

#### Scenario: to-do tasks only

- **WHEN** a job is queued on a typed `[ ]` line, a line with a `[ ]` chip, an unticked checkbox, a line with a `[-]` chip, a plain line and a missing id
- **THEN** the first three read `QUEUED`, the `[-]` line still reads `[-]`, and the plain line is unchanged

#### Scenario: nothing to change

- **WHEN** a job is queued on a line whose chip is `[X]`
- **THEN** the note is not edited

### Requirement: A claimed job's queued tasks go to in progress

When a runner claims a job, the server SHALL set each of the job's tasks that still reads `QUEUED` to `[-]`, and SHALL record on the job which tasks it moved. Tasks in any other status SHALL be left as they are.

#### Scenario: one queued, one moved on

- **WHEN** a job on a `QUEUED` task and a `COMMITTED` task is claimed
- **THEN** the first reads `[-]` and is recorded as started by the claim, and the second still reads `COMMITTED`

### Requirement: A job that ends hands back the tasks it did not move on

When a job ends as `done`, `error` or `cancelled` (a run refused while held, or refused for waiting too long, included), the server SHALL set back to `[ ]` each of its tasks that still reads `QUEUED`, and each that still reads `[-]` and was moved there by the claim. A task the agent itself moved, to in progress, done or anything else, SHALL keep what the agent wrote. A job that ends as `moved` SHALL NOT hand its tasks back.

#### Scenario: what the run left and what the agent moved

- **WHEN** a job ends whose tasks read `QUEUED`, `[-]` (started by the claim), `[-]` (started by the agent) and `[X]`
- **THEN** the first two read `[ ]`, the third still reads `[-]` and the fourth `[X]`

#### Scenario: every way of ending

- **WHEN** a job on tasks reports `done`, reports `error`, or is cancelled
- **THEN** its tasks are handed back each time, and a report of `running` hands nothing back

### Requirement: Tasks another job has taken are not handed back

When a job ends, the server SHALL leave alone each of its tasks that another job on the same note, queued or running, also names in its `taskIds`.

#### Scenario: a newer run on the same task

- **WHEN** job A ends while job B, queued on the same note, names the same task, which reads `QUEUED`
- **THEN** the task still reads `QUEUED`

### Requirement: Where a run's tasks ended is announced with its end

When a job ends as `done` or `error`, the server SHALL read the status of each task the job still holds (those no other job has taken), as it stood before anything was handed back, and SHALL send them by block id as `taskStatuses` in the `registry.job.finished` event and to the push for the run's end. Blocks that are not tasks SHALL be left out. The map SHALL be empty when the job has no tasks, no starter, a starter who may not edit the note, or a note that could not be read.

#### Scenario: a task left for review

- **WHEN** a job reports `done` with result "PR #1" and its task `b1` reads `COMMITTED`
- **THEN** the push for its end is given the statuses `{b1: "COMMITTED"}`

### Requirement: A cancel hands tasks back without saying where they ended

When a job is cancelled, the server SHALL hand its tasks back and SHALL send no push. It SHALL emit `registry.job.finished` for the cancel only when the job is a step of a plan, and then without `taskStatuses`.

#### Scenario: a person's run is cancelled

- **WHEN** a job on tasks that is not a plan step is cancelled
- **THEN** its tasks are handed back, and the cancel emits no `registry.job.finished` event

### Requirement: The server edits tasks as the job's starter, and never fails the job over it

The server SHALL edit a job's tasks as the user who started the job, and only when that user holds `Doc.Update` on the note. It SHALL edit nothing for a job with no starter, no `docId` or no task ids. A failure to read or edit the note SHALL be logged and SHALL NOT fail the queuing, the claim, the report or the cancel it happened in.

#### Scenario: a starter who may not edit the note

- **WHEN** a job is queued on tasks in a note its starter can read but not edit
- **THEN** the job is queued and the tasks are not marked

### Requirement: A status the server writes is a chip, and only one

When the server changes a status it SHALL write it as a chip: an existing chip is given the new status, a typed prefix is replaced by a chip, and a checkbox with neither gets a chip and one blank before its text. Whenever it reads a task to edit it, the server SHALL remove any chip after the first, with the blank that came with it, so the line starts with one chip and one blank.

#### Scenario: a typed annotation

- **WHEN** a line typed "[ ] write it" is marked queued
- **THEN** its text is a `QUEUED` chip followed by " write it", with no "[ ]" left

#### Scenario: two claims at once

- **WHEN** a tab and the server both mark the same unticked checkbox queued from the same state, and the job is then claimed
- **THEN** the line holds one chip reading `[-]`, then " write it"

#### Scenario: a second chip and no status change

- **WHEN** a line with a `[X]` chip followed by a `QUEUED` chip is handed back
- **THEN** the second chip is removed and the line still reads `[X]`

### Requirement: An end hook can set the statuses of the job's own tasks

When an automation's end hook returns statuses for tasks, the server SHALL write each one that names a task of that job and is a status: `[ ]`, `[x]`, `[X]`, `[-]` or a word of 2 to 25 capital letters, `_` or `-` starting with a letter. Other block ids and other texts SHALL be ignored. The same starter and permission rule applies as to every task edit.

#### Scenario: only real statuses

- **WHEN** a hook sets task `a` (`[ ]`) to `FAILED`, task `b` (`[X]`) to `[X]` and task `c` (`[-]`) to "not a status"
- **THEN** only `a` is rewritten, to `FAILED`

### Requirement: A second start of the same request shares the first run

When a run is queued and an agent job of the same user, agent, note and device is already `held`, `queued` or `running` with the same instructions, model, access level, cost cap, task ids, tools, skills and context, the server SHALL add no job and SHALL answer the oldest such job with `shared: true`. Starts for one device of one workspace SHALL be taken one at a time, so identical starts sent together make one job.

#### Scenario: ten starts at the same moment

- **WHEN** the same user sends ten identical starts of agent `coder` on task `task-1` at once
- **THEN** one job exists, every answer carries its id, and all but one answer has `shared: true`

#### Scenario: the first run is already going

- **WHEN** the first run has been claimed and the task is started again with a context that now reads "Status: [-]" and "[-] ship task-1"
- **THEN** the answer is the first job, `running`, with `shared: true`

#### Scenario: the first run has ended

- **WHEN** the first run was cancelled and the same task is started again
- **THEN** a new job is queued

#### Scenario: something else is asked for

- **WHEN** a second start names another task, another agent, other instructions, another model, another access level, or a context with a word added
- **THEN** a second job is queued and its answer has no `shared`

### Requirement: A task's status is not part of what is compared

In comparing two starts' contexts the server SHALL ignore lines that start "Status: ", a leading status on a line (after optional indent and a `-` or `*` list marker), the count in a "## Task list: N of M not done yet" heading (only M is compared), trailing spaces on a line, blank space at the start and end of the whole text, and a line that reads "Started by <who>, which follows this run with agent_run_status.".

#### Scenario: the task moved on between the two starts

- **WHEN** the first start read "Status: [ ]" and "[ ] Ship it", and the second reads "Status: QUEUED (queued for you; not done yet)" and "QUEUED Ship it"
- **THEN** the two contexts compare equal

#### Scenario: a task list whose tasks moved on

- **WHEN** a list headed "2 of 2 not done yet" with two `[ ]` items is compared with the same list headed "1 of 2 not done yet" with `[x]` and `[-]` items
- **THEN** they compare equal, and a list with a third item does not

#### Scenario: which agent asked

- **WHEN** two contexts differ only in the line "Started by <who>, which follows this run with agent_run_status."
- **THEN** they compare equal

### Requirement: The comparison knows a leading status by its own list

In comparing contexts the server SHALL treat as a leading status any one character in square brackets, or one of TODO, DONE, DOING, WIP, STRT, NEXT, STARTED, IN-PROGRESS, WAITING, HOLD, BLOCKED, CANCELLED, CANCELED, FAILED, QUEUED, COMMITTED, MERGED and DEPLOYED when followed by whitespace. Any other first word SHALL be compared as it is.

#### Scenario: a word that only looks like a status

- **WHEN** a context line reads "DONENESS check" or "API docs"
- **THEN** the line is compared as it is

### Requirement: Only a person's run on named tasks can be shared

A start SHALL be able to share a run only when it has a starter, a `docId`, at least one task id and an agent id that is not empty and has no `:`, and is not a step of a plan, a follow-up that `continues` another job, a fork (`forkOf`), a run that answers a plan's question or a run with an output check. An existing job that is a plan step, a follow-up or one with such a payload SHALL never be shared.

#### Scenario: a run on no task

- **WHEN** the same user sends `{agentId: "coder", instructions: "Hi"}` twice, with no note and no task ids
- **THEN** two jobs are queued

#### Scenario: a plan's run

- **WHEN** a task that already has a run is started again with agent id `plan:coder`, or as a step of a plan
- **THEN** a job of its own is queued each time

### Requirement: A run the app carries marks its own tasks

For a run the app carries itself (one that is not handed to a device or to the cloud runner), the app SHALL mark the run's to-do tasks `QUEUED` when the run is asked for, move those still `QUEUED` to `[-]` at the run's first step, and, 5 seconds after the run ends, set back to `[ ]` those still `QUEUED` and those it moved to `[-]` that still read `[-]`. It SHALL hand nothing back when another run was asked for on the same blocks in the meantime.

#### Scenario: a run waiting in the app's line

- **WHEN** a run is asked for while another holds the app's one on-device slot
- **THEN** its task reads `QUEUED` at once, before any work, and goes to `[-]` once the agent picks the run up

#### Scenario: a device run

- **WHEN** a run is handed to a device or to the cloud runner
- **THEN** the app marks nothing and leaves the tasks to the server

#### Scenario: a run taken off the app's line

- **WHEN** a run waiting in the app's line is removed before it starts
- **THEN** its task is handed back

#### Scenario: a task the agent finished

- **WHEN** a run ends having set its task to `[X]`
- **THEN** the task still reads `[X]`

#### Scenario: a task the run started and left

- **WHEN** a run ends and a task the app moved to `[-]` still reads `[-]`, while another reads `[-]` because the agent set it
- **THEN** the first reads `[ ]` and the second still reads `[-]`

### Requirement: A run on a block is on every task under it

The app SHALL count as a run's tasks each targeted block that is a task and every task nested under a targeted block, each once, in note order. A run on a whole note SHALL claim nothing.

#### Scenario: a run on a list's parent

- **WHEN** a run is started on a block whose children are tasks
- **THEN** the parent, if it is a task, and every task under it are the run's tasks

### Requirement: The app reads a typed word as a status only when it is a known keyword

The app SHALL read a typed prefix as a status only when it is a bracket form (`[ ]`, `[x]`, `[X]`, `[-]`) or one of TODO, DONE, DOING, WIP, STRT, NEXT, WAITING, HOLD, BLOCKED, CANCELLED, CANCELED, QUEUED, COMMITTED, MERGED, DEPLOYED. Any other capitalised first word SHALL be read as plain text.

#### Scenario: a line that starts with an acronym

- **WHEN** a line reads "AI agents should file bugs" or "API docs are stale"
- **THEN** it is a plain line, not a task

#### Scenario: a known keyword

- **WHEN** a line reads "WAITING on review" or "[-] half done"
- **THEN** it is a task, the first with status `WAITING`

### Requirement: Assigning is offered only on a line no agent has taken

The app SHALL offer to assign a line to an agent only when the line is a task that reads to-do (`[ ]` or `TODO`), or a plain line with text. A task in any other status SHALL NOT be offered. The assign button SHALL show on a to-do task under the pointer or the caret, and on a plain line only where the caret is. It SHALL be hidden in a read-only note, while a run in this tab is going or waiting on the line, and on a line that already has agent runs, which shows its runs instead.

#### Scenario: taken and finished tasks

- **WHEN** tasks read `QUEUED`, `[-]` and a ticked checkbox
- **THEN** none is an open task and no assign action is shown on them

#### Scenario: a to-do nobody has taken

- **WHEN** a line is an unticked checkbox or is typed "TODO b"
- **THEN** it is an open task

### Requirement: The "Assign to agent" menu fits the screen and can be searched

The assign button's menu SHALL stay on the screen whatever the number of agents, and scroll. It SHALL open on the side of the button with more room. Its search box, "Search agents", SHALL keep the entries whose name holds the typed text, in any letter case, and show "No Results" when none does. On the desktop the menu SHALL take the keys as it opens: the first match is highlighted, the arrows move, Enter picks the highlighted entry and Escape closes. On a phone the search waits for a tap.

#### Scenario: more agents than fit

- **WHEN** a workspace has 40 agents and the menu is opened from any line on the screen
- **THEN** the whole menu is on the screen, and scrolling it brings up the last agent, "New agent…" and "Monitor…"

#### Scenario: searching by keyboard

- **WHEN** the menu is opened, "agent 2" is typed, and Down is pressed five times and then Enter
- **THEN** only the agents with "agent 2" in their name are listed, the sixth of them is started, and the note's text is unchanged

#### Scenario: no match

- **WHEN** a name no entry has is typed and Enter is pressed
- **THEN** the menu shows "No Results", stays open and starts nothing

### Requirement: Handing a line to another agent takes its tasks back first

When the reader picks another agent in the phone's "Agent runs on this block" dialog, the app SHALL stop the block's running runs (in this tab, or by cancelling their device job), drop runs waiting in the app's line for it, set its tasks that read `QUEUED`, `[-]`, `WIP`, `STRT` or `DOING` back to `[ ]` whoever moved them, keep every other status, and start the new agent. When a stopped run was a device job it SHALL wait 5 seconds before setting tasks back.

#### Scenario: queued, in progress and finished tasks

- **WHEN** a block's tasks read `QUEUED`, `[-]`, `[X]` and `COMMITTED` and the block is handed to another agent
- **THEN** the first two read `[ ]` and the last two are unchanged

#### Scenario: a run going somewhere this tab cannot stop

- **WHEN** a run on the block is going in the app of another tab or device, with no device job to cancel
- **THEN** the agents to hand it to are disabled and the dialog says to stop it there first
