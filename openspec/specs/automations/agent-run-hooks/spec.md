# agent-run-hooks Specification

## Purpose
Two ways an automation is tied to something outside itself. A `hook` trigger wraps agent runs: a `prestart` hook runs before a matching agent run may start and can stop it or rewrite what it is told, and an `end` hook runs once the agent run has ended and can fail it or set its tasks' statuses. A `webhook` trigger gives the automation a token, and anyone holding the token can start a run over HTTP. Everything else about automations (their API, versions, runs, limits) is in `automations/automations`; how a held run is kept from runners is in `agents/agent-run-lifecycle`.

## Requirements

### Requirement: A hook trigger names prestart or end and may name an agent and a device

A trigger `{type: "hook", hook, filter?}` SHALL be stored only when `hook` is `prestart` or `end` (else 400 "hook must be one of prestart, end"). Its `filter` SHALL keep only non-empty `agentId` and `deviceKey`, as text. The trigger wraps an agent run when every filter field given equals the run's own; a trigger with no filter wraps every agent run of the workspace.

#### Scenario: hook triggers match runs by agent and device

- **WHEN** an automation has `{type: "hook", hook: "prestart", filter: {agentId: "a1"}}` and `{type: "hook", hook: "end"}`
- **THEN** the prestart hook wraps a run of agent `a1` on device `mac` and not one of agent `a2`, and the end hook wraps a run of `a2`

#### Scenario: an unknown hook

- **WHEN** a trigger `{type: "hook", hook: "midway"}` is saved
- **THEN** it is refused with a message that starts "hook must be one of"

### Requirement: An agent run that a prestart hook wraps is held until its hooks are through

