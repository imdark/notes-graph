# agent-spend-and-routing Specification

## Purpose
What agent runs cost and what they run on. From what each run reports it spent (`runners/runner-protocol`), the server holds a workspace to a monthly budget and reports spend, and it lets a run carry its own cost cap. When a runner claims a job the server picks the Claude model and effort for it from the task's text, the person's saved choices and tags in the note. When a device's Claude account hits its session limit, the stopped run and the rest of that device's queue wait for the limit to reset instead of failing.

## Requirements

### Requirement: A run can carry a cost cap

A request to queue an agent run MAY carry `maxCostUsd`. The server SHALL keep it when it is a number above zero, rounded to four decimals, and SHALL keep no cap (`null`) for anything else. A job SHALL read back its `maxCostUsd`.

#### Scenario: a cap given as text

- **WHEN** a run is queued with `maxCostUsd` "2.5"
- **THEN** the job's cap is 2.5

#### Scenario: a negative cap

- **WHEN** a run is queued with `maxCostUsd` -1
- **THEN** the job has no cap

### Requirement: A workspace's monthly agent budget can be read

`GET /api/registry/workspaces/:workspaceId/agent-budget` SHALL answer `{budget: {monthlyUsd, spentUsd, month}}` to a user with `Workspace.Read`. `monthlyUsd` is the budget or `null` when none is set. `spentUsd` is the sum of the `costUsd` of every job of the workspace, of any kind and status, created since the first moment of the current calendar month in UTC, rounded to four decimals. `month` is that month as `YYYY-MM`.

#### Scenario: no budget set

- **WHEN** a member reads the budget of a workspace that never set one
- **THEN** `monthlyUsd` is `null` and `spentUsd` is what this month's jobs reported

### Requirement: The budget is set by those who may change workspace settings

`POST /api/registry/workspaces/:workspaceId/agent-budget` with `{monthlyUsd}` SHALL set the budget to a number above zero, rounded to four decimals, or remove it with `null`, and answer the budget as the read does. It needs `Workspace.Settings.Update`. Any other value SHALL be refused with "monthlyUsd must be a positive number of dollars, or null for no budget".

#### Scenario: a budget removed

- **WHEN** an owner posts `{monthlyUsd: null}`
- **THEN** the workspace has no budget and new runs are not refused for cost

#### Scenario: zero

- **WHEN** an owner posts `{monthlyUsd: 0}`
- **THEN** the request is refused and the budget is unchanged

### Requirement: New agent runs are refused once the month's budget is used

When a workspace has a budget and this month's spend has reached it, the server SHALL refuse to queue an agent run with "This workspace's agent runs have used their $<budget> budget for <YYYY-MM> ($<spent> spent). Raise the budget on the Agents page, or wait for next month." and SHALL queue nothing. A run already queued or running SHALL NOT be stopped by the budget.

#### Scenario: over the budget

- **WHEN** a run is queued in a workspace with a $20 budget that has spent $20.50 this month
- **THEN** it is refused with "used their $20.00 budget for" the month "($20.50 spent)" and no job is made

#### Scenario: just under the budget

- **WHEN** a run is queued in a workspace with a $20 budget that has spent $19.99
- **THEN** it is queued

### Requirement: The server reports what ended runs cost

`GET /api/registry/workspaces/:workspaceId/agent-spend?days=` SHALL answer `{since, runs}` to a user with `Workspace.Read`: the workspace's jobs created in the last `days` days that have ended, newest first, at most 5,000. `days` defaults to 28 and is held between 1 and 120. Each run SHALL carry `docId`, `status`, `createdAt`, `costUsd`, `tokens` and `durationMs`, the time from its claim to its end, or `null` when it was never claimed. `since` and `createdAt` are ISO 8601 texts.

#### Scenario: a claimed run and one that never started

- **WHEN** the report holds a `done` run claimed at 10:01 and ended at 10:06 with cost 0.42 and 1200 tokens, and a `cancelled` run that was never claimed
- **THEN** the first has `durationMs` 300000 and a `createdAt` such as "2026-10-14T10:00:00.000Z", and the second has `durationMs`, `costUsd` and `tokens` all `null`

