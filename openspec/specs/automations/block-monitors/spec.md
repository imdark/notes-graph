# block-monitors Specification

## Purpose
A monitor keeps one block of a note up to date with a value it reads on a schedule: from a web page or API, from a command on a device, from an automation's output, or from an agent run. Each run leaves a reading, the block is rewritten with the value, and a condition decides whether the person who made the monitor is alerted. This spec covers the API under `/api/workspaces/:workspaceId/monitors`, how each kind of monitor gets its value, page-change checks, alerts and the limits. Charts of readings inside a note are in `notes/dashboards`.

## Requirements

### Requirement: A monitor belongs to the person who made it

`GET /api/workspaces/:workspaceId/monitors` SHALL need `Workspace.Read` and answer `{monitors}` with only the caller's own monitors in that workspace, oldest first. Every route that names a monitor SHALL answer 404 "No such monitor" for one that is not in the workspace or was made by someone else. Creating, updating and running a monitor SHALL need `Doc.Update` on the note it writes into. Reading its readings and runs and deleting it SHALL need only that the caller made it.

#### Scenario: the maker lost access to the note

- **WHEN** the maker of a monitor, who can no longer edit its note, reads its readings, posts to its `/run`, and deletes it
- **THEN** the readings are answered, the run is refused, and the monitor is deleted

#### Scenario: another person's monitor

- **WHEN** a member reads the readings of a monitor another member made
- **THEN** the answer is 404 "No such monitor"

#### Scenario: no edit access to the note

- **WHEN** a person who can read but not edit a note creates a monitor on one of its blocks
- **THEN** the request is refused and no monitor is made

### Requirement: A monitor that runs elsewhere needs the right to change the workspace's settings

Creating, updating and running a command check, an automation check or an agent monitor SHALL also need `Workspace.Settings.Update`, and answer 403 without it. An update SHALL be judged by what the monitor becomes. The right SHALL be asked of the maker again at each run, and a run without it SHALL fail and start nothing. An update that only sets `enabled: false` SHALL NOT need it. A URL check SHALL NOT need it.

#### Scenario: a member

- **WHEN** a member who can edit the note creates a command check, an automation check and an agent monitor, then a URL check
- **THEN** the first three are answered 403 and not saved, and the URL check is saved

#### Scenario: a URL check is turned into a command check

- **WHEN** a member updates their URL check to source `command`
- **THEN** the answer is 403 and it stays a URL check

#### Scenario: a maker who is no longer an admin

- **WHEN** an admin makes a command check, becomes a member, and the check comes due
- **THEN** the run fails with an error that names the missing right, and no job is queued

#### Scenario: that maker stops it

- **WHEN** that maker updates the check with only `enabled: false`, then deletes it
- **THEN** both succeed

### Requirement: A monitor is created from a definition and read at once

`POST /` SHALL need `name` (trimmed, cut to 200 characters), `docId`, `blockId`, `kind` and `intervalMinutes`, answering 400 "<field> is required" for one that is missing, and take `source`, `deviceKey`, `spec`, `condition` (default `{type: "change"}`), `alerts` (`inApp`, `push`, `email`; all off by default) and `enabled`. It SHALL queue the first run straight away and answer `{monitor}` as it was saved, before that run.

#### Scenario: no interval

- **WHEN** a monitor is posted without `intervalMinutes`
- **THEN** the answer is 400 "intervalMinutes is required"

#### Scenario: a blank name

- **WHEN** a monitor is posted with `name: "  "`
- **THEN** the answer is 400 "name is required"

#### Scenario: created switched off

- **WHEN** a monitor is posted with `enabled: false`
- **THEN** it still runs once straight away, and the poll does not run it again

### Requirement: A monitor's record says its setup and its last result

A monitor in an answer SHALL carry `id`, `name`, `docId`, `blockId`, `kind`, `source`, `deviceKey`, `spec`, `intervalMinutes`, `condition`, `alerts`, `enabled`, `nextRunAt`, `lastRunAt`, `lastValue`, `lastError` and `pending`. Times SHALL be epoch seconds, and `pending` SHALL be true while the monitor waits on a job. The failure count, the number an agent reported and a page-change check's baseline SHALL NOT be in it.