When an agent run is queued and an enabled automation of the workspace has a `prestart` hook trigger that wraps it, the run SHALL be created `held`, where no runner can take it. A run whose agent id starts with `health:` (a device's health check) SHALL never be held, and SHALL get no end hook either. Disabled automations SHALL hold nothing.

#### Scenario: only matching runs are held

- **WHEN** the workspace has a prestart hook filtered to agent `x` and an end hook with no filter, and runs of agents `ag` and `x` are queued on `mac`
- **THEN** the run of `ag` is not held and the run of `x` is

#### Scenario: a health check

- **WHEN** the workspace has a prestart hook with no filter and a run of agent `health:mac` is queued
- **THEN** it is not held

### Requirement: Each prestart hook runs with the held run as its input

For a held run the server SHALL start one run of each automation whose prestart hook wraps it, oldest automation first and one after another, each on its own deployed device with trigger `{type: "hook", hook: "prestart"}` and input `{hook: "prestart", job}`. `job` SHALL hold the agent run's `id`, `agentId`, `agentName`, `deviceKey`, `model`, `title`, `instructions`, `context`, `docId`, `blockId`, `taskIds`, `status`, `result`, `error`, `steps` and `costUsd`.

#### Scenario: two hooks wrap one run

- **WHEN** two automations have a prestart hook and a run with instructions "Fix it" is held
- **THEN** two hook runs are started, each with input `{hook: "prestart", job: {instructions: "Fix it", ...}}`

#### Scenario: the first hook rewrites the instructions

- **WHEN** the first of two hooks returns `{instructions: "Fix it, with a test"}`
- **THEN** the second hook's input still holds the instructions "Fix it": every hook is started with the run as it was queued

### Requirement: A prestart hook that cannot be started fails the run

When a prestart hook's run cannot be started (its automation is not deployed, say), the server SHALL fail the held run at once with "Couldn't start its prestart hooks: <reason>" and SHALL NOT start the hooks after it.

#### Scenario: a hook that is not deployed

- **WHEN** the first matching automation `Check` has no deployment
- **THEN** the held run fails with `Couldn't start its prestart hooks: "Check" isn't deployed anywhere yet` and no later hook is started

#### Scenario: the second of three hooks cannot be started

- **WHEN** the first hook's run was started and the second automation has no deployment
- **THEN** the agent run fails at once, the third hook is not started, and the first hook's run goes on but its result changes nothing

### Requirement: A held run waits for the last attempt of every hook

The server SHALL decide a held run only when, for each automation that ran a prestart hook on it, the newest attempt has ended. Until then, and while its hooks are still being started, the run SHALL stay `held`.

#### Scenario: one of two hooks has ended

- **WHEN** the first of two prestart hook runs ends and the second is still running
- **THEN** the agent run is still held

### Requirement: A prestart hook that says no stops the run with its reason

When a prestart hook run succeeds and its output is `false`, or an object with `allow: false`, the held run SHALL fail with the error `Stopped by automation "<name>": <reason>`, where the reason is the output's `reason` cut to 500 characters, or "not allowed". The first hook, in the order they were started, that stops the run decides the error.

#### Scenario: a hook returns allow false

- **WHEN** the hook `Hook h1` returns `{allow: false, reason: "no ticket id"}`
- **THEN** the agent run fails with `Stopped by automation "Hook h1": no ticket id` and is never queued

#### Scenario: a hook returns false

- **WHEN** a hook returns `false`
- **THEN** the reason is "not allowed"

### Requirement: A prestart hook that did not succeed stops the run too

When the last attempt of a prestart hook run ended `failed`, `timed_out` or `cancelled`, the held run SHALL fail with `Prestart automation "<name>" <status>`, the status written with a space for its underscore, followed by `: <error>` when the hook run has an error. A check that could not run SHALL NOT count as a pass.

#### Scenario: a hook times out

- **WHEN** the hook `Hook h1` ends in the error "Timed out after 30s"
- **THEN** the agent run fails with an error containing `"Hook h1" timed out: Timed out after 30s`

### Requirement: Any other output lets the run start, with what the hook rewrote

When every prestart hook succeeded and none said no, the held run SHALL be queued. An output object's `instructions` (text that is not blank) and `context` (any text, empty too), each cut to 100,000 characters, SHALL replace the run's own; a later hook's rewrite replaces an earlier hook's. Other outputs and fields SHALL change nothing. The run's transcript SHALL gain `✓ Prestart automations passed: "<name>", ...`, ending ` (rewrote instructions and context)` for what was rewritten.

#### Scenario: one hook rewrites the instructions

- **WHEN** one hook returns `{instructions: "Fix it, with a test"}` and the other returns `null`
- **THEN** the run is queued with the instructions "Fix it, with a test" and its context unchanged

#### Scenario: outputs that change nothing

- **WHEN** a hook returns `null`, `true`, `[1]` or `{instructions: "  "}`
- **THEN** the run starts as it was queued

#### Scenario: an empty context

- **WHEN** a hook returns `{instructions: "Do X carefully", context: "", extra: 1}`
- **THEN** the instructions become "Do X carefully" and the context becomes empty

### Requirement: A failed hook with retries left is tried again before the run is decided

A hook run that ends `failed` or `timed_out` SHALL be retried like any automation run, after the same waits, while its automation is enabled and has attempts left under `maxRetries`. The retry SHALL wrap the same agent run, and the run SHALL be decided on the retry's result; an agent run held for a prestart hook stays held through the wait. When a waiting prestart retry is called off because its automation was turned off or undeployed, the agent run SHALL be failed.

#### Scenario: a flaky hook

- **WHEN** a prestart hook with `maxRetries: 1` fails with "flaky" and its second attempt returns `true`
- **THEN** the agent run is not failed after the first attempt and is queued after the second

### Requirement: A prestart hook nobody finishes is given up on after 75 minutes

Every minute the server SHALL give up on each unfinished prestart hook run that started more than 75 minutes ago, and on each that was queued more than 75 minutes ago and has not started. One that has not started SHALL be left waiting while its device's runner asked for work in the last 75 minutes or holds a running job whose lease has not run out.

#### Scenario: a device with no free slot

- **WHEN** a prestart hook run has been queued for more than 75 minutes on a device whose runner last asked for work before that and holds 4 running jobs
- **THEN** the hook run stays `queued`, and is given up on once the device holds none

#### Scenario: a hook that waited long and has just started

- **WHEN** a prestart hook run was queued more than 75 minutes ago and started a moment ago
- **THEN** it goes on; 75 minutes after its start it is given up on, even when its device's runner still asks for work

### Requirement: Giving up on a prestart hook cancels its job and decides the held run

A prestart hook run that is given up on SHALL become `timed_out`, with the error "It started but did not finish in time", or "No runner on <device> picked it up in time" when it never started. Its job SHALL be cancelled, the agent run it holds SHALL be decided, and the hook SHALL NOT be retried.

#### Scenario: no runner takes the hook

- **WHEN** a prestart hook run on `cloud` is given up on and no runner ever took it
- **THEN** its job is cancelled and the held agent run fails with an error containing "timed out: No runner on cloud picked it up in time"

### Requirement: End hooks start when an agent run ends

When a job that is not an automation ends, however it ended, the server SHALL start one run of each enabled automation whose `end` hook wraps it, with trigger `{type: "hook", hook: "end"}` and input `{hook: "end", job, tasks}`: `job` as for a prestart hook, with the run's final `status`, `result` and `error`, and `tasks` the status of each of the run's tasks by block id as the run left them. End hooks SHALL start before event triggers. One that cannot start SHALL NOT stop the others.

#### Scenario: a run that crashed

- **WHEN** an agent run ends in the error "crashed" with tasks `t1` at `[-]` and `t2` at `[X]`
- **THEN** the end hook's input is `{hook: "end", job: {status: "error", error: "crashed", ...}, tasks: {t1: "[-]", t2: "[X]"}}`

### Requirement: An end hook can fail a run that ended done

When an end hook run succeeds with an output object whose `status` is `error`, and the agent run's status is `done`, the server SHALL set the agent run to `error` with `Failed by automation "<name>": <error>`, where the error is the output's `error` cut to 2000 characters, or "failed its end check", and add the same line after "⛔" to its transcript. The change SHALL NOT be announced as another end of the run, so no hook or event trigger runs on it twice.

#### Scenario: no tests were added

- **WHEN** an agent run ends `done` and the hook `Hook h1` returns `{status: "error", error: "no tests were added"}`
- **THEN** the agent run becomes `error` with `Failed by automation "Hook h1": no tests were added`

### Requirement: An end hook can set the statuses of the run's own tasks

When an end hook run succeeds with `tasks` in its output, the server SHALL set task statuses: one status given as text goes to every task of the run, and an object sets each task by block id. Only block ids among the run's tasks and only valid statuses (`[ ]`, `[x]`, `[X]`, `[-]`, or a keyword of 2 to 25 capital letters, `_` and `-` that starts with a letter) SHALL be applied; the rest SHALL be ignored.

#### Scenario: one status for all tasks

- **WHEN** a run on tasks `t1` and `t2` gets an end hook output `{tasks: "FAILED"}`
- **THEN** both tasks are set to `FAILED`

#### Scenario: a task that is not the run's, and a bad status

- **WHEN** the output is `{tasks: {t1: "[X]", t9: "DONE", t2: "not a status"}}`
- **THEN** only `t1` is set, to `[X]`

### Requirement: An end hook acts only when its last attempt succeeded

The server SHALL apply an end hook's output only from a hook run that ended `succeeded` and was not followed by a retry. An end hook that failed, timed out or was cancelled SHALL leave the agent run and its tasks as they were. An output that is not an object SHALL do nothing.

#### Scenario: a hook whose output is text

- **WHEN** an end hook returns "done"
- **THEN** the agent run and its tasks are unchanged

### Requirement: Two hook templates come with the server

The templates the server offers SHALL include `fail-tasks-on-error`, an end hook that returns `FAILED` for each task still `[-]` when the run's status is `error` and nothing otherwise, and `require-instructions`, a prestart hook that returns `{allow: false, reason: "the instructions are too short to act on"}` when the run's instructions are under 20 characters after trimming.

#### Scenario: the template on a failed run

- **WHEN** the `fail-tasks-on-error` code gets a job with status `error` and tasks `{t1: "[-]", t2: "[X]", t3: "QUEUED"}`
- **THEN** it returns tasks that set only `t1` to `FAILED`

#### Scenario: the template on a run that ended done

- **WHEN** the same code gets a job with status `done`
- **THEN** it returns nothing

### Requirement: A webhook trigger gives the automation a token that is shown once

When an automation is created with a `webhook` trigger, or updated so that it has one and has no token yet, the server SHALL make a random token of 32 URL-safe characters (24 random bytes), keep only its SHA-256 hash, and return it once as `webhookToken` in that answer. An update that leaves the automation with no webhook trigger SHALL drop the token. An automation's record SHALL say only whether it has one, as `hasWebhook`.

#### Scenario: created with a webhook trigger

- **WHEN** an automation is created with triggers that include `{type: "webhook"}`
- **THEN** the answer carries `webhookToken`; `hasWebhook` in that same answer is still false, and later reads show `hasWebhook: true`

#### Scenario: an update that keeps the webhook trigger

- **WHEN** an automation that already has a token is updated and still has a webhook trigger
- **THEN** the answer carries no `webhookToken` and the old token still works

#### Scenario: a webhook trigger is added

- **WHEN** an automation without a webhook trigger is updated with triggers that include `{type: "webhook"}`
- **THEN** the answer carries `webhookToken`, and later reads show `hasWebhook: true` and no token

#### Scenario: the webhook trigger is removed

- **WHEN** the automation is updated with triggers that have no webhook
- **THEN** `hasWebhook` is false and the old token starts nothing

### Requirement: A webhook token can be replaced

`POST /api/workspaces/:workspaceId/automations/:id/rotate-token` SHALL, for a caller with `Workspace.Settings.Update`, replace the automation's token and answer `{webhookToken}`; the old token SHALL stop working at once. For an automation with no webhook trigger it SHALL answer 400 "This automation has no webhook trigger".

#### Scenario: no webhook trigger

- **WHEN** the token of an automation with only a manual trigger is rotated
- **THEN** the answer is 400 "This automation has no webhook trigger"

### Requirement: A request with the token starts a run

`POST /api/automations/hooks/:token` SHALL need no sign-in. When the token belongs to an enabled automation that has a webhook trigger, it SHALL start a run with trigger `{type: "webhook"}` and the request body as input, and answer 202 `{runId}`. A wrong token, a disabled automation and one whose webhook trigger is gone SHALL all answer 404 "Not found".

#### Scenario: a good token

- **WHEN** a request with body `{"url": "https://example.com"}` is posted with a deployed, enabled automation's token
- **THEN** the answer is 202 with the new run's id, and the run's input is that body

#### Scenario: a disabled automation

- **WHEN** a request is posted with the token of a disabled automation
- **THEN** the answer is 404 "Not found", as for a token that does not exist

#### Scenario: a good token for an automation that is not deployed

- **WHEN** a request is posted with the token of an enabled automation `Digest` that has no deployment
- **THEN** the answer is 400 `"Digest" isn't deployed anywhere yet`

#### Scenario: a body over the input limit

- **WHEN** a request with a good token carries a JSON body over 262,144 bytes
- **THEN** the answer is 400 "input exceeds 262144 bytes" and no run is recorded

### Requirement: Webhook requests are rate limited

While the server's rate limiting is on, the webhook route MUST be limited to 30 requests in 60 seconds for one caller, as the server's rate limiter tells callers apart, counted for this route alone. A request over the limit SHALL be answered 429 and start nothing.

#### Scenario: a burst of requests

- **WHEN** one caller posts 31 webhook requests within a minute
- **THEN** the 31st is answered 429

### Requirement: The app shows a webhook's address once

When a save or "New webhook URL" returns a token, the Automations page SHALL show the address `<server>/api/automations/hooks/<token>` in a banner that says it is shown only now, with "Copy" and "Done". The More menu of an automation with `hasWebhook` SHALL offer "New webhook URL" to owners and admins, which MUST first ask "New webhook URL for <name>?" and warn that the old URL stops working at once.

#### Scenario: a new URL is asked for

- **WHEN** an admin picks "New webhook URL" and confirms
- **THEN** the token is replaced and the banner shows the new address