#### Scenario: too many days

- **WHEN** the report is asked for with `days=9999`
- **THEN** it goes back no more than 120 days

### Requirement: The Agents page shows the month's spend and sets the budget

For a workspace on a server, the Agents page SHALL show "This month: $<spent>", followed by "of $<budget> budget" when one is set, and SHALL say that new runs are refused until next month or a higher budget once the spend has reached it. It SHALL let the reader set or change the budget: an amount above zero, or blank for none; anything else cannot be saved. A refused save SHALL show "Couldn't save the budget" with the reason. A local workspace SHALL show none of this.

#### Scenario: a blank budget

- **WHEN** the reader clears the amount and saves
- **THEN** `monthlyUsd: null` is sent and the line shows the spend alone

### Requirement: The Agents page shows spend by project

For a workspace on a server, the Agents page SHALL show what runs cost over the last 4 weeks, read with `days=28`, grouped by the `project:` property of the note each run was on. Each project SHALL show its cost per week (weeks start on Monday at local midnight), its runs, how many failed, its tokens and its agent time. Projects SHALL be ordered costliest first, with runs on notes with no project last. A cost or token count a run did not report SHALL count as zero.

#### Scenario: two projects over two weeks

- **WHEN** project `atlas` has a $0.50 run this week and a failed $0.25 run last week, and project `beta` a $2 run this week
- **THEN** `beta` is listed first with $2 this week, then `atlas` with 2 runs, 1 failed, $0.75 in all, $0.25 last week and $0.50 this week

#### Scenario: notes with no project

- **WHEN** a $9 run is on a note with no project and a run is on a note in project `atlas`
- **THEN** `atlas` is listed first and the runs with no project last

### Requirement: A claimed job is told which model and effort to run on

When a runner claims a job whose model has a run profile, the server SHALL put `routing` in the job's `profile`: `model` (one of `haiku`, `sonnet`, `opus`, `fable`), `effort` (one of `low`, `medium`, `high`, `xhigh`, `max`), `fallbackModel` (the next model down: fable, opus, sonnet, haiku; none for haiku), `kind`, `tier` and `reasons`, a list of short texts saying why. The choice SHALL be made by rules on every claim, with no model call.

#### Scenario: a routine code task

- **WHEN** a job that works in a repo checkout with the text "Add a share button to the run page" is claimed
- **THEN** its routing is model `opus`, effort `medium`, kind `code`, tier `code`, fallback `sonnet`

### Requirement: A run in a repo checkout is sorted into a code kind

The server SHALL sort a run into one kind. A job whose `model` is `research` is `research`, wherever it works. Any other run whose profile works in a repo checkout is `code-hard` when it has a hard word, its text has 5 or more list items, or its text is over 1,500 characters; `code-small` when it has a small-change word, its text is under 300 characters and it has at most 1 list item; and `code` otherwise.

#### Scenario: a hard code task

- **WHEN** a code run's text is "Research and implement a model router that will analyze the task"
- **THEN** its kind is `code-hard` and its reasons name "research"

#### Scenario: a long checklist

- **WHEN** a code run's text is "Polish the settings page" followed by 6 unticked checklist lines
- **THEN** its kind is `code-hard` and its reasons say "6 items"

### Requirement: A run outside a repo checkout is sorted into a notes kind

A run whose `model` is not `research` and whose profile does not work in a repo checkout SHALL be `notes-hard` when it has a hard word or its text is over 1,500 characters; `notes-chore` when it has a chore word, its text is under 400 characters and it has at most 3 list items; and `notes` otherwise.

#### Scenario: a short notes chore

- **WHEN** a notes run's text is "Tag my meeting notes from this week with #work"
- **THEN** its tier is `light` and its model `haiku`, with no fallback

#### Scenario: a notes task that needs thought

- **WHEN** a notes run's text is "Design a weekly review process for my projects"
- **THEN** its kind is `notes-hard` and its model `opus`

