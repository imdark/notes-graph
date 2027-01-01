# automations Specification

## Purpose
An automation is code a workspace keeps on the server and runs on one of its registered devices when a trigger fires: a schedule, a workspace event, text or a task added to a note, a webhook, another automation, or a person. Its code is kept in numbered versions, a deployment says which version runs on which device, and every run is recorded with its input, output and log. This spec covers the API under `/api/workspaces/:workspaceId/automations`, the triggers, the runs and their limits. Hooks around agent runs and webhook tokens are in `automations/agent-run-hooks`; how a runner executes the code is in `runners/cloud-agent-runner` and `workflow: runner/device-automations`.

## Requirements

### Requirement: Reading automations needs workspace read and changing them needs settings access

Every route under `/api/workspaces/:workspaceId/automations` SHALL require a signed-in user. `GET` routes SHALL require `Workspace.Read`. Routes that create, change, delete, save code, deploy, undeploy, run or check tools SHALL require `Workspace.Settings.Update`, which workspace admins and owners hold. A route that names an automation which is not in that workspace SHALL answer 404 "Automation not found".

#### Scenario: an automation of another workspace

- **WHEN** a user with access to workspace `w` reads `/api/workspaces/w/automations/<id>` and the id belongs to workspace `v`
- **THEN** the answer is 404 "Automation not found"

#### Scenario: a member without settings access

- **WHEN** a collaborator of the workspace posts to `/api/workspaces/:workspaceId/automations`
- **THEN** the request is refused and nothing is created

### Requirement: An automation is created from a name and a list of triggers

`POST /` SHALL create an automation owned by the caller from `name` (required, trimmed, cut to 200 characters; else 400 "name is required") and `triggers` (may be empty). Fields left out SHALL default to runtime `node`, `timeoutSeconds` 60, `maxRetries` 0, `enabled` true, no secrets and no required tools. With `code` in the body the first version SHALL be saved too. The answer SHALL be `{automation, version}`, `version` being `{id, number}` or null without code.

#### Scenario: created with code

- **WHEN** an admin posts `{name: "Digest", triggers: [{type: "manual"}], code: "return 1"}`
- **THEN** the answer holds the automation with runtime `node` and `timeoutSeconds` 60, and `version` with number 1

#### Scenario: no name

- **WHEN** an admin posts a body whose `name` is blank
- **THEN** the answer is 400 "name is required"

#### Scenario: blank code

- **WHEN** an admin posts a name with `code: "  "`
- **THEN** the answer is 400 "code is required"

### Requirement: A definition's description, note, secrets and switch are cleaned

On create and update the server SHALL store `description` as one paragraph (runs of white space become one space) of at most 600 characters, or null when blank; `docId` and `blockId` as text, or null when empty; `secrets` as text names with repeats dropped and only the first 50 kept; and `enabled` as a boolean. `secrets` that is not a list SHALL be refused with 400 "secrets must be a list of names".

#### Scenario: a description with line breaks

- **WHEN** a description of several lines and 2000 characters is saved
- **THEN** it is stored as one line of 600 characters

#### Scenario: more than 50 secret names

- **WHEN** an automation is saved with 60 distinct secret names
- **THEN** it is stored with the first 50 and the request is not refused

### Requirement: A definition's runtime, time limit and retries are checked

On create and update the server SHALL refuse a `runtime` other than `node`, `shell` or `actions` with 400 "runtime must be one of: node, shell, actions", a `timeoutSeconds` that is not a number of at least 1 with "timeoutSeconds must be at least 1", and a `maxRetries` that is not a number of at least 0 with "maxRetries must be 0 or more". It SHALL store `timeoutSeconds` and `maxRetries` rounded to whole numbers, and `maxRetries` capped at 5.

#### Scenario: too many retries

- **WHEN** an automation is saved with `maxRetries: 9`
- **THEN** it is stored with `maxRetries` 5

#### Scenario: an unknown runtime

- **WHEN** an automation is saved with `runtime: "python"`
- **THEN** it is refused with "runtime must be one of: node, shell, actions"

### Requirement: A run's time limit is capped by its runtime

The server SHALL cap `timeoutSeconds` at 900 seconds for a `node` automation and at 3600 seconds for a `shell` or `actions` automation, when the automation is created with a time limit, when its timeout or runtime is updated, and again when a run is sent to a device.

#### Scenario: plain code with a long limit

- **WHEN** a `node` automation whose stored limit is 45 minutes is run
- **THEN** the job carries `timeoutSeconds` 900 and `shell: false`

#### Scenario: a shell automation with a long limit

- **WHEN** a `shell` automation with a limit of 45 minutes is run
- **THEN** the job carries `timeoutSeconds` 2700 and `shell: true`

#### Scenario: an actions automation with a long limit

- **WHEN** an `actions` automation with a limit of 45 minutes is run
- **THEN** the job carries `runtime: "actions"`, `shell: true` and `timeoutSeconds` 2700

### Requirement: Triggers are a checked list of at most ten

`triggers` SHALL be a list of at most 10 items (else 400 "triggers must be a list" or "at most 10 triggers"), each of type `cron`, `interval`, `event`, `hook`, `text`, `task`, `webhook` or `manual` (else "trigger type must be cron, interval, event, hook, text, task, webhook or manual"). Each stored trigger SHALL keep only the fields its type defines. A missing list SHALL be stored as empty.