#### Scenario: a command check that queued its job

- **WHEN** a command check that has queued a job and has no reading yet is listed
- **THEN** its record has `pending: true`, `lastValue: null` and `lastError: null`

### Requirement: A definition is checked before it is saved

On create and update the server SHALL refuse with 400: a `kind` other than `check` or `agent`; an interval that is not a whole number of at least 5 minutes for a check and 60 for an agent ("A check runs at most every 5 minutes"); a check whose `source` is not `url` (needs `spec.url` starting http:// or https://), `command` (needs `spec.command` and a device) or `automation` (needs `spec.automationId`); and an agent monitor without `spec.instructions` or a device.

#### Scenario: checks that run too often, or lack what they need

- **WHEN** a URL check has an interval of 1 minute; a URL check has no URL; an agent monitor has an interval of 30 minutes
- **THEN** each is refused

#### Scenario: an agent monitor every hour

- **WHEN** an agent monitor with instructions, a device and an interval of 60 minutes is saved
- **THEN** it is accepted

#### Scenario: an automation check with no automation

- **WHEN** a check with source `automation` and an empty `spec` is saved
- **THEN** it is refused with "An automation check needs an automation"

#### Scenario: what each refusal says

- **WHEN** a monitor is saved with kind `watch`; a check every 1 minute; an agent monitor every 30 minutes; a URL check with no URL; a command check with no command, or no device; a check with source `ftp`; an agent monitor with no instructions, or no device
- **THEN** the answers are "kind must be 'check' or 'agent'"; "A check runs at most every 5 minutes"; "A agent runs at most every 60 minutes"; "A URL check needs an http(s):// URL"; "A command check needs a command", "A command check needs a device"; "A check's source must be 'url', 'command' or 'automation'"; "An agent monitor needs instructions", "An agent monitor needs a device"

### Requirement: A check names how its value is extracted

A check's `spec.extract.type` SHALL be `number`, `regex`, `jsonpath`, `text` or `diff`, else 400 "extract.type must be number, regex, jsonpath, text or diff". `regex` and `jsonpath` MUST carry a `pattern` ("A regex extractor needs a pattern"). `diff`, a page-change check, MUST have the source `url` ("A page-change check needs a URL"). A check with no `extract` SHALL be saved as it is: a URL check then reads a `number`, and a command or automation check reads its result as `text`.

#### Scenario: a command check with no extractor

- **WHEN** a command check saved without `spec.extract` gets the result "count 42"
- **THEN** the value is "count 42", not `42`

#### Scenario: a page-change check on a command

- **WHEN** a check with source `command` and `extract.type: "diff"` is saved
- **THEN** it is refused with "A page-change check needs a URL"

### Requirement: A monitor is updated, resumed and deleted by its maker

`PATCH /:id` SHALL change only the fields given, check the result as a whole, and answer `{monitor}`. A `spec` given SHALL replace the stored one whole. Setting `enabled: true` on a monitor that was off SHALL clear its failure count and make it due now; no other change SHALL move `nextRunAt`. `DELETE /:id` SHALL remove the monitor with its readings and answer `{deleted: true}`.

#### Scenario: a paused monitor is turned back on

- **WHEN** a monitor that paused itself is updated with `enabled: true`
- **THEN** its failure count is 0 and it is due at once

#### Scenario: the interval is shortened

- **WHEN** a check that runs every 60 minutes and is next due in 50 is updated to every 5 minutes
- **THEN** it is still next due in 50 minutes, and runs every 5 after that

### Requirement: Due monitors are run by a poll every minute

Every minute the server SHALL queue a run for up to 200 enabled monitors whose `nextRunAt` has passed, oldest first. `POST /:id/run` SHALL queue one too and answer `{queued: true}`. A monitor already queued SHALL NOT be queued twice. A run SHALL first set `nextRunAt` to now plus the monitor's interval, so a slow or failing run never runs back to back.

#### Scenario: run now

- **WHEN** the maker of a monitor posts to its `/run`
- **THEN** the answer is `{queued: true}` and the monitor runs once

#### Scenario: run now on a monitor that is off

- **WHEN** the maker posts to the `/run` of a monitor that paused itself
- **THEN** it runs once and stays off

### Requirement: A URL check fetches the page on the server

A check with source `url` SHALL fetch `spec.url` from the server through its guard against server-side request forgery, with a browser-like `user-agent` naming `NotesGraphMonitor/1.0` and a 20 second limit. A URL that does not start http:// or https:// SHALL fail the run with "The URL must start with http(s)://", an answer outside 2xx with "<url> answered <status>", and a response over 5 MiB as too large.

#### Scenario: a URL that is not one

- **WHEN** a URL check whose URL is "not a url" runs
- **THEN** the run fails with an error that mentions http

### Requirement: A number is read from a page or output by fixed rules

The `number` extractor SHALL take, in order: a JSON-LD or microdata `"price"` value, the first amount after `$`, `€`, `£` or `¥` in the visible text, then the first number. Thousands separators SHALL be dropped and a leading minus kept. On a web page a bare year from 1900 to 2099 SHALL be skipped; in plain output it is taken. With no number the run SHALL fail with "No number found in the response".

#### Scenario: a shop page

- **WHEN** a page says "Save $50 today!" and carries JSON-LD with `"price":"1,899.99"`
- **THEN** the value is `1899.99`

#### Scenario: command output

- **WHEN** the output is "rows: 1,204"; or "-3.5 degrees"; or "2026"
- **THEN** the value is `1204`; `-3.5`; `2026`

#### Scenario: a page whose only number is its copyright year

- **WHEN** a page's only digits are "© 2026" in its footer
- **THEN** the run fails with "No number found in the response"

### Requirement: Regex, JSON path and text extractors return a value of at most 500 characters

`regex` SHALL match `pattern`, ignoring case, against the visible text of a page or the raw output, and return the first capture group or the whole match. `jsonpath` SHALL read a dotted path with `[n]` indexes, with or without a leading `$.`, from a JSON response. `text` SHALL return the trimmed text. A list or an object SHALL be returned as JSON. A value over 500 characters SHALL be cut to 499 and end with "…". A value that is not there SHALL fail the run and say what was looked for.

#### Scenario: a regex with a capture group

- **WHEN** a table row reads "30-year fixed" and "6.42%" and the pattern is `fixed\s+([\d.]+)%`
- **THEN** the value is `6.42`

#### Scenario: a JSON path

- **WHEN** the response is `{"rates": {"EUR": 0.9213}, "list": [{"v": "a"}]}` and the path is `rates.EUR`, or `$.list[0].v`
- **THEN** the value is `0.9213`, or `a`

#### Scenario: values that are not there

- **WHEN** the path `rates.EUR` is read from `{}`; a JSON path is read from "<html>"; the regex is `(`
- **THEN** the run fails with "Nothing at rates.EUR"; "The response is not JSON"; "Not a valid regex: ("

#### Scenario: nothing matches, or nothing is there

- **WHEN** the regex `v(\d+)` matches nothing in the text; or the text extractor reads a response that is only spaces
- **THEN** the run fails with "Nothing matched /v(\d+)/"; or "The response was empty"

#### Scenario: long text

- **WHEN** the text extractor reads 2000 characters
- **THEN** the value is 500 characters long

### Requirement: A command check and an agent monitor run as jobs on the monitor's device

A check with source `command` SHALL queue a job on its device with model `command` and the command as its instructions. An agent monitor SHALL queue a job with model `spec.model` (default `claude-code`), `spec.tools`, and `spec.skills` when any are given. Both jobs SHALL run as the monitor's maker with agent id `monitor:<monitor id>`, the monitor's name as title and agent name, and its note and block. The monitor SHALL then wait on that job.

#### Scenario: no device

- **WHEN** a command check or an agent monitor that has no device runs
- **THEN** the run fails with "No device chosen to run this on"

#### Scenario: a command check

- **WHEN** a command check with command `echo 42` on device `mac` runs
- **THEN** a job is queued on `mac` with model `command`, instructions `echo 42` and the monitor's note and block, and the monitor is pending

#### Scenario: an agent monitor with no model

- **WHEN** an agent monitor with instructions and no model or skills runs
- **THEN** its job's model is `claude-code` and it names no skills

#### Scenario: skills that are not text

- **WHEN** an agent monitor's skills are `["note:verify-doc", "omniseek-investigate", 7, ""]`
- **THEN** the job's skills are `["note:verify-doc", "omniseek-investigate"]`

### Requirement: An agent monitor's run is told which block to keep and to report its number

The instructions of an agent monitor's job SHALL be the monitor's own instructions followed by: that this is a scheduled run of the monitor, the block and note to keep up to date with the `update_block` tool, to ask no questions, and to finish with a one-line summary. When the condition is `above` or `below`, they SHALL say the run must report its number with `report_monitor_value` and give the monitor's id; otherwise that it should when it watches a single number.

#### Scenario: an above/below monitor

- **WHEN** a monitor `m1` alerts below a limit
- **THEN** its instructions say the number must be reported with the `report_monitor_value` tool, monitorId `m1`

### Requirement: An automation check starts the automation and reads its output

A check with source `automation` SHALL start a manual run of the workspace automation `spec.automationId`, by the monitor's maker, on the automation's own deployed device, and wait on that run's job. When the automation is not in the workspace or cannot start, the monitor's run SHALL fail with the reason.

#### Scenario: an automation check runs

- **WHEN** a check on automation `auto-1` made by user `u1` runs
- **THEN** `auto-1` is started with trigger `{type: "manual", by: "u1"}`, the monitor queues no job of its own, and it is pending on the automation's job

#### Scenario: the automation's summary

- **WHEN** the automation's run returns `{"summary": "1 titled, 17 empty of 18 untitled"}` and the extractor is `jsonpath` with pattern `summary`
- **THEN** the block starts "<name>: 1 titled, 17 empty of 18 untitled"

#### Scenario: the automation is gone

- **WHEN** a check on an automation that was deleted runs
- **THEN** the run fails with an error that says "No such automation"

### Requirement: A monitor that is waiting on a job starts no other

A run of a monitor that is waiting on a job SHALL do nothing but book the next run, unless its last run was more than 2 hours ago; then the wait SHALL be dropped and the monitor run again.

#### Scenario: the job has not reported

- **WHEN** a command check is due again 10 minutes after it queued a job that has not ended
- **THEN** no second job is queued

#### Scenario: the job never reported

- **WHEN** a command check is due again 3 hours after it queued a job that has not ended
- **THEN** the wait is dropped and a new job is queued

### Requirement: A finished job's result becomes the reading

When the job a monitor waits on ends, the wait SHALL be cleared. A job that did not end `done` SHALL fail the monitor's run with the job's error, or "The device job was <status>". For a check, the value SHALL be extracted from the job's result with `spec.extract`, or with `text` when there is none.

#### Scenario: a command's output

- **WHEN** the job of a command check with a `number` extractor ends `done` with result "count 42"
- **THEN** the monitor is no longer pending and the block starts "<name>: 42"

### Requirement: An agent monitor's reading is the number it reported, else its closing answer

When an agent monitor's job ends `done`, the reading SHALL be the number the run reported with `report_monitor_value`. With none reported, a monitor whose condition is `above` or `below` SHALL fail the run with "The agent finished without reporting its number with report_monitor_value"; any other monitor SHALL take the run's closing answer, cut to 500 characters, or "(no summary)". The server SHALL NOT write the block for an agent monitor: the agent did.

#### Scenario: a reported number

- **WHEN** a run of a monitor that alerts below 2000, whose last value was 2049, reported 1899 and ended with "RTX 5090 at $1,899 (2 left)"
- **THEN** the reading is `1899`, the server writes no block, and an alert goes out with reason "below 2000"

#### Scenario: no number for a threshold

- **WHEN** a run of a monitor that alerts above 100 ends with "About 120 open issues" and reported nothing
- **THEN** the reading has no value and an error naming `report_monitor_value`

#### Scenario: a monitor that watches no number

- **WHEN** a run of a monitor with a `change` condition ends with "RTX 5090 at $1,899 (Micro Center)"
- **THEN** that text is the reading

### Requirement: report_monitor_value keeps a number for the run in progress

The MCP tool `report_monitor_value` SHALL take `monitorId` and `value`, a finite number, and keep the value for the monitor's run in progress, answering `{success: true, monitorId, value}`. A later call in the same run SHALL replace it, and a new run SHALL start with none. It SHALL refuse a monitor that is not the caller's in this workspace ("Monitor with id <id> not found."), a check ("Only an agent monitor takes a reported value; a check reads its own.") and a monitor with no run in progress.

#### Scenario: a number is reported

- **WHEN** the agent of a running monitor `m1` calls the tool with `value: 1899.5`
- **THEN** the answer is `{success: true, monitorId: "m1", value: 1899.5}` and the monitor keeps "1899.5"

#### Scenario: a number given as text

- **WHEN** the tool is called with `value: "$1,899"`
- **THEN** the call is refused and nothing is kept

#### Scenario: a monitor with no run going

- **WHEN** the tool is called for an agent monitor that waits on no job
- **THEN** it is refused with a message that starts "No run of this monitor"

### Requirement: A reading is written to the monitor's block as one line

For a check the server SHALL replace the block's text with `<name>: <value> · checked <YYYY-MM-DD HH:MM> UTC`, followed by ` · ↑ from <previous>` or ` · ↓ from <previous>` when both values are numbers and differ, or ` · changed` when a value that is not a number changed. The edit SHALL be made as the monitor's maker and stamped "Monitor: <name>". When the maker can no longer edit the note, the run SHALL fail with "You no longer have edit access to the monitored note" and write nothing.

#### Scenario: a number that went up

- **WHEN** the monitor `EUR` reads `0.92` after `0.91` at 2026-10-05 14:30 UTC
- **THEN** the block reads "EUR: 0.92 · checked 2026-10-05 14:30 UTC · ↑ from 0.91"

#### Scenario: a first reading, and text that changed

- **WHEN** `EUR` reads `0.92` with no earlier value; or `Status` reads `up` after `down`
- **THEN** the block reads "EUR: 0.92 · checked 2026-10-05 14:30 UTC"; or "Status: up · checked 2026-10-05 14:30 UTC · changed"

#### Scenario: the maker lost edit access

- **WHEN** a reading arrives and the maker can no longer edit the note
- **THEN** the run fails with a message about edit access and the block is not written

### Requirement: A condition decides whether a reading alerts

The condition SHALL be `change` (alert when the value differs from the last one; never on the first reading), `above` or `below` with a `value` (alert when the reading is past the limit and the last one was not, so once per crossing; a first reading already past it alerts), or `always`. The alert's reason SHALL be "changed", "above <limit>" or "below <limit>", or "new reading".

#### Scenario: a change

- **WHEN** a `change` monitor reads `5` first, then `5`, then `6`
- **THEN** only the third reading alerts, with reason "changed"

#### Scenario: a threshold crossed once

- **WHEN** a monitor that alerts below 1900 reads `1899` after `1999`, then `1850`, then `1950`
- **THEN** only the first of these alerts

#### Scenario: a threshold with nothing to compare

- **WHEN** an `above` monitor has no `value` in its condition, or its reading is the text "sold out"
- **THEN** the reading does not alert

### Requirement: Alerts go out by the channels the monitor asks for

When a reading alerts, the server SHALL send the maker an in-app notification when `alerts.inApp` or `alerts.email` is set (with an email when `email` is set), carrying the monitor's name, the value, the previous value, the reason and the note and block, and a phone push when `alerts.push` is set. With no channel set nothing SHALL be sent. A reading SHALL be kept even when its alert could not be sent.

#### Scenario: all three channels

- **WHEN** a monitor with `inApp`, `push` and `email` on reads `0.92` after `0.91`
- **THEN** one notification with the email option, value `0.92`, previous `0.91` and reason "changed" is made, one push is sent, and the reading is marked alerted

#### Scenario: no channel

- **WHEN** a monitor with no alert channel reads `2` after `1`
- **THEN** nothing is sent and the block is still updated

### Requirement: Every value and every failure leaves a reading

Each value a monitor gets and each failed run SHALL add a reading with `value` (null when it failed), `error`, `diff`, `changed`, `alerted` and its time, and the server SHALL keep the 200 newest readings of a monitor. `GET /:id/readings` SHALL answer the 100 newest, newest first. A reading with a value SHALL also be announced to the rest of the server as `monitor.reading` with `workspaceId`, `monitorId`, `value`, `previous`, `changed` and `alerted`, which automations can trigger on.

#### Scenario: a first reading

- **WHEN** a monitor with no earlier value reads `0.92`
- **THEN** a reading `{value: "0.92", changed: false, alerted: false}` is kept and the monitor's last value is `0.92`

### Requirement: A monitor pauses itself after five failures in a row

A failed run SHALL add a reading with no value and the error (cut to 1000 characters), set the monitor's `lastError` and count the failure. At 5 failures in a row the monitor SHALL be disabled, and its maker SHALL get an in-app notification with the reason "paused after 5 failures: <error>" whatever its alert channels are. A run that gets a value SHALL clear the error and the count.

#### Scenario: the fifth failure

- **WHEN** a monitor with 4 failures in a row and no alert channels fails again
- **THEN** it is disabled with a failure count of 5, and one notification whose reason contains "paused" is made

### Requirement: A page-change check first takes a baseline

A check with `extract.type: "diff"` SHALL reduce the page to its visible text, one line for each block element, and keep it as the baseline (at most 256,000 characters). The first run SHALL only take the baseline, with the value "Baseline taken (<n> lines)". A run after the URL or the instructions changed SHALL take a new one, with "New baseline (<n> lines): the URL or instructions changed". Neither SHALL alert. A page with no text SHALL fail the run with "The page has no text".

#### Scenario: the first run

- **WHEN** a page-change check runs for the first time
- **THEN** the block starts "<name>: Baseline taken (" and nothing alerts

#### Scenario: the instructions changed

- **WHEN** a check's instructions were changed since its baseline and the page changed too
- **THEN** the block says "New baseline", the model is not asked and nothing alerts

### Requirement: A changed page is reported with its diff

When the page's text differs from the baseline, the check SHALL keep a unified diff with three lines of context on the reading, set the value to "+<added> −<removed> lines: <first added line>" (or ", removed: <first removed line>" when none was added), alert with the reason "changed", and take the new text as the baseline. A page whose text is the same SHALL leave the value as it was ("No change" when there was none), mark the reading unchanged and alert nothing.

#### Scenario: a release line changes far down the page

- **WHEN** a line more than 2000 characters into the page changes from "Latest release: v1.0" to "Latest release: v1.1"
- **THEN** the reading is changed and alerted, its diff holds "-Latest release: v1.0" and "+Latest release: v1.1", and the new page is the next baseline

### Requirement: With instructions, a model decides whether a change is worth reporting

When a page-change check has `extract.instructions` and the page changed, the server SHALL ask its model, showing the instructions, the URL and the diff but not the page. A yes SHALL alert with the reason "a change you asked about" and the model's one-line summary as the value. A no SHALL alert nothing and leave the value, with the reading still marked changed. When the model cannot be asked, the change SHALL be reported with a reason starting "changed (the instructions couldn't be checked:".

#### Scenario: only a date changed

- **WHEN** the instructions are "Report new releases" and only the page's "Updated" date changed
- **THEN** the model is shown the diff with the date line and not the release line, nothing alerts, and the block keeps its value

#### Scenario: a matching change

- **WHEN** the model answers yes with the summary "v1.1 released"
- **THEN** the alert's value is "v1.1 released" and the block starts "<name>: v1.1 released"

#### Scenario: an unchanged page

- **WHEN** the page is the same as its baseline
- **THEN** the model is not asked

#### Scenario: the model cannot be asked

- **WHEN** asking the model fails with "No copilot provider"
- **THEN** the change is alerted with a reason containing "couldn't be checked: No copilot provider" and the diff is kept

### Requirement: A page that changed too much is said so and taken as the new baseline

When more than 1000 lines were added and removed in all, the comparison takes more than one second, or the diff is over 24 KiB, the check SHALL NOT keep a diff. It SHALL set the value to "Changed too much to compare (<reason>); new baseline taken", alert with the reason "page changed too much to compare", and take the new text as the baseline.

#### Scenario: every line changed

- **WHEN** all 1000 lines of a page are replaced
- **THEN** one alert with a reason containing "too much to compare" goes out, the reading has no diff, and the baseline is the new text

#### Scenario: what the value says

- **WHEN** the line limit or the time limit is passed; or the diff is too long
- **THEN** the value is "Changed too much to compare (more than 1000 lines changed); new baseline taken"; or "Changed too much to compare (the diff is over 24 KiB); new baseline taken"

### Requirement: A URL check can be tried without saving anything

`POST /test` with `{spec}` SHALL need `Workspace.Read`, fetch the URL once and answer `{value}`: the extracted value, or for a page-change check the number of lines of text and the start of the first line, cut to 120 characters. It SHALL write nothing. Without `spec.url` it SHALL answer 400 "Only a URL check can be tested here", and a fetch or extraction that fails SHALL answer 400 with the reason.

#### Scenario: a command check is tested

- **WHEN** `/test` is posted with a spec that has no URL
- **THEN** the answer is 400 "Only a URL check can be tested here"

### Requirement: A monitor's device jobs can be listed

`GET /:id/runs` SHALL answer `{runs}`: the 30 newest jobs with the agent id `monitor:<monitor id>`, newest first, as job records. A URL check runs on the server and has none. An automation check has none either: its jobs carry the automation's id.

#### Scenario: a web check

- **WHEN** the runs of a URL check are read
- **THEN** the list is empty

#### Scenario: an automation check

- **WHEN** the runs of an automation check that has run several times are read
- **THEN** the list is empty

### Requirement: The app shows a monitor's readings, log, setup and a chat

With the flag `enable_monitor_view` on, a block's monitor chip SHALL open a view of the monitor that starts on a chart of its readings with the readings listed, and has a Log tab with the transcript of the latest device job and a picker for the others, a Setup tab that says what it does, runs it now and opens the editor, and an Ask tab.

#### Scenario: a web check has no log

- **WHEN** the Log tab of a URL check's view, or of an automation check's, is opened
- **THEN** it says "A web check runs on the server and keeps no transcript" and points to the readings on the Chart tab

#### Scenario: run now from Setup

- **WHEN** Run now is pressed on the Setup tab of monitor `m1`
- **THEN** the app asks the server to run `m1`

### Requirement: Ask goes to the monitor's agent only when one has run

The Ask tab SHALL talk to the agent that ran the monitor, on its device, only for an agent monitor whose model is not `research` and that has a job past `held` and `queued`. For every check, a `research` monitor and an agent monitor that has not run yet it SHALL talk to the server's model. Either way the chat SHALL open on the monitor's setup, its readings and its latest run, and be kept in the browser under the monitor's id.

#### Scenario: an agent monitor that has run

- **WHEN** Ask is opened on an agent monitor whose latest job has ended
- **THEN** the question goes to that agent on its device

#### Scenario: a web check

- **WHEN** Ask is opened on a URL check
- **THEN** the question goes to the server's model

### Requirement: The monitor editor can test, run and assign skills

The app's monitor editor SHALL offer "Test" on a URL check, which shows "Found: <value>" or the server's reason. With the flag `enable_monitor_run_button` on (the default), an existing monitor SHALL have "Run", which saves the changes and runs it once. With the flag `enable_monitor_skills` on (off by default), an agent monitor's skills SHALL be chosen in the editor. With `enable_monitor_view` off, the block's monitor chip SHALL open the editor.

#### Scenario: a save the server refuses

- **WHEN** the server refuses a monitor's save with a reason
- **THEN** the app shows that reason