### Requirement: Kind words are matched where a word starts

The words that decide a kind SHALL be looked for in the job's `title` and `context` (its text), not in its `instructions`, without regard to case, and only where they start a word (at the start, or after a character that is not a letter or digit). A word is a stem: "architect" also matches "architecture". The length and the count of list items SHALL be taken from the text alone; a list item is a line that starts with `-`, `*`, `+`, a number and a full stop, or a checkbox, then whitespace.

#### Scenario: a word inside another

- **WHEN** a notes run's text is "What happens at the stage show?"
- **THEN** "tag" inside "stage" does not make it a chore: its tier is `standard`

### Requirement: The hard words

The hard words SHALL be: research, investigat, architect, design, refactor, migrat, rewrite, redesign, debug, diagnos, root cause, race condition, deadlock, performance, perf (followed by a space), optimi, security, vulnerab, concurren, algorithm, end-to-end, from scratch, across the, whole app. Up to three of the words found SHALL be named in the reasons.

#### Scenario: a design task in notes

- **WHEN** a notes run's text is "Design a weekly review process for my projects"
- **THEN** "design" makes it `notes-hard`

### Requirement: The small-change and chore words

The small-change words, for code runs, SHALL be: typo, rename, bump, copy, wording, string, label, comment, readme, changelog, version, lint. The chore words, for notes runs, SHALL be: tag, rename, retitle, summari, remind, format, translat, spell, typo, reword, archive, clean up, sort, count, look up, and list, move, link and check when followed by a space. Up to two of the words found SHALL be named in the reasons.

#### Scenario: a typo in a repo

- **WHEN** a code run's text is "Fix the typo in the README"
- **THEN** "typo" and "readme" make it a small code change

#### Scenario: a tag chore

- **WHEN** a notes run's text is "Tag my meeting notes from this week with #work"
- **THEN** "tag" makes it a notes chore

### Requirement: Each kind has a default model and effort

With no saved choice, a run SHALL get: `research`, `code-hard`, `code` and `notes-hard` on `opus`; `code-small` and `notes` on `sonnet`; `notes-chore` on `haiku`; all at `medium` effort. The tier SHALL be `hard` for `research`, `code-hard` and `notes-hard`, `code` for `code`, `standard` for `code-small` and `notes`, and `light` for `notes-chore`.

#### Scenario: a one-line code fix

- **WHEN** a code run's text is "Fix the typo in the README"
- **THEN** it runs on `sonnet` at `medium` effort

#### Scenario: an open notes task

- **WHEN** a notes run's text is one short line asking to find a show to watch this weekend, with no hard or chore word
- **THEN** it runs on `sonnet` and its tier is `standard`

#### Scenario: research

- **WHEN** a research agent's run with the text "CPU embedding models" is claimed
- **THEN** it runs on `opus` at `medium` effort

### Requirement: The starter's saved choice for a kind replaces its default

When the user who started the job has saved a model and effort for the run's kind, and both are ones the server knows, the server SHALL use them in place of the default and add "as set on the Agents page" to the reasons. A saved choice that names an unknown model or effort SHALL be ignored. A job with no starter, or whose starter's settings cannot be read, SHALL get the defaults.

#### Scenario: a saved choice for code

- **WHEN** the starter saved `sonnet` at `low` for `code` and starts "Add a share button to the run page" and "Fix the typo in the README"
- **THEN** the first runs on `sonnet` at `low`, and the second, a `code-small` run, keeps `medium` effort

#### Scenario: a model the server no longer knows

- **WHEN** the saved choice for `code` names model `gpt-5`
- **THEN** the run gets `opus` at `medium`

### Requirement: A small cost cap keeps a run off the largest default model

When a job's cost cap is above zero and under $1 and the model chosen so far is `opus`, the server SHALL use `sonnet` instead and add "$<cap> budget" to the reasons.

#### Scenario: a 50 cent cap

- **WHEN** a code run "Add a share button to the run page" with a cap of $0.50 is claimed
- **THEN** it runs on `sonnet` and its reasons say "$0.5 budget"