#### Scenario: a good list comes back cleaned

- **WHEN** triggers are saved as a cron `" 0 9 * * 1 "` with a time zone, `{type: "interval", minutes: "15"}`, an event with filter `{agentId: "a1", x: 1}` and `{type: "webhook", extra: true}`
- **THEN** they are stored as cron `0 9 * * 1` with its zone, interval 15, the event with filter `{agentId: "a1"}` and `{type: "webhook"}`

#### Scenario: eleven triggers

- **WHEN** a list of 11 manual triggers is saved
- **THEN** it is refused with "at most 10 triggers"

### Requirement: A schedule trigger fires at most once a minute

A `cron` trigger SHALL carry `expr`, a cron expression the server can parse (else `bad cron "<expr>": <reason>`), and may carry `tz`, an IANA zone; without one it runs in UTC. A six-field expression SHALL be refused with "a cron trigger fires at most once a minute" unless its seconds field is a single number. An `interval` trigger SHALL carry `minutes`, a number of at least 1 stored rounded (else "an interval is at least 1 minute").

#### Scenario: a cron that fires every second

- **WHEN** a trigger `{type: "cron", expr: "* * * * * *"}` is saved
- **THEN** it is refused with "a cron trigger fires at most once a minute"

#### Scenario: a six-field cron with a fixed second

- **WHEN** a trigger `{type: "cron", expr: "0 */5 * * * *"}` is saved
- **THEN** it is accepted

#### Scenario: a cron in its own zone

- **WHEN** a cron `0 9 * * *` with `tz: "America/New_York"` is saved at 2026-10-23 12:00 UTC
- **THEN** its next run is 2026-10-23 13:00 UTC

### Requirement: An event trigger names a known event and may filter it

An `event` trigger SHALL name one of `job.finished`, `run.started`, `run.failed`, `monitor.reading`, `doc.updated` (else "event must be one of ..."). Its `filter` SHALL keep only the non-empty keys `agentId`, `deviceKey`, `monitorId`, `docId` and `status`, as text. A `doc.updated` trigger without `filter.docId` SHALL be refused with "a doc.updated trigger needs a docId".

#### Scenario: an unknown event

- **WHEN** a trigger `{type: "event", event: "doc.deleted"}` is saved
- **THEN** it is refused with a message that starts "event must be one of"

#### Scenario: doc.updated with no note

- **WHEN** a trigger `{type: "event", event: "doc.updated"}` is saved
- **THEN** it is refused with "a doc.updated trigger needs a docId"

### Requirement: A text trigger is a bounded regular expression and a task trigger names its note

A `text` trigger SHALL carry `pattern`, a JavaScript regular expression of at most 500 characters that does not match empty text, optional `flags` from `i`, `m`, `s`, `u` (repeats dropped) and an optional `docId`. A `task` trigger SHALL carry the `docId` of its note. Both may carry `settleSeconds`, from 1 to 3600, stored rounded. Anything else SHALL be refused with a message that says what is wrong.

#### Scenario: a text trigger comes back cleaned

- **WHEN** `{type: "text", pattern: "todo", flags: "ii", docId: "d1", settleSeconds: "180", extra: 1}` is saved
- **THEN** it is stored as `{type: "text", pattern: "todo", flags: "i", docId: "d1", settleSeconds: 180}`

#### Scenario: text triggers that could not work

- **WHEN** a text trigger is saved with no pattern; with pattern `(`; with pattern `a*`; with flags `g`; with `settleSeconds` 0 or 7200; with a pattern of 501 characters
- **THEN** it is refused with "a text trigger needs an expression to match"; "bad expression ..."; "the expression matches empty text, so it would match every note"; "flags may be any of i, m, s and u"; "the wait is from 1 to 3600 seconds"; "an expression is at most 500 characters"

#### Scenario: a task trigger with no note

- **WHEN** `{type: "task"}` is saved
- **THEN** it is refused with "a task trigger needs the docId of its note"

### Requirement: Automations are listed and read with their deployments, versions and code

`GET /` SHALL answer `{automations}`, oldest first, each with `id`, `name`, `description`, `docId`, `blockId`, `runtime`, `requires`, `triggers`, `secrets`, `timeoutSeconds`, `maxRetries`, `enabled`, `hasWebhook`, `nextRunAt`, `lastRunAt` and `deployments` (`target`, `versionId`, `deployedAt`). `GET /:id` SHALL answer `{automation, versions, code}`: up to 50 versions newest first (`id`, `number`, `createdBy`, `createdAt`) and the latest version's code, or null. Times SHALL be epoch seconds.

#### Scenario: an automation with no code yet

- **WHEN** an automation created without code is read
- **THEN** `versions` is empty and `code` is null

### Requirement: An update changes only the fields given and books the schedule again

`PATCH /:id` SHALL change only the definition fields present in the body and answer `{automation}` with its deployments. On every update the server SHALL set `nextRunAt` to the earliest time a cron or interval trigger fires after now, or to null when the automation is disabled or has no schedule trigger.

#### Scenario: an automation is turned off

