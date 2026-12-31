# agent-push-notifications Specification

## Purpose
How a person hears about their agents on their phone and answers them there. The server pushes to the phones of whoever started a run: a question or a permission request, that it was answered, that the run ended, and alerts from monitors, plans, stuck runs and `wf ai` sessions. Finished runs and alerts go through the person's push policy: quiet hours, a daily limit, no repeats. The Android app shows each push as a notification that can be answered in place. Asking and answering a question is specified in `agents/run-questions-and-approvals`; this spec covers what is pushed, when, and what the phone does with it.

## Requirements

### Requirement: A phone registers its push token for the signed-in user

`POST /api/registry/push-tokens` with `{token, platform}` SHALL record the token for the signed-in user and answer `{ok: true, enabled}`, `enabled` saying whether `registry.fcmServiceAccount` is set (not whether it is usable). The token SHALL be trimmed; an empty one or one over 4096 characters SHALL be refused with "token is required". `platform` SHALL be stored as `ios` when it is `ios` and `android` otherwise. Registering a token as another user SHALL move it to that user.

#### Scenario: a second account on the same phone

- **WHEN** a token registered for one user is registered again by another user
- **THEN** the token belongs to the second user only

#### Scenario: no token

- **WHEN** the body has no `token`
- **THEN** the call is refused with "token is required"

### Requirement: A phone unregisters only its own user's token

`POST /api/registry/push-tokens/remove` with `{token}` SHALL delete that token only when it belongs to the signed-in user, and SHALL answer `{ok}` saying whether anything was deleted. Both token calls SHALL answer 404 "Registry API is not enabled on this server" when the registry is off, and are also served under `/api/inventory`.

#### Scenario: another user's token

- **WHEN** a user asks to remove a token registered to someone else
- **THEN** nothing is deleted and the answer is `{ok: false}`

### Requirement: Push is off until the server has Firebase credentials

The server SHALL send pushes only when `registry.fcmServiceAccount` (environment `NOTESGRAPH_FCM_SERVICE_ACCOUNT`) holds a Firebase service-account JSON with a `project_id`. When it is empty or unusable the server SHALL send nothing; questions still wait in the app.

#### Scenario: no credentials

- **WHEN** a run asks a question on a server with an empty `registry.fcmServiceAccount`
- **THEN** the question is stored and no push is sent

### Requirement: A push is a data message to every phone of the user

The server SHALL send each push through Firebase Cloud Messaging's HTTP v1 API to every token the user has, as a message with only a `data` object of strings, Android priority `high` and a time to live of 3600 seconds. When Firebase answers 404 or names the token `UNREGISTERED`, the server SHALL delete that token; on any other failure it SHALL keep the token.

#### Scenario: the app was uninstalled

- **WHEN** Firebase answers `UNREGISTERED` for one of a user's two tokens
- **THEN** that token is deleted and the other still gets the push

### Requirement: A question that waits on the starter is pushed to them