### Requirement: Tags in the note choose the model and effort for one run

`#model:<name>` and `#effort:<level>` in the job's context, at its start or after whitespace, SHALL win over the default, the saved choice and the small-cap rule. `<name>` is a model alias or a full model id that contains `-<alias>`; `<level>` is one of the efforts. A tag that names neither SHALL be ignored. Each tag that changes the choice SHALL be named in the reasons.

#### Scenario: both tags

- **WHEN** a code run's text is "Fix the typo in the README #model:fable #effort:max"
- **THEN** it runs on `fable` at `max` with fallback `opus`, and its reasons name "#model:fable"

#### Scenario: an effort tag over a saved choice

- **WHEN** the starter saved `sonnet` at `low` for `code` and the text ends "#effort:high"
- **THEN** the run is on `sonnet` at `high`

#### Scenario: full ids, unknown names and a tag inside a word

- **WHEN** the text holds "#model:claude-sonnet-5-5", or "#model:gpt-5 #effort:extreme", or "mail#model:opus"
- **THEN** the first chooses `sonnet`, and the other two choose nothing

### Requirement: A user reads and saves their model and effort per kind

`GET /api/registry/agent-routes` SHALL answer the signed-in user `{models, efforts, routes}`, with one entry per kind giving `kind`, `default` and `saved` (`null` when none). `PUT /api/registry/agent-routes` with `{saved}` SHALL replace all of that user's saved choices, so a kind left out goes back to its default, and answer the same shape. The choices are the user's own and apply in every workspace.

#### Scenario: one kind saved

- **WHEN** a user who saved `opus` at `low` for `notes` reads the routes
- **THEN** the `notes` entry has that saved choice and its default, and the `code` entry's `saved` is `null`

### Requirement: A save with an unknown kind, model or effort is refused whole

The server SHALL refuse a `PUT /api/registry/agent-routes` whose `saved` is not an object ("saved: expected an object of kind: { model, effort }"), names a kind it does not know ("saved: unknown kind <kind>; one of ..."), or gives a kind a model or effort it does not know ("saved: <kind>: model must be one of ... and effort one of ..."). Nothing SHALL be saved from a refused request. An empty object, or a body with no `saved`, SHALL clear every saved choice.

#### Scenario: a misspelt kind and an unknown effort

- **WHEN** a user saves `{coding: {model: "opus", effort: "low"}}`, or `{code: {model: "opus", effort: "huge"}}`, or an array
- **THEN** each is refused

#### Scenario: an empty save

- **WHEN** a user saves `{}`
- **THEN** it is taken and no kind has a saved choice

### Requirement: The settings show the model and effort table

The Agents section of the settings SHALL show a "Model and effort" table with a row per kind and a model picker and an effort picker in each, set to the saved choice or the default. Changing a picker SHALL save that kind's choice and keep the others; a row's Reset SHALL remove its saved choice. A refused save SHALL show "Couldn't save the model and effort" with the reason. The table SHALL stay hidden when the server has no registry API.

#### Scenario: an effort changed

- **WHEN** the reader changes the effort of one kind
- **THEN** the save holds that kind with its model and the new effort, beside the kinds already saved

#### Scenario: a server with no registry

- **WHEN** the routes cannot be read because the server has no registry API
- **THEN** no table is shown

### Requirement: The cloud runner runs on the routed model and says so

The cloud runner SHALL start Claude Code with the routed model, effort and fallback model, and SHALL write to the transcript "Model: <model>, effort <effort> (<reasons>). Set the defaults on the Agents page, or put #model:<name> or #effort:<level> in the note for one run." The reasons are joined with "; ", and the brackets are left out when there are none.

#### Scenario: a routed run

- **WHEN** the cloud runner starts a job routed to `opus` at `xhigh` with fallback `sonnet` and the reason "code task that says refactor"
- **THEN** Claude Code is started with that model, effort and fallback, and the transcript says "Model: opus, effort xhigh (code task that says refactor)"