- **WHEN** an automation with an interval trigger is updated with `enabled: false`
- **THEN** its `nextRunAt` is null and the schedule no longer starts it

#### Scenario: the earliest schedule wins

- **WHEN** an automation has an interval of 60 minutes and a cron `15 10 * * *` in UTC, and is saved at 10:00:30 UTC
- **THEN** its next run is 10:15:00 UTC that day

### Requirement: Deleting an automation removes everything kept for it

`DELETE /:id` SHALL remove the automation together with its versions, deployments and runs, and answer `{deleted: true}`.

#### Scenario: an automation with runs is deleted

- **WHEN** an admin deletes an automation that has two versions, one deployment and several runs
- **THEN** the answer is `{deleted: true}`, and a later read of the automation or of its runs answers 404 "Automation not found"

### Requirement: Code is kept in numbered versions

`POST /:id/versions` with `code` SHALL save the code as the next version (numbers start at 1) and answer `{version: {id, number}}`. Saving code identical to the latest version SHALL answer that version and add none. Code that is missing, not text or blank SHALL be refused with 400 "code is required", and code over 200,000 characters with "code exceeds 200000 characters". `GET /:id/versions/:versionId` SHALL answer the version with its `code`, or 404 "Version not found".

#### Scenario: the same code saved twice

- **WHEN** `return 1` is saved, then saved again unchanged
- **THEN** both answers name version 1 and the automation has one version

#### Scenario: code over the limit

- **WHEN** code of 200,001 characters is saved
- **THEN** it is refused with "code exceeds 200000 characters"

### Requirement: A deployment points one device at one version

`POST /:id/deploy` with `target` SHALL make that device run a version of the automation: the one named by `versionId`, else the latest. The device MUST be registered in the workspace as an agent target. Each device holds one deployment per automation; deploying again replaces its version. The answer SHALL be `{deployment: {target, versionId, deployedAt}}`. `DELETE /:id/deployments/:target` SHALL remove the deployment and answer `{deleted: true}`.

#### Scenario: no target

- **WHEN** a deploy is posted without `target`
- **THEN** it is refused with 400 "target is required"

#### Scenario: an unknown device, and one closed to code

- **WHEN** a deploy names `ghost`, which is not a device of the workspace; or `nas`, registered without agent execution
- **THEN** it is refused with "No device 'ghost' in this workspace"; or "Device 'nas' doesn't allow running code. Re-register it with agent execution allowed."

#### Scenario: nothing to deploy

- **WHEN** an automation with no saved code is deployed, or a deploy names a `versionId` that is not a version of this automation
- **THEN** it is refused with "Save some code before deploying"

### Requirement: Run now starts a manual run of the deployed version

`POST /:id/run` SHALL queue a run of the version deployed to `target`, or to the automation's oldest deployment when no target is given, with the body's `input` (any JSON, or null) and a trigger `{type: "manual", by: <user id>}`, and answer `{run}`. It SHALL refuse with 400 `"<name>" isn't deployed to <target>` or `"<name>" isn't deployed anywhere yet` when there is no such deployment. Run now SHALL NOT check whether the automation is enabled.

#### Scenario: nothing is deployed

- **WHEN** Run now is used on an automation with no deployment
- **THEN** it is refused with a message that says it isn't deployed anywhere yet, and no run is recorded

#### Scenario: a manual run

- **WHEN** an automation deployed to `mac` is run with input `{x: 1}`
- **THEN** a run is recorded for target `mac` and a job is queued on `mac` carrying the input `{x: 1}`

### Requirement: A run is sent to its device as an automation job

For each run the server SHALL record a run (`queued`, attempt 1) and queue a job of kind `automation` on the deployment's device, as the automation's creator, whose payload holds `automationId`, `runId`, `versionId`, `code`, `input`, `timeoutSeconds`, the `secrets` names, `runtime`, and `shell` (true for `shell` and `actions`). It SHALL then set the automation's `lastRunAt` and the run's `jobId`. When the job cannot be queued, the run SHALL be marked `failed` with the reason and the caller told.

#### Scenario: a run goes out with its code and secret names

- **WHEN** an automation with code `return 1`, a 30 second limit and the secret name `API_KEY`, deployed to `mac`, is run with input `{x: 1}`
- **THEN** the job on `mac` carries code `return 1`, input `{x: 1}`, `timeoutSeconds` 30 and secrets `["API_KEY"]`

#### Scenario: the device refuses the job

- **WHEN** queuing the job fails with "device is offline"
- **THEN** the run is `failed` with error "device is offline"

### Requirement: An automation's job is named after the automation

The job queued for a run SHALL carry the automation's id as `agentId`, its name as `title` and, cut to 200 characters, as `agentName`, the instructions `Run automation "<name>"` and an empty context.

#### Scenario: the job of an automation called Nightly

- **WHEN** a run of the automation `Nightly` is queued
- **THEN** its job has the title `Nightly` and the instructions `Run automation "Nightly"`

### Requirement: A run goes only to a device that takes its creator's code

When a run is started, the server SHALL refuse to queue its job if the deployment's device is no longer registered ("No device '<key>' in this workspace"), is not an agent target ("Device '<key>' is not an agent target. Re-register it with agent execution allowed."), or is admin-only while the automation's creator is not a server admin ("Only a server admin can run agents on '<device name>'."). The run SHALL be kept as `failed` with that message. Who pressed Run SHALL NOT matter.