When a run asks a question or permission that waits on its starter, the server SHALL push `type: "agent-question"` with `server`, `workspaceId`, `jobId`, `docId`, `blockId`, `questionId`, `kind`, `agentName`, `title` (the run's title, at most 200 characters), `text` (600), `reason` (300), `detail` (1,200) and `options` (a JSON array, each at most 80). A permission allowed or refused as it is asked, a question handed to or refused for another role, and a run with no starter SHALL push nothing.

#### Scenario: a question

- **WHEN** a run started by a user asks "Who is Cosmo?"
- **THEN** one question push is asked for, for that question

#### Scenario: allow all is on

- **WHEN** a run with "Allow all" asks the permission "Allow Edit?"
- **THEN** nothing is pushed

#### Scenario: a hand-off to another role

- **WHEN** a plan step's question goes to the role `planner`
- **THEN** nothing is pushed for it

### Requirement: A question push is cut to fit Firebase

The `data` of a question push SHALL be at most 3,500 bytes as JSON. When it is larger the server SHALL, in this order and only as far as needed, empty `detail`, empty `options`, cut `text` to 200 characters, cut `title` to 80 and cut `reason` to 120. Cut text SHALL end in "…".

#### Scenario: a huge tool input

- **WHEN** a permission "Allow Write?" has a `detail` of 100,000 characters
- **THEN** the push is at most 3,500 bytes, keeps its `title` and `kind`, and its `detail` is at most 1,200 characters

### Requirement: A permission push says why the agent wants the tool

For a permission, `reason` SHALL be the trimmed `description` string of the tool input in the question's detail, read also when the detail is JSON that was cut off and no longer parses. It SHALL be empty for a question, for a tool input with no `description`, and for a detail that is not JSON.

#### Scenario: Bash says what it is for

- **WHEN** a permission "Allow Bash?" has the detail `{"command": "yarn vitest run widget", "description": "Run the widget tests "}`
- **THEN** `reason` is "Run the widget tests"

#### Scenario: the tool input was cut off

- **WHEN** the detail starts `{"description": "Write the \"seed\" fixture", "command": …` and was cut at 20,000 characters
- **THEN** `reason` is `Write the "seed" fixture` and the push still fits

#### Scenario: no reason

- **WHEN** the detail is `{"file_path": "/a.ts", "content": "x"}`, or `rm -rf dist`, or the push is for a question
- **THEN** `reason` is empty

### Requirement: An answered question is taken off the other phones

When a question is answered, the server SHALL push `type: "agent-question-closed"` with `jobId` and `questionIds` (comma-separated) to the run's starter. Answering a permission with "allow all" SHALL also name the open permissions allowed with it, and turning "allow all" on for a run SHALL push the permissions it allowed, when there are any.

#### Scenario: an answer on the web

- **WHEN** the starter denies the permission `q1` with the note "use rg, not grep"
- **THEN** a closed push naming `q1` is asked for

### Requirement: A push never fails the request it rides on

Pushes for a question, an answer and a run's end SHALL be sent without waiting for them, and a push that fails SHALL only be logged: the ask, the answer or the report it came from SHALL succeed as it would with no push.

#### Scenario: Firebase is down

- **WHEN** a run asks "still?" and the push throws
- **THEN** the question is stored and returned as usual

### Requirement: A run's end is pushed with how it ended

When a run ends the server SHALL push `type: "agent-finished"` with `server`, `workspaceId`, `jobId`, `docId`, `blockId`, `agentName`, `title` (at most 200 characters), `outcome` and `text` (the trimmed result, or the error for a failed run, at most 1,200). `outcome` SHALL be `failed` for a run that ended in error; else `blocked` when a task is BLOCKED; else `review` when a task is COMMITTED or MERGED; else `deployed` when a task is DEPLOYED; else `done`.

#### Scenario: what needs the user outranks what shipped

- **WHEN** a done run left its tasks `DEPLOYED` and `BLOCKED`, or `DEPLOYED` and `COMMITTED`, or `DEPLOYED` and `[X]`
- **THEN** the outcomes are `blocked`, `review` and `deployed`

#### Scenario: an errored run

- **WHEN** a run ended in error with a task `DEPLOYED`
- **THEN** the outcome is `failed` and `text` is the run's error

#### Scenario: a summary

- **WHEN** a run on "Fix the calendar" ends with the result "  Opened PR #147.  " and a task committed
- **THEN** the push has `outcome: "review"` and `text: "Opened PR #147."`

### Requirement: Some finished runs push nothing

A finished run SHALL push nothing when it has no starter, when it was cancelled, when its agent id starts with `monitor:`, `github:`, `chat:` or `research-review:`, when it is an automation's job that ended `done`, or when its agent id starts with `health:` and it ended `done`. A failed health check and a failed automation job SHALL still push.

#### Scenario: a health check

- **WHEN** a run of `health:laptop` ends `done`, and another ends in error
- **THEN** the first pushes nothing and the second pushes

#### Scenario: a side chat

- **WHEN** a run of `chat:agent-1` ends, done or in error
- **THEN** nothing is pushed

### Requirement: Finished runs and alerts go through the push policy

Finished-run and `monitor-alert` pushes SHALL be judged against the user's policy and logged as `sent`, `held` or `dropped`. In order: a story logged as sent, held or digested in the last 72 hours SHALL be dropped unless the new push is more severe; a `critical` push SHALL be sent; in the quiet hours it SHALL be held; past the daily limit it SHALL be held; else it SHALL be sent. Severities rank `low`, `medium`, `high`, `critical`. Question and closed pushes SHALL skip the policy and the log.

#### Scenario: no policy

- **WHEN** a run finishes for a user with no policy set
- **THEN** it is pushed and logged as `sent` with the story `run:<job id>`

#### Scenario: a repeat

- **WHEN** a story pushed as `high` three hours ago comes again as `high`, and then as `critical`
- **THEN** the first is dropped and the second is sent

#### Scenario: a question in the quiet hours

- **WHEN** a question is asked in the quiet hours of a user whose daily limit is used up
- **THEN** it is pushed at once and nothing is logged

#### Scenario: a story already waiting for the digest

- **WHEN** a story that is held comes again at the same severity
- **THEN** it is dropped, so the digest lists it once

#### Scenario: a critical push in the quiet hours

- **WHEN** a `critical` push that is not a repeat comes in the quiet hours
- **THEN** it is sent

### Requirement: Quiet hours are read in the user's time zone

Quiet hours SHALL run from `start` up to, not including, `end`, both read as local time in the policy's `timeZone`, and MAY wrap past midnight. Equal `start` and `end`, no quiet hours, or a zone the server does not know SHALL mean never quiet.

#### Scenario: a window over midnight

- **WHEN** quiet hours are 23:00 to 07:00 and the local time is 23:30, 03:00, 07:00 and 12:00
- **THEN** the first two are quiet and the last two are not

### Requirement: The daily limit counts pushes of their own

The daily limit SHALL be used up when the pushes logged as `sent` in the 24 hours before now number the limit or more. Pushes that were held, and pushes that went out inside a digest, SHALL NOT count; the digest itself counts as one. A limit of 0 or none SHALL mean no limit.

#### Scenario: two sent, limit two

- **WHEN** the limit is 2 and two pushes went out in the last 24 hours
- **THEN** a third is held

#### Scenario: a held push does not count

- **WHEN** the limit is 2, one push went out and one is held
- **THEN** a new one is sent

### Requirement: Held pushes go out later as one digest

Every five minutes the server SHALL look at each user with held pushes and, when they are outside their quiet hours and their daily limit has room, send one push for all of them and mark them `digested`. The digest SHALL be a `monitor-alert` with `monitorId: "push-digest"`, the name "1 notification waited" or "<n> notifications waited", and as `reason` the held titles as lines starting "• ", newest first, as many as fit in 600 characters, then "… and <n> more".

#### Scenario: after the quiet hours

- **WHEN** two runs finished at 23:00 in quiet hours of 22:00 to 07:00, and the digest runs at 03:00 and at 07:05
- **THEN** nothing goes at 03:00, and at 07:05 one push named "2 notifications waited" lists "• Task j2: failed" above "• Task j1: done"

#### Scenario: the limit is still full

- **WHEN** a push is held because the daily limit of 2 is used up and the digest runs
- **THEN** no digest is sent

### Requirement: The push log is kept for seven days

After each digest pass the server SHALL delete log entries older than 7 days, except those still held. A logged title SHALL be at most 500 characters.

#### Scenario: an old entry

- **WHEN** an entry logged as `sent` is 8 days old at a digest pass
- **THEN** it is deleted

### Requirement: A finished run's severity follows its outcome

A finished run SHALL be judged by the policy as story `run:<job id>` with the title "<run title or agent name>: <outcome>", at severity `high` when it failed or is blocked, `medium` when it waits on a review, and `low` otherwise.

#### Scenario: a done run

- **WHEN** run `j1` finishes with no tasks
- **THEN** it is logged as story `run:j1` with severity `low`

### Requirement: Alerts ride on the monitor-alert push

A monitor's alert SHALL be pushed as `type: "monitor-alert"` with `server`, `monitorId`, `name`, `value`, `reason`, `workspaceId`, `docId` and `blockId`, at severity `medium` and story `monitor:<id>:<value>` unless the caller names others. A stuck run SHALL use `monitorId: "watch:<job id>"` and story `watch:<job id>:<kind>`; a plan run `monitorId: "plan:<run id>"` and story `plan:<run id>:<moment>`, at `high` by default. Their names SHALL be at most 120 characters.

#### Scenario: the same reading twice

- **WHEN** monitor `m1` alerts with the value 42 twice and then with 43
- **THEN** two pushes go out and the middle one is logged as `dropped`

#### Scenario: a stuck run

- **WHEN** run `j1` is reported silent twice and then lost
- **THEN** two pushes go out, the first with `monitorId: "watch:j1"`, the run's title as `name`, and its note and block

### Requirement: A wf ai session pushes when it needs input or is done

When a `wf ai` session with a person becomes `needs-input` or `done`, the server SHALL push a `monitor-alert` with `monitorId: "session:<id>"`, a name (the session's title, else its task's title, else "<harness> <number>", at most 120 characters), the value "needs your input" or "is done", and the state's message (at most 300). `needs-input` SHALL go out at once; `done` SHALL go through the policy at `medium`. Each SHALL be off when the policy's `agentSessions.needsInput` or `.done` is false.

#### Scenario: waiting in the quiet hours

- **WHEN** a session titled "Fix the flaky test" needs input during quiet hours, and later is done
- **THEN** the first is pushed with the value "needs your input", and the second is held

#### Scenario: turned off

- **WHEN** `agentSessions.needsInput` is false and a session needs input
- **THEN** nothing is pushed; a session with no title that is done is still pushed, named "claude 1"

#### Scenario: working, or nobody's

- **WHEN** a session becomes `working`, or a session with no person needs input
- **THEN** nothing is pushed

### Requirement: A session push is a new story each time the state changes

The server SHALL log a `wf ai` session's push, also the `needs-input` one that skips the policy (as `sent`), under the story `session:<id>:<state>:<time the state was set>`, at severity `high` for `needs-input` and `medium` for `done`, so that a session that is done again later is not dropped as a repeat of the first time.

#### Scenario: done twice

- **WHEN** a session is done, works again, and is done a second time with a later state time
- **THEN** the second push has another story and is judged as new

### Requirement: The push policy is read and saved per user

`GET /api/registry/push-policy` SHALL answer `{policy}`, `{}` when none is set. `PUT` with `{policy}` SHALL save and answer it. A policy MAY hold `quietHours` (`start` and `end` as 24-hour `HH:MM`, `timeZone` of 1 to 100 characters), `dailyLimit` (a whole number from 0 to 1000) and `agentSessions` (`needsInput`, `done` booleans); each MAY be null. A policy that breaks these SHALL be refused with a message starting "policy:", an unknown zone with "policy: unknown time zone <zone>".

#### Scenario: a bad time

- **WHEN** a policy is saved with `quietHours.start` of "25:00"
- **THEN** it is refused with a message starting "policy:" that names `quietHours.start`

### Requirement: Settings offer the push policy

Settings > Notifications SHALL show phone notification settings read from the push policy: a quiet hours switch that saves 22:00 to 07:00 in the browser's time zone, the two times, a daily limit that saves on Enter or on leaving the field, and one switch each for "Agent session needs you" and "Agent session is done", both on unless set false. A limit that is not a whole number from 0 to 1000 SHALL be refused. The section SHALL NOT show with no registry or with the flag `enable_push_policy` off.

#### Scenario: turning quiet hours on

- **WHEN** the quiet hours switch is turned on
- **THEN** the saved policy has quiet hours 22:00 to 07:00 in the browser's zone

#### Scenario: a bad limit

- **WHEN** "1001", "-1" or nothing is typed as the limit
- **THEN** it is not saved

### Requirement: The Android app registers with every server it is signed in to

One second after the list of signed-in servers changes, and when it is not empty, the app SHALL register its Firebase token with each of them, asking for the notification permission first on Android 13 and later and registering whatever the answer. It SHALL remember the list, and SHALL re-register with every server on it when Firebase changes the token. A build with no Firebase project SHALL register nowhere. Signing out SHALL unregister the token at that server and take it off the list.

#### Scenario: the permission is refused

- **WHEN** the user refuses the notification permission on first sign-in
- **THEN** the token is still registered with the server

#### Scenario: a build without Firebase

- **WHEN** the app has no Firebase token
- **THEN** registering answers `{token: null, registered: []}`

### Requirement: The phone ignores pushes from servers it has signed out of

The app SHALL show a question, a finished run or an alert only when the push's `server` is on its list of signed-in servers, compared by scheme, host and port. A question push with no `server`, `workspaceId`, `jobId` or `questionId` SHALL be ignored.

#### Scenario: a server the phone signed out of

- **WHEN** a question push arrives from a server that is no longer on the list
- **THEN** no notification is shown

### Requirement: Nothing is shown without the notification permission

On Android 13 and later the app SHALL post no question, sent, finished-run or alert notification while the notification permission is not granted. The push is dropped on the phone; a question still waits in the app.

#### Scenario: the permission was refused

- **WHEN** a question push arrives on Android 13 with the notification permission refused
- **THEN** no notification is shown

### Requirement: A waiting question is a notification with answer buttons

The app SHALL show one notification per question (channel "Agents waiting on you"), titled the run's title, else "<agent> wants permission" or "<agent> asks you", with the question, the reason and a permission's tool input. A permission SHALL have the buttons Allow, Deny and Ask; a question its first two choices and Reply, which offers every choice. A locked phone SHALL show only the title and "Unlock to see it and answer.", and every button SHALL need the phone unlocked (Android 12 and later).

#### Scenario: a permission

- **WHEN** a permission "Allow Bash?" is shown
- **THEN** its buttons are Allow, Deny and Ask, of which only Ask opens the app, and all need the phone unlocked

#### Scenario: a question with choices

- **WHEN** a question "Which branch?" with the choices `main` and `dev` is shown
- **THEN** its buttons are `main`, `dev` and Reply

### Requirement: A button answers the question without opening the app

Allow SHALL send `{allowed: true}`, Deny `{allowed: false}`, a choice `{answer: <choice>}` and a typed reply `{answer: <text>}` to the question's answer endpoint. On success the notification SHALL say what was sent, ending "it carries on from here.", and clear itself after 4 seconds. On a 400 or 404 it SHALL show the server's message and clear the same way. On any other failure the question SHALL be shown again with "Not sent: <reason>", which is "no connection" when the server was not reached.

#### Scenario: answered elsewhere first

- **WHEN** Allow is pressed for a question that was already answered and the server answers 400
- **THEN** the notification shows the server's message and goes away

#### Scenario: no connection

- **WHEN** Deny is pressed with no network
- **THEN** the question is shown again with "Not sent: no connection"

#### Scenario: an empty typed reply

- **WHEN** Reply is sent with only spaces typed
- **THEN** nothing is sent and the question stays as it was

#### Scenario: a typed reply on a permission

- **WHEN** a permission notification posted by an older build sends the typed reply "use rg"
- **THEN** `{allowed: false, answer: "use rg"}` is sent and the notification says "Denied with your note - it carries on from here."

#### Scenario: allowed

- **WHEN** Allow is pressed and the server takes the answer
- **THEN** the notification says "Allowed - it carries on from here." and clears itself after 4 seconds

### Requirement: Ask opens a chat about the question

The Ask button, and "Not sure? Ask about this first" on the question's screen, SHALL open the app on the Agents page for the run with the question named (`/agents?job=<job>&ask=<question>`), leaving the question waiting and its notification in place.

#### Scenario: pressing Ask

- **WHEN** Ask is pressed on the permission `test-permission` of run `job-1` in workspace `ws-1`
- **THEN** the app opens with a target naming `ws-1`, `job-1` and `askQuestionId: "test-permission"`

### Requirement: Pressing the notification opens the whole question

Pressing a question's notification SHALL open a screen that reads the question back from the server and shows its full text and tool input: file edits as a diff, other tools as their description, command and fields. A permission SHALL offer Allow, Allow all and Deny with an optional note; a question its choices and a typed answer. The app lock SHALL guard the screen. After an answer it SHALL move on to the next question still waiting in the notifications, or close.

#### Scenario: several approvals waiting

- **WHEN** one question is answered on the screen and another is still in the notifications
- **THEN** the second opens in its place with a line saying what happened to the first

#### Scenario: allow all

- **WHEN** "Allow all" is pressed with the note empty
- **THEN** `{allowed: true, allowAll: true}` is sent

### Requirement: The question screen says when there is nothing left to answer

When the question read back is already answered the screen SHALL say "Already answered."; when its run is not `running`, "This run is <status>; it's no longer waiting."; when the server answers 404, "This run is gone."; and SHALL remove the question's notification. When the server cannot be reached it SHALL show what the push carried, with "Offline - showing what the notification carried." or the server's error.

#### Scenario: the run was cancelled

- **WHEN** the screen opens for a question whose run is `cancelled`
- **THEN** it says "This run is cancelled; it's no longer waiting." and the notification is removed

### Requirement: A closed push removes the question's notification

On `agent-question-closed` the app SHALL remove the notification of each question id named, whichever server sent it.

#### Scenario: answered on the web

- **WHEN** a closed push names `q1` and `q2`
- **THEN** the notifications for `q1` and `q2` are removed

### Requirement: A finished run gets a quieter notification

The app SHALL show `agent-finished` on the channel "Agent runs finished", one notification per run, titled "<Done, Ready for review, Deployed, Blocked or Failed>: <run title, else agent name, else Agent run>" with the push's text. On a locked phone the text SHALL be replaced by "Unlock to see it." Pressing it SHALL open the run on the Agents page.

#### Scenario: a run waiting on review

- **WHEN** an `agent-finished` push has `outcome: "review"` and the title "Fix the calendar"
- **THEN** the notification is titled "Ready for review: Fix the calendar" and opens `/agents?job=<its job>`

### Requirement: An alert gets one notification per source

The app SHALL show `monitor-alert` on the channel "Monitor alerts" with the alert's name as title and "<value> · <reason>" as text, one notification per `monitorId`, so that a newer alert replaces the older. Pressing it SHALL open the note at its block, or the Agents page when the alert names no note.

#### Scenario: a newer reading

- **WHEN** two alerts arrive for the same `monitorId`
- **THEN** one notification is shown, with the newer one's text

### Requirement: The phone's own calls are signed in without the app open

The phone's calls outside the WebView (registering, reading and answering a question) SHALL carry the stored sign-in token as a bearer, or the stored session cookie's value when there is none. On a 401 with a token of three dot-separated parts it SHALL refresh it once through `POST /api/auth/native/refresh`, store the new one, and retry. With nothing stored the call SHALL fail with "Not signed in to <server> on this phone."; a failed refresh, with "Signed out - open NotesGraph to sign in again."

#### Scenario: answering long after the app was open

- **WHEN** Allow is pressed with an expired token and the refresh succeeds
- **THEN** the answer is sent with the new token and the new token is stored

#### Scenario: signed in by a session cookie only

- **WHEN** the phone has only a session cookie stored and the server answers 401
- **THEN** no refresh is tried and the call fails with the server's message, or "HTTP 401" when it has none