#### Scenario: a claim with no routing

- **WHEN** the job's profile carries no `routing`
- **THEN** Claude Code is started with no model or effort set, on its own defaults

### Requirement: The cloud runner says when a run did not run as routed

After a run the cloud runner SHALL write "! Model: this run was routed to <model> but started on <id>." when the run started on a model outside the routed family, or "! Model: this run was routed to <model>, but every answer came from <ids>." when no answer came from the routed family. It SHALL add "(its fallback)" when that model is the route's fallback. Answers from a `haiku` model SHALL NOT count unless the route is `haiku`.

#### Scenario: started on the fallback

- **WHEN** a run routed to `opus` with fallback `sonnet` starts on `claude-sonnet-5-5`
- **THEN** the transcript says "this run was routed to opus but started on claude-sonnet-5-5 (its fallback)."

#### Scenario: every answer from the fallback

- **WHEN** a run routed to `opus` started on `claude-opus-5-5` and its answers came from `claude-sonnet-5-5` and `claude-haiku-5-5`
- **THEN** the transcript says "this run was routed to opus, but every answer came from claude-sonnet-5-5 (its fallback)."

#### Scenario: the helper model alone

- **WHEN** a run routed to `opus` started on an opus model and its only other answers came from a haiku model
- **THEN** nothing is written

### Requirement: The cloud runner says when a subscription run was billed to an API key

After a run, a cloud runner that is set up with a Claude subscription token and no API key SHALL write "! Billing: this runner signs in with a Claude subscription, but the run was billed to an Anthropic API key." when Claude Code reports `ANTHROPIC_API_KEY` as the run's key source.

#### Scenario: billed to an API key

- **WHEN** a runner set up with a Claude subscription has a run whose key source is `ANTHROPIC_API_KEY`
- **THEN** the billing line is written

### Requirement: A run stopped by the Claude session limit goes back in the queue

When a runner reports `error` with Claude's limit message as the error, or `done` with a result under 300 characters that is the limit message, the server SHALL NOT end the job. It SHALL put the job back to `queued` with `runAfter` set, clear its error, claim and lease, and add "⏸ Claude session limit reached (<message>). Queued to run again at <time>." to its transcript, after any transcript text the report carried. A job that is `cancelled` or `moved` SHALL stay as it is.

#### Scenario: a run stopped by the limit

- **WHEN** a runner reports `error` "Claude AI usage limit reached|<epoch 10 minutes ahead>" with the transcript text "partial"
- **THEN** the job is `queued`, its `runAfter` is 60 seconds after that epoch, and its transcript holds "partial" and then the "⏸ Claude session limit reached" line

#### Scenario: an ordinary failure

- **WHEN** a runner reports `error` "error_max_turns"
- **THEN** the job ends as `error`

### Requirement: A limit report's cost is not kept

When a report is read as Claude's limit message and the job is put back, the server SHALL NOT take the `costUsd`, `tokens`, `result`, `error`, `steps` or `changes` that report carried. The job SHALL keep the cost and tokens it had before.

#### Scenario: a limit report with a cost

- **WHEN** a runner reports `error` "Claude AI usage limit reached|<epoch>" with `costUsd: 2`
- **THEN** the job is `queued` and its `costUsd` is what it was before the report

### Requirement: The app says when a queued run waits for the session limit

For a `queued` job whose `runAfter` is in the future, the run window's empty log SHALL read "Queued: <device> hit its session limit; it runs again at <local time>…" in place of "Queued: waiting for <device> to pick this up…". The run's log in the app SHALL get the line "⏸ Session limit reached on <device>; waiting to run again at <local time>…" once for each new `runAfter`.

#### Scenario: a held job with an empty log

- **WHEN** a `queued` job on `laptop` has a `runAfter` one hour ahead
- **THEN** the empty log starts "Queued: laptop hit its session limit; it runs again"

#### Scenario: a hold that has passed

- **WHEN** a `queued` job on `laptop` has a `runAfter` 60 seconds ago
- **THEN** the empty log reads "Queued: waiting for laptop to pick this up…"