#### Scenario: an admin-only device and a creator who is not a server admin

- **WHEN** an automation made by `member-1`, who is not a server admin, is run on the admin-only device `prod host`
- **THEN** no job is made and the refusal says "Only a server admin can run agents on 'prod host'."

### Requirement: A run's input is at most 256 KiB

The server SHALL refuse to start a run whose input, as JSON text, is larger than 262,144 bytes, with 400 "input exceeds 262144 bytes". No run SHALL be recorded for it. Missing input SHALL be stored as null.

#### Scenario: a large input

- **WHEN** Run now is posted with an input of 300 KiB
- **THEN** it is refused with "input exceeds 262144 bytes"

### Requirement: A run follows its job to an end

When the job is claimed the run SHALL become `running`. When the job ends the run SHALL become `succeeded` (job `done`), `cancelled` (job `cancelled`), `timed_out` (job `error` whose error starts "timed out", in any case) or `failed` (any other end), and SHALL keep the job's error, its result as `output` (parsed when it is JSON, else as text, null when empty) and the last 100,000 characters of the job's transcript as `logs`. The access token made for the run SHALL be revoked.

#### Scenario: a finished job lands on its run

- **WHEN** the job of a run ends `done` with result `{"count":3}` and transcript "hello"
- **THEN** the run is `succeeded` with output `{count: 3}` and logs "hello"

#### Scenario: job ends and their run statuses

- **WHEN** a job ends `done`; `error` with "boom"; `error` with "Timed out after 30s"; `cancelled`
- **THEN** the run is `succeeded`; `failed`; `timed_out`; `cancelled`

#### Scenario: a result that is not JSON

- **WHEN** a job ends with the result `plain`, and another with `[1,2]`
- **THEN** the outputs are the text "plain" and the list `[1, 2]`

#### Scenario: the run's token

- **WHEN** a run whose job was claimed with a token named `automation:<automation id>:<run id>` ends
- **THEN** the creator's token of that name is revoked

### Requirement: A failed run is tried again while attempts remain

When a run ends `failed` or `timed_out`, its automation is still enabled and the run's attempt number is not above `maxRetries`, the server SHALL queue a new run with the same trigger, input and target and the next attempt number. Runs that check, install or update tools SHALL never be retried.

#### Scenario: an automation turned off before its run failed

- **WHEN** a run of an automation with `maxRetries: 1` fails after the automation was disabled
- **THEN** nothing more is queued

#### Scenario: one retry allowed

- **WHEN** attempt 1 of an automation with `maxRetries: 1` ends in an error "boom"
- **THEN** a second run is queued with attempt 2

#### Scenario: a failed install

- **WHEN** an install run of an automation with `maxRetries: 2` ends in an error
- **THEN** nothing more is queued

### Requirement: A retry waits 1, 5, then 15 minutes

No runner SHALL get a retry until 1 minute after the first attempt failed, 5 minutes after the second, and 15 minutes after the third and each later one. The retry SHALL run the version deployed to its target when it was queued, not one deployed during the wait.

#### Scenario: every attempt fails

- **WHEN** an automation with `maxRetries: 5` fails on each attempt
- **THEN** its retries wait 1, 5, 15, 15 and 15 minutes, and nothing is queued after the sixth attempt

### Requirement: A waiting retry is called off with its automation

When an automation is turned off, deleted or undeployed from a target, the server SHALL cancel its retries that have not started (on that target, when undeployed). Each such run SHALL end `cancelled` with the error "The automation was turned off or undeployed before this retry"; a deleted automation's runs are deleted with it. Any other edit SHALL leave a waiting retry in place.

#### Scenario: turned off during the wait

- **WHEN** an automation is disabled while its attempt 2 waits
- **THEN** attempt 2 is `cancelled` and no runner gets it

#### Scenario: renamed during the wait

- **WHEN** an automation is renamed while its attempt 2 waits
- **THEN** attempt 2 runs once its wait is over

### Requirement: Runs are listed newest first and only the newest are kept

`GET /:id/runs` SHALL answer the 100 newest runs, each with `id`, `versionId`, `target`, `trigger`, `status`, `attempt`, `output`, `error`, `jobId`, `createdAt`, `startedAt` and `finishedAt`. `GET /:id/runs/:runId` SHALL answer one run with its `input` and `logs` as well, or 404 "Run not found". The server SHALL keep the 200 newest runs of an automation and drop older ones as new runs start.

#### Scenario: a run that is not there

- **WHEN** a run id that the automation does not have is read
- **THEN** the answer is 404 "Run not found"

### Requirement: Schedules are started by a poll every minute

At the start of every minute the server SHALL take up to 200 enabled automations whose `nextRunAt` has passed, earliest first, and for each first set `nextRunAt` to its next schedule time after the poll and then start a run whose trigger is `{type}`, the type of its first cron or interval trigger. A run that cannot start (nothing deployed, say) SHALL be logged and SHALL NOT stop the others. An interval's next time SHALL be counted from the poll that started it, not from when it was due.

#### Scenario: an interval is due

- **WHEN** the poll at 10:01:00 finds an enabled automation with `{type: "interval", minutes: 5}` that was due at 10:00:30
- **THEN** its `nextRunAt` becomes 10:06:00 and a run with trigger `{type: "interval"}` is queued

#### Scenario: a due automation with nothing deployed

- **WHEN** a due automation has no deployment
- **THEN** its `nextRunAt` still moves on, no run is recorded, and the other due automations start

### Requirement: A workspace event starts the automations that listen for it

When an agent job is claimed (`run.started`), ends (`job.finished`, and `run.failed` too when it ended in an error), a monitor takes a reading (`monitor.reading`) or a note changes (`doc.updated`), the server SHALL start one run of each enabled automation of that workspace with an event trigger for it whose every filter field equals the event's. The run's trigger SHALL be `{type: "event", event}` and its input the event's fields with `event` added. Automation jobs SHALL NOT raise these events.

#### Scenario: an agent's run ends

- **WHEN** an automation listens for `job.finished` with filter `{agentId: "ag"}` and a run of agent `ag` ends `done`, then a run of agent `other` ends
- **THEN** one run is queued, with trigger `{type: "event", event: "job.finished"}`

#### Scenario: a filter field differs

- **WHEN** triggers listen for `job.finished` of agent `a1` and for `monitor.reading`, and the events are `job.finished` of `a2`, a reading of monitor `m`, and `run.failed` of `a1`
- **THEN** only the monitor reading starts a run

### Requirement: Each event offers fixed fields to filter on

A filter SHALL be compared with these fields only: `agentId` and `deviceKey` for `run.started`; `agentId`, `deviceKey` and `status` (`done`, `error` or `cancelled`) for `job.finished` and `run.failed`; `monitorId` for `monitor.reading`; `docId` for `doc.updated`. A trigger whose filter names a field its event does not offer SHALL never start a run.

#### Scenario: a status filter on run.started

- **WHEN** a trigger listens for `run.started` with filter `{status: "done"}` and an agent job is claimed
- **THEN** no run starts

#### Scenario: only runs that were cancelled

- **WHEN** a trigger listens for `job.finished` with filter `{status: "cancelled"}`, and one agent run ends `done` and another `cancelled`
- **THEN** one run starts, for the cancelled one

### Requirement: A changing note starts an automation at most once a minute

The server SHALL NOT start a run for a `doc.updated` event when the automation's `lastRunAt` is less than 60 seconds old, whatever started that last run.

#### Scenario: two changes close together

- **WHEN** note `d1` changes 30 seconds after the automation watching it last ran
- **THEN** no run is queued

#### Scenario: another note changes

- **WHEN** an automation watches `d1` and note `d2` changes, then `d1` changes
- **THEN** only the change to `d1` queues a run

### Requirement: Text added to a note starts a run once it has settled

When the server stores a new snapshot of a note, it SHALL search the note with each enabled `text` trigger of the workspace that names that note or no note. A match that was not in the note before SHALL start a run once `settleSeconds` (3 by default) have passed, if it is still in the note, the automation is enabled and the trigger is unchanged. The run's input SHALL be `{trigger: "text", pattern, docId, blockId, blockIds, text, match, groups}`.

#### Scenario: a link is added

- **WHEN** a block `a` of note `doc` gains "see https://youtu.be/abcdef1" and the trigger matches YouTube links with one capture group
- **THEN** after 3 seconds a run starts with `match` "https://youtu.be/abcdef1", `blockId` "a", `blockIds` ["a"], the block's text and `groups` ["abcdef1"], and the run's trigger is recorded as `{type: "text", docId: "doc", blockId: "a", match: "https://youtu.be/abcdef1"}`

#### Scenario: a match taken out again

- **WHEN** a trigger with `settleSeconds: 180` matches a link, and the block is changed to "changed my mind" before the wait ends
- **THEN** no run starts

#### Scenario: typing on the way to a match

- **WHEN** a trigger matches `#\w+` and a block reads "#ur" and then "#urgent" before the first wait ends
- **THEN** one run starts, for "#urgent"

#### Scenario: the automation is turned off while a match waits

- **WHEN** an automation is disabled before a match's wait ends
- **THEN** no run starts

### Requirement: A text match that had its run starts no other in that note

The server SHALL treat as already present the matches it saw at its last look at the note, or on its first look since starting, the matches in the note's last kept history version. It SHALL NOT start a run for a match that already has a run of that automation for that note on record. What is searched is each block's text, the addresses its text links to and a link block's address, up to 20,000 characters a block and 200 matches a note.

#### Scenario: what an old note already held

- **WHEN** a note whose history holds one link gains a second link
- **THEN** a run starts for the second link only

#### Scenario: after a restart

- **WHEN** nothing is remembered about a note, it has no history, and its match already has a run on record
- **THEN** no run starts

#### Scenario: other edits to the note

- **WHEN** a match has had its run and other blocks of the note are edited
- **THEN** no second run starts

### Requirement: Text searches and waiting matches are bounded