#### Scenario: a device run that is held

- **WHEN** the app watches job `j9` on `laptop` and it reads as `queued` with a `runAfter`
- **THEN** the run's log holds "⏸ Session limit reached on laptop; waiting to run again at" and the time

### Requirement: The limit message is recognised in each of its wordings

A text SHALL be read as Claude's limit message when it is at most 2,000 characters long and either says "usage limit reached" or has both the word "limit" and the word "reset" or "resets", in any letter case. Any other text SHALL be treated as an ordinary error or answer.

#### Scenario: every wording

- **WHEN** the error is "Claude AI usage limit reached|1759600800", "You've hit your limit · resets 3pm (America/Los_Angeles)", "5-hour limit reached ∙ resets 3:30pm" or "Weekly limit reached ∙ resets Oct 9, 5pm (Europe/London)"
- **THEN** each is read as the limit message

#### Scenario: other failures

- **WHEN** the error is "error_max_turns", "the run ended without writing a result" or "'claude' is not on PATH on this device"
- **THEN** none is read as the limit message

### Requirement: The rest of the device's queue waits for the limit too

When a job is put back for a session limit, the server SHALL hold every other queued job of that device in the workspace until at least the same time. A job queued for, or moved to, a device whose queue is held SHALL get the latest time that queue is held to as its `runAfter`. A queued job SHALL NOT be handed to a runner before its `runAfter`. An automation's retry that waits on its own `runAfter` SHALL NOT count as the queue being held.

#### Scenario: an automation's retry is waiting

- **WHEN** a run is queued for a device where only an automation's retry has a `runAfter` ahead
- **THEN** the new job has no `runAfter` and can be claimed at once

#### Scenario: the queue behind the stopped run

- **WHEN** a run on `laptop` is put back for a session limit
- **THEN** the other queued jobs of `laptop` are held until the same time

#### Scenario: a run asked for meanwhile

- **WHEN** a run is queued for a device whose queue is held until 2026-10-05T22:01:00Z
- **THEN** the new job's `runAfter` is that time

### Requirement: The reset time is read from the limit message

The server SHALL read the reset time from the message as: the number after "limit reached|", as epoch seconds or milliseconds; or a clock time such as "3pm" or "7:30pm" with a time zone in brackets, today in that zone, or tomorrow when that time has passed; or a dated time such as "Oct 9, 5pm" with a zone, next year's when it is more than a day past. A clock time with no zone, or with a zone the server does not know, SHALL give no reset time.

#### Scenario: clock times, at 2026-10-05T19:00Z

- **WHEN** the message says "resets 3pm (America/Los_Angeles)", "reset at 7:30pm (Asia/Jerusalem)" or "resets 9am (America/Los_Angeles)"
- **THEN** the reset is 2026-10-05T22:00Z, 2026-10-06T16:30Z and 2026-10-06T16:00Z

#### Scenario: a dated reset

- **WHEN** the message says "Weekly limit reached ∙ resets Oct 9, 5pm (Europe/London)"
- **THEN** the reset is 2026-10-09T16:00Z

#### Scenario: no zone

- **WHEN** the message says "5-hour limit reached ∙ resets 3:30pm"
- **THEN** no reset time is read

### Requirement: A held run is tried again within 30 minutes

The `runAfter` of a job stopped by the limit SHALL be 60 seconds after the reset time, but never later than 30 minutes from now. It SHALL be 30 minutes from now when no reset time can be read, when the reset is not in the future, or when it is more than 8 days away.

#### Scenario: a reset 10 minutes away

- **WHEN** at 2026-10-05T19:20Z the message says "resets 12:30pm (America/Los_Angeles)"
- **THEN** the job runs again at 2026-10-05T19:31Z

#### Scenario: a reset hours or days away

- **WHEN** at 2026-10-05T19:00Z the message says "resets 3pm (America/Los_Angeles)", or names a weekly reset on Oct 9
- **THEN** the job runs again 30 minutes from now