The search of one note with one trigger SHALL be cut off after 150 milliseconds and start nothing. The server SHALL follow at most 10 new matches or tasks of one trigger in one snapshot of a note, and at most 500 waiting matches and tasks at once over all notes; the rest SHALL be left and logged. It SHALL remember the last matches of at most 5000 note and trigger pairs. Waiting matches SHALL NOT survive a server restart.

#### Scenario: an expression that never finishes

- **WHEN** a note is searched with an expression that backtracks without end
- **THEN** the search is cut off and no match is followed

### Requirement: A task added to a note starts one run once its words stop changing

For a `task` trigger the server SHALL follow each open task of its note (an unticked checkbox, `[ ]` or `TODO`, with some text) that was not there before. Once the task has gone `settleSeconds` (30 by default) with its text unchanged and is still open, it SHALL start a run with input `{trigger: "task", docId, blockId, blockIds, text}`. A task whose text changed SHALL wait again. A task with a run of that automation on record SHALL start no other. Several task triggers on one note count as one.

#### Scenario: a task is added

- **WHEN** an unticked checkbox "cache the weather" is added as block `a` of the watched note
- **THEN** after 30 seconds a run starts with input `{trigger: "task", docId: "doc", blockId: "a", blockIds: ["a"], text: "cache the weather"}`

#### Scenario: a task still being written

- **WHEN** a trigger with `settleSeconds: 5` sees the task read "cache" and then "cache the weather"
- **THEN** the first wait is called off and one run starts, with text "cache the weather"

#### Scenario: a task ticked, deleted or taken while it waits

- **WHEN** a waiting task is ticked, deleted, or given the status `[-]`
- **THEN** no run starts

#### Scenario: a task reworded after its run

- **WHEN** a task that had its run is reworded
- **THEN** no second run starts

#### Scenario: the tasks an old note already had

- **WHEN** a note whose history holds the task `old` gains the task `fresh`
- **THEN** a run starts for `fresh` only

### Requirement: One automation's run can start another, without cycles

`POST /:id/run` with `caller: {automationId, runId}` SHALL start the run with trigger `{type: "call", callerAutomationId, callerRunId, chain}`, `chain` listing the automations from the first caller to this one. It SHALL refuse when `caller` lacks an id, the calling run is not a run of this workspace ("The calling run was not found"), it is not `queued` or `running` ("The calling run has already ended"), the called automation is already in the chain, or the chain would pass 5 automations.

#### Scenario: a first call

- **WHEN** a running run `r1` of automation `a1`, started by cron, calls `a2`
- **THEN** the new run's trigger is `{type: "call", callerAutomationId: "a1", callerRunId: "r1", chain: ["a1", "a2"]}`

#### Scenario: a cycle

- **WHEN** a run whose chain is `["a1", "a2"]` calls `a1`, or a run of `a1` calls `a1`
- **THEN** the call is refused with "An automation in this chain of calls is already running it: a cycle"

#### Scenario: a chain too long

- **WHEN** a run whose chain already holds 5 automations calls another
- **THEN** the call is refused with "A chain of calls may hold at most 5 automations"

#### Scenario: a caller with no run id

- **WHEN** Run now is posted with `caller: {automationId: "a1"}`
- **THEN** it is refused with "caller needs automationId and runId"

### Requirement: The tools a shell automation needs are a checked list

`requires` SHALL be a list of at most 30 items, each a command name or `{command, install?, update?}` (else 400 "requires must be a list of {command, install?, update?}" or "requires may name at most 30 commands"). A name MUST be 1 to 64 letters, digits and `. _ + -`, starting with a letter or digit. `install` and `update` MUST each be one line of at most 500 characters. A command named twice SHALL be kept once. A stored list that cannot be read SHALL count as empty.

#### Scenario: a name that is not a command

- **WHEN** `requires` holds a command named `yt-dlp; rm -rf ~`, `$(id)`, `a b` or `-rf`
- **THEN** it is refused with a message that says it is not a command name

#### Scenario: names and objects, once each

- **WHEN** `requires` is `["ffmpeg", {command: " yt-dlp ", install: " brew install yt-dlp "}, {command: "ffmpeg", install: "ignored: already listed"}]`
- **THEN** it is stored as `[{command: "ffmpeg"}, {command: "yt-dlp", install: "brew install yt-dlp"}]`

### Requirement: A shell automation's run checks its tools first

For a `shell` automation with a non-empty `requires`, the code sent to the device SHALL be its code with a check in front, on the same line, that looks for each command with `command -v` (with `/opt/homebrew/bin` and `/usr/local/bin` added to `PATH`) and, when any is missing, throws "Missing on this device: ", each missing command with its install command in brackets, and where to install them. For `node` and `actions` automations the list SHALL be ignored.

#### Scenario: a shell automation with a tool it needs

- **WHEN** a `shell` automation with code `return 1` that requires `yt-dlp` is run
- **THEN** the code sent ends with `return 1`, contains `command -v` and is one line

#### Scenario: a node automation with a list

- **WHEN** a `node` automation with the same list is run
- **THEN** the code sent is `return 1`

#### Scenario: a tool is missing

- **WHEN** the device lacks `ffmpeg`, which has the install command `brew install ffmpeg`
- **THEN** the run fails with an error that starts "Missing on this device: ffmpeg (brew install ffmpeg)"

### Requirement: Tools are checked, installed or updated by a run of their own

`POST /:id/tools` SHALL start a run, on `target` if given, of other code than the automation's: a check (trigger `check`, 60 seconds, output `{missing, found}`); with `install: true` an install of each missing tool that has an install command (trigger `install`, 1800 seconds, output `{installed, missing, failed}`); or with `update: true` an update of each present tool that has an update command (trigger `update`, 1800 seconds, output `{updated, failed, missing}`). They leave `lastRunAt` alone.

#### Scenario: a check run

- **WHEN** a user `u2` checks the tools of a `shell` automation on `mac`
- **THEN** a run with trigger `{type: "check", by: "u2"}` is queued with a 60 second limit, its code does not include the automation's own, and `lastRunAt` is unchanged

#### Scenario: both install and update are asked for

- **WHEN** the body is `{install: true, update: true}`
- **THEN** the run is an update run

#### Scenario: one failing install does not stop the next

- **WHEN** two tools are missing and the first one's install command fails
- **THEN** the second is still installed, and the output lists the first under `failed` and `missing`

#### Scenario: nothing to check, or nothing to update

- **WHEN** tools are checked on a `node` automation; on a `shell` automation with no list; or updated where no tool has an update command
- **THEN** the request is refused with "Only an automation written in JavaScript with sh has tools to check"; `"<name>" lists no tools it needs`; `None of the tools "<name>" needs has an update command`

### Requirement: An automation saved without a description gets one from an agent run

When code is saved at creation, or a save answers version 1, and the automation has no description, the server SHALL queue an agent run on the device `cloud`, as the automation's creator, with model `describe-automation`, title `Describe "<name>"`, at most 4 steps, and the code (cut after 30,000 characters) in its context. The run is told to save what it writes with the MCP tool `set_automation_description`. When the run cannot be queued the automation SHALL still be saved, with no description.

#### Scenario: made without a description

- **WHEN** an automation is created with code and no description in a workspace that has a `cloud` device
- **THEN** an agent run titled `Describe "<name>"` is queued on `cloud` as its creator

#### Scenario: a description is already there, or there is no code

- **WHEN** an automation with a description gets its first code, or one is created without code
- **THEN** no agent run is queued

#### Scenario: nowhere to run it

- **WHEN** the workspace has no `cloud` device
- **THEN** the automation is saved and its description stays empty

### Requirement: The server offers templates to start from

`GET /templates` SHALL answer `{templates}`, a fixed list built into the server, each with `id`, `name`, `description`, `triggers` and `code`, and where it applies `runtime`, `requires` and `timeoutSeconds`. Reading it needs `Workspace.Read`. Saving a template makes an ordinary automation; a later change to the template SHALL NOT change automations already saved from it.

#### Scenario: the list is read

- **WHEN** a member reads `/templates`
- **THEN** the list includes `title-untitled-notes` with the trigger `{type: "cron", expr: "0 3 * * *"}` and `youtube-transcripts` with runtime `shell`

#### Scenario: the templates on offer

- **WHEN** the list is read
- **THEN** its ids are, in order, `title-untitled-notes`, `learn-from-runs`, `living-answers`, `interview-events`, `preseed-discover`, `youtube-transcripts`, `go-board-from-media`, `whatsapp-chats`, `fail-tasks-on-error` and `require-instructions`

### Requirement: The learn template lists repeated mistakes by the time they cost

The `learn-from-runs` template SHALL list at most 10 findings, sorted by time lost, then by runs, then by count, each with its time lost. Time lost SHALL come from the stamps in a run's log and the times of its questions, count calls made side by side once, and count one call or wait for 15 minutes at most.

#### Scenario: a slow mistake in one run, a quick one in four

- **WHEN** one run failed the same way three times at 2 minutes each, and four runs each hit another error for 3 seconds
- **THEN** the first is listed first with "6 min", and the second after it with "12 s"

#### Scenario: no times to go by

- **WHEN** a finding was seen only in conversation notes, which carry no times
- **THEN** it is listed after the timed ones and says its time lost was not measured

### Requirement: The learn template reports invented names and calls resent unchanged

Beside stuck runs, recurring errors, repeated questions and rereads, the `learn-from-runs` template SHALL report a name that does not exist (a tool, option, argument or method) called 2 or more times, and one call failing 2 or more times in a run with nothing changed in between.

#### Scenario: a failing call sent again

- **WHEN** a call fails, and the same call fails again after nothing, or after only a file read
- **THEN** it is reported as a repeated failure; after an edit, a successful command or a question to the person in between, it is not

#### Scenario: an option that does not exist

- **WHEN** two runs give a command `--fast` and it answers that there is no such option
- **THEN** one finding names `--fast`, and the same failures are not reported again as another kind

#### Scenario: an error one run got stuck on and others met once

- **WHEN** one run fails the same way 3 times and three more runs fail that way once
- **THEN** one stuck finding covers all four runs, in its text, its confidence and its time lost

### Requirement: The learn template reports runs that keep failing

The `learn-from-runs` template SHALL report "failed runs" when 3 or more runs ended with the same error and they are at least 5% of the finished runs of the agents they belong to. It SHALL read every agent run that ended in the last 14 days, and SHALL leave out runs of a plain command.

#### Scenario: an error that ends one run in ten

- **WHEN** 3 of an agent's 30 runs ended with the same error
- **THEN** a finding says so with both numbers

#### Scenario: too few or too rare

- **WHEN** an error ended 2 runs, or 3 runs of 100
- **THEN** no "failed runs" finding is made

### Requirement: The learn template sets infrastructure failures aside first

Before counting anything, the `learn-from-runs` template SHALL set aside failures of the infrastructure: no API credit, a usage or rate limit, an overloaded or unreachable server, a dropped connection. They SHALL count towards no finding and no rate, and the note SHALL say how many runs and calls were set aside and why. A request the server refused with another 4xx status SHALL still be counted.

#### Scenario: rate limits in several runs

- **WHEN** three runs each fail a call with "HTTP Error 429"
- **THEN** no finding is made of it, and the note counts 3 failed calls under "rate limit"

#### Scenario: a refused request

- **WHEN** three runs each fail a call with "HTTP Error 400: Bad Request"
- **THEN** it is reported as a recurring error

### Requirement: The learn template does not file what is already written

Before filing a finding, the `learn-from-runs` template SHALL look for it in the "Agent rules" note, the notes linked from "Agent lessons" and the open tasks of the last 30 daily notes. One it finds SHALL be listed under "Already written down" with where it is, not as a to-do. A note that cannot be read SHALL be skipped. An id SHALL stay the same when a finding's counts change.

#### Scenario: what counts as written

- **WHEN** a line has the finding's id, the name it is about, 3 or more words of the error in a row in quotes, or three quarters of the error's telling words in one sentence
- **THEN** the finding is already written there

#### Scenario: a rule has it

- **WHEN** a bullet in "Agent rules" has the finding's id
- **THEN** the finding is under "Already written down", naming Agent rules, and takes none of the 10 places

#### Scenario: the task is done

- **WHEN** the only task with the finding is ticked, or starts with DONE or MERGED
- **THEN** the finding is filed again

### Requirement: The Automations page lets only owners and admins change things

The app's Automations page SHALL show every member who can read the workspace the automations with their triggers, devices and runs. Only workspace owners and admins SHALL get "New automation" (blank or from a template), "Run now" (disabled while nothing is deployed), "Edit" and the More menu; others SHALL be told "Only workspace owners and admins can add or change them." In a local workspace the page SHALL say that automations run on the server and offer none.

#### Scenario: a member who is not an admin

- **WHEN** a collaborator opens the Automations page
- **THEN** the automations and their runs are listed, with no "New automation", "Run now" or "Edit"

### Requirement: The app checks a shell automation's tools and asks before installing

With the flag `enable_automation_tools` on, the Automations page SHALL check a `shell` automation's tools on its first device after each save, silent when all are there, and SHALL offer "Check tools on <device>" and, when a tool has an update command, "Update tools on <device>" in the More menu. With tools missing it SHALL ask "Install <names> on <device>?", showing the install commands, before it installs; when none has an install command it SHALL only report "<device> is missing <names>".

#### Scenario: one tool can be installed and one cannot

- **WHEN** a check finds two tools missing, one with an install command and one without
- **THEN** the question names the first to install, shows its install command, and says the other has no install command and is to be installed on the device

#### Scenario: nothing it can install

- **WHEN** every missing tool lacks an install command
- **THEN** no question is asked and the page reports what the device is missing

### Requirement: The app offers runnable automations beside the agents

With the flag `enable_automation_hand_off` on, the app SHALL offer each automation that is enabled, deployed, and has no trigger or one that is neither a hook nor an event, in the Cmd/Ctrl+K palette of an open note as "Run automation: <name>", in a line's assign menu and in the capture page's hand-off list. Choosing one SHALL make a manual run with input `{source, docId, blockIds, text}`, `source` being `palette`, `line` or `capture`, plus `url`, the first http(s) link in the text, if any.

#### Scenario: which automations are offered

- **WHEN** automations are: on and deployed with a manual trigger; on and deployed with no trigger; off; not deployed; on and deployed with only hook and event triggers
- **THEN** the first two are offered and the others are not

#### Scenario: a line with a link

- **WHEN** an automation is picked on a line whose text holds a link
- **THEN** its input has `source: "line"`, the note's id, that block's id, the text and `url` set to the link

#### Scenario: the flag is off

- **WHEN** the capture page's hand-off list is opened with `enable_automation_hand_off` off
- **THEN** it lists the agents alone

### Requirement: The app offers Fix it on a run that failed

With the flag `enable_automation_run_fix` on, the Automations page SHALL show workspace owners and admins a "Fix it" button on runs that are `failed` or `timed_out`. The failure handed to the Fix it agent SHALL be titled `Automation "<name>" <failed|timed out> on <device> (<time>)`, target the device the run was on, and carry the run's error (cut to 1500 characters), its input (600), the last 40 lines of its log (300 each) and the automation's code (8000).

#### Scenario: which runs get the button

- **WHEN** runs are `failed`, `timed_out`, `succeeded` and `cancelled`
- **THEN** only the first two offer Fix it

#### Scenario: the same run from the list and read in full

- **WHEN** a failure is built from the runs list, and again from the run read with its log and input
- **THEN** both have the same title
