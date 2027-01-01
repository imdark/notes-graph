# run-review Specification

## Purpose
What a person can do with an agent run once it has ended: see what it changed, approve or undo its work, ask about it in a chat, rate it, open the files it sent back, and give someone a public read-only link to it. It also covers the "Review recent runs" button, which starts an agent that reviews the last days of runs. Queuing, running and re-running a run are in `agents/agent-run-lifecycle`; the questions a run asks while it works are in `agents/run-questions-and-approvals`.

## Requirements

### Requirement: A run's changes can be read by workspace readers

`GET /api/registry/workspaces/:workspaceId/jobs/:jobId/changes` SHALL answer `{changes}` with the record the run's last report left (`runners/runner-protocol`), or `null` when there is none, to a user with `Workspace.Read`. An unknown job SHALL be answered 404 with "Resource not found.". A read of one job (`GET .../jobs/:jobId`) SHALL carry the same `changes`; job listings SHALL leave it out.

#### Scenario: a run with a record

- **WHEN** a job was ended with `changes: {notes: {created: [{docId: "d1", title: "Findings"}]}}` and it is read as one job
- **THEN** the job carries that `changes` object

#### Scenario: a listing

- **WHEN** the same job appears in a job listing
- **THEN** it has no `changes` field

#### Scenario: a run that recorded nothing

- **WHEN** a job with no record is read as one job
- **THEN** `changes` is `null`

### Requirement: The cloud runner records the notes and files a run changed

The cloud runner SHALL build a run's `changes` from its tool calls that succeeded: `notes.created` from `create_document`, `notes.linked` from `link_document`, `notes.edited` from the NotesGraph tools `update_document`, `update_document_meta`, `update_block`, `replace_text`, `delete_blocks` and `update_task`, and `files` (`path`, `before`, `after`) from `Edit`, `MultiEdit`, `Write` and `NotebookEdit`. A note the run created SHALL NOT also be listed as edited.

#### Scenario: notes created, edited and linked

- **WHEN** a run creates a note, edits another twice and links the two, and one more edit fails
- **THEN** the record lists the created note once, the edited note once, the link once, and nothing for the failed call

### Requirement: A tool call that did not succeed records nothing

The cloud runner SHALL record nothing for a tool call that ended in an error, and nothing for a NotesGraph tool call whose result is JSON with `success: false`.

#### Scenario: a failed edit

- **WHEN** a run's `update_block` call ends in an error
- **THEN** the note is not listed as edited

#### Scenario: file paths

- **WHEN** a run edits a file inside its working directory by absolute path
- **THEN** the record gives the path relative to the working directory

#### Scenario: nothing changed

- **WHEN** a run makes no such call and has no git changes
- **THEN** no `changes` is reported

### Requirement: The cloud runner's change record is bounded

The cloud runner MUST cut each recorded `before` and `after` text to 8,000 characters (ending "… (cut)"), keep at most 100 created notes, 100 edited notes, 100 links and 50 file edits, and keep the whole record within 200,000 characters of JSON by dropping, in order, the git patch (marking `truncated`), file edits from the end, notes (edited, then linked, then created), and last all but the first 100 entries of `git.stat` and the last 100 of `git.commits`.

#### Scenario: long texts and long lists

- **WHEN** a run writes a file of more than 8,000 characters and edits more than 50 files
- **THEN** the recorded text is cut and 50 file edits are kept

### Requirement: The cloud runner records what a run did in git

For a run that started in a git checkout, the cloud runner SHALL add `git` to the record: `base` (the commit it started from), `head`, `branch` when one is checked out, `commits` since the base (short sha and subject, oldest first), `stat` (path, lines added and removed) and `patch`, the diff of the working tree against the base with untracked files added as new files. With no commits and no diff, or when git fails, `git` SHALL be left out.

#### Scenario: commits, uncommitted edits and untracked files

- **WHEN** a run commits one change, leaves another uncommitted and adds an untracked file
- **THEN** `git` lists the commit, the stat covers all three files, and the patch holds the diff of each

#### Scenario: outside a checkout

- **WHEN** a run works in a directory that is not a git checkout
- **THEN** the record has no `git`

### Requirement: The recorded git diff is bounded

The cloud runner MUST cut `git.patch` to its first 60,000 characters and set `git.truncated` when it does, MUST read at most 200 untracked files into the stat and the patch, and MUST give each git command at most 20 seconds.

#### Scenario: a very large diff

- **WHEN** a run's diff against its base is longer than 60,000 characters
- **THEN** the record's patch holds the first 60,000 characters and `truncated` is true

### Requirement: An ended run's window shows what it changed

The run window SHALL offer a Changes tab only for a run that has ended and is not a chat about a run. The tab SHALL show the run's answer as Markdown (or "It finished without saying what it did."), then the notes it created, the notes it edited and the links it added, each note as a link that opens it, then the commits and the diff per file. Recorded file edits SHALL be shown only when the record has no git patch. A file's diff SHALL show its first 400 lines until "Show all" is pressed.

#### Scenario: a run with a git diff and recorded edits

- **WHEN** an ended run's record has both a git patch and file edits
- **THEN** the tab shows the commits and the diff, and not the recorded edits

#### Scenario: a diff that lost files to the cap

- **WHEN** the record's `stat` names files the patch does not hold, or `truncated` is true
- **THEN** the tab lists those files as "Also changed, diff too large to keep" and says the diff was cut to fit

### Requirement: The Changes tab says why there is nothing to show

The Changes tab SHALL say "This run didn't record what it changed" for a run that never became a device or cloud job, "No record of what it changed" for a device or cloud job whose record is `null`, and "It changed no notes or files." for a record with no notes, file edits, commits, stat or patch. When `filesDropped` is set it SHALL say the file edits were too large to keep.

#### Scenario: an empty record

- **WHEN** a run's record holds empty note lists and no files or git
- **THEN** the tab says "It changed no notes or files."

### Requirement: A run that finishes waits for its reader's review

The app SHALL mark a run as waiting for review when it ends as done while it was running. It SHALL NOT mark a run that failed or was stopped, a chat about a run, a step of a plan, an automation's run, or a run whose record is corrected after the fact. Starting a new run of the same agent on the same note SHALL clear the earlier run's mark. The mark is kept on the run's synced record, so it shows on the reader's other devices.

#### Scenario: done, failed and stopped

- **WHEN** three running runs end as done, error and cancelled
- **THEN** only the done one waits for review

#### Scenario: a run settled again later

- **WHEN** a run that already ended as done is recorded as done again
- **THEN** it is not put up for review

#### Scenario: a new run takes over

- **WHEN** agent `a` and agent `b` each have a run on note `d` waiting for review and agent `a` starts again on `d`
- **THEN** agent `a`'s earlier run no longer waits, and agent `b`'s still does

### Requirement: A run waiting for review can be approved, read, asked about or undone

A run waiting for review SHALL be shown as a "Done · review" card with its summary and the actions Approve, Review changes (opens the Changes tab) and Ask (opens the Ask tab), and as a "Waiting for your review" bar in its window. Approve SHALL clear the mark. Undo SHALL be offered only in the browser tab that ran the run and still holds the note as it was before; it SHALL put the note back to that state, undoing every change made since, and then clear the mark.

#### Scenario: approving

- **WHEN** the reader presses Approve on a run waiting for review
- **THEN** the run no longer waits for review

#### Scenario: a run made on another device

- **WHEN** a run waiting for review is opened in a tab that did not run it
- **THEN** Approve, Review changes and Ask are offered and Undo is not

### Requirement: The app announces a run that starts waiting for review

When a run starts waiting for review and ended no more than 2 minutes ago, the app SHALL show a notice titled "<run name> is done — review it" for 20 seconds, with its summary cut to 280 characters and the actions Approve and Review (which opens the Agents page). When the app's window is not focused it SHALL also raise a system notification, asking for permission the first time. Each run SHALL be announced once per open app.

#### Scenario: a run that ended long ago

- **WHEN** the app opens and a run that ended an hour ago is still waiting for review
- **THEN** its card is shown and no notice is raised

### Requirement: An ended run can be asked about in a chat

The run window SHALL offer an Ask tab for a run that has ended. The chat SHALL open with a record of the run: its name, when and where it started, how it ended (with the error for a failed run), what it was given, its answer cut to 6,000 characters, and its transcript without time stamps, cut to its last 12,000 characters. For a device or cloud run the transcript and answer SHALL be read from the server; for a run in the browser, from that browser.

#### Scenario: a finished run

- **WHEN** the reader asks about a finished run that has an input, an answer and a transcript
- **THEN** the chat is given all three and is told the run finished

#### Scenario: a failed run with no full answer

- **WHEN** the reader asks about a failed run
- **THEN** the chat is told "It failed:" with the error, and the run's summary stands in for its answer

#### Scenario: a long answer

- **WHEN** the run's answer is longer than 6,000 characters
- **THEN** the chat is given its first 5,999 characters and "…"

### Requirement: The chat about a run is answered where the run ran

A chat about a run that became a device or cloud job SHALL be answered on that device, as the model the run ran as (a `workflow` run as `claude-code`), each turn as a job of at most 20 steps, even when the run's agent no longer exists. A chat about any other run SHALL be answered by the run's agent; when that agent no longer exists the chat SHALL fail with "The agent that ran this (<name>) no longer exists, so there is no one to ask."

#### Scenario: a subtask run with no saved agent

- **WHEN** the reader asks about a device run whose agent id matches no saved agent
- **THEN** the chat is answered on the run's device with the run's model

#### Scenario: an in-browser run whose agent was deleted

- **WHEN** the reader asks about a run that ran in the browser and whose agent has been deleted
- **THEN** the chat fails, naming the agent that ran it

### Requirement: A chat about a run is kept as a row of its own

The first question SHALL create a row in the run list titled "Ask: <run title>", linked to the run, whose Log tab holds each question (prefixed "? ", with the names of attached files) and answer with the time it was sent, and the error of a turn that failed (prefixed "✗ "). Opening the Ask tab again SHALL go on with the run's newest chat. When the run a chat was about has been deleted, the chat's Ask tab SHALL say it cannot go on and that what was said is in the Log tab.

#### Scenario: a question and its answer

- **WHEN** a question is asked and answered
- **THEN** the chat's log holds the question line starting "? " and the answer, each stamped with its time

#### Scenario: a turn that failed

- **WHEN** a turn ends with an error
- **THEN** the log ends with a line starting "✗ " and the error

### Requirement: The chat can hand its text to a new run that continues the work

The Ask tab of an ended run SHALL offer "Continue the run": what is typed starts a new run of the same agent on the same target, titled "Continue: <task or run title>", and the chat says whether it continued in the run's own session or in a new run. With nothing typed the new run SHALL be told to finish the earlier work.

#### Scenario: nothing typed

- **WHEN** the reader presses Continue the run with an empty message on a run that ran on the cloud runner
- **THEN** the new run's brief ends with "Finish what the earlier run set out to do."

#### Scenario: nothing typed on a device run

- **WHEN** the reader presses Continue the run with an empty message on an ended run that ran as a job on a laptop
- **THEN** the brief ends with "Finish what you set out to do."

### Requirement: A continued run reads the earlier run's session or its record

A continued device run not on the cloud runner SHALL go on in its own session on that device: its brief holds only the chat (its last 4,000 characters) and the request, and names the job it continues. Any other continued run SHALL be a new run whose brief is the task followed by the earlier run's record: how it ended, its transcript (its last 40,000 characters), its answer (6,000 characters), the chat (its last 4,000 characters) and the request.

#### Scenario: a device run

- **WHEN** the reader continues an ended run that ran as a job on a laptop
- **THEN** the new run names that job as the one it continues and reads only the chat and the request

#### Scenario: a cloud or in-browser run

- **WHEN** the reader continues an ended run that ran on the cloud runner or in the browser
- **THEN** the new run reads the task followed by "## This continues an earlier run" with the earlier transcript, answer, chat and request

#### Scenario: the task can no longer be read

- **WHEN** the run's note cannot be read when it is continued
- **THEN** what the earlier run was given stands in for the task

### Requirement: Continuing is refused when the agent or the target is gone

Continuing a run SHALL fail with "<agent name> has been deleted, so there is no agent to continue it." when the run has no saved agent and none can be rebuilt from its job, and with "Which blocks the run was on wasn't recorded, so it can't be continued. Select them and run the agent with Ctrl/⌘ K." when its target cannot be told.

#### Scenario: an in-browser run whose agent was deleted

- **WHEN** the reader continues a run that ran in the browser and whose agent has been deleted
- **THEN** the continue fails and no run starts

#### Scenario: a shell command job

- **WHEN** the reader continues a device run with no saved agent whose job ran a shell command
- **THEN** no agent is rebuilt for it and the continue fails

### Requirement: The starter rates an ended run

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/rating` with `{rating, note}` SHALL set the run's rating to `up` or `down`, or clear it with `null`, and answer `{job}`. It needs `Workspace.Read`. A job's `rating` SHALL read `{value, note, at}`, with `at` in epoch seconds, or `null` when it has none or holds any other value.

#### Scenario: a down rating with a note

- **WHEN** the starter rates an ended run `down` with the note "  It opened the PR against main, not stage.  "
- **THEN** the job's rating is `down` with the note trimmed and a time

#### Scenario: a rating taken back

- **WHEN** the starter rates a run `up` and then sends `rating: null`
- **THEN** the job's rating is `null`

### Requirement: Only the starter rates, and only an ended run

The server SHALL refuse, in this order, a rating of an unknown job (404 "No job '<id>' in this workspace"), one from a user other than the starter of a run that has one ("Only the person who started this run can rate it."), one of a run whose status is not `done`, `error`, `cancelled` or `moved` ("A run is rated once it has ended."), and a `rating` that is not `up`, `down` or `null` ("rating must be 'up', 'down' or null").

#### Scenario: refused ratings

- **WHEN** someone else rates the run, or the run is still running, or the rating is "meh"
- **THEN** each is refused and the rating does not change

### Requirement: A rating's note is short and kept only with a rating

The server SHALL keep a rating's `note` only when a rating is set and the note is a string, trimmed and cut to 2,000 characters; an empty note SHALL be kept as `null`. Clearing the rating SHALL clear the note and the time.

#### Scenario: a blank note

- **WHEN** the starter rates a run `down` with a note of spaces only
- **THEN** the rating is kept with a `null` note

### Requirement: The app asks how an ended device run went

With the `enable_run_rating` flag on, the Log tab of an ended device or cloud run SHALL ask "How did this run go?" with Good and Not right. Good SHALL save at once. Not right SHALL first ask "What was wrong?" (optional, at most 2,000 characters) and save on Save; Escape or Cancel SHALL leave without saving. A saved rating SHALL be shown with Undo, which clears it. A refused save SHALL show the server's reason and keep the buttons.

#### Scenario: Good

- **WHEN** the reader presses Good
- **THEN** the rating `up` is sent and the row reads "You marked this run good." with Undo

#### Scenario: Not right

- **WHEN** the reader presses Not right, types a line and presses Save
- **THEN** the rating `down` is sent with that line as its note

#### Scenario: a refused save

- **WHEN** the server refuses the rating
- **THEN** "Couldn't save the rating" is shown with the reason, and Good and Not right are still there

### Requirement: The files a run sent back are listed with the run

`GET /api/registry/workspaces/:workspaceId/jobs/:jobId/artifacts` SHALL answer `{artifacts}`, oldest first, to a user with `Workspace.Read`, and 404 for an unknown job. Each artifact SHALL carry `id`, `key`, `name`, `mime`, `size` in bytes, `createdAt` in epoch seconds and `url`, which is `/api/workspaces/:workspaceId/blobs/<key>` with the key URL-encoded. A read of one job SHALL carry the same list as `artifacts`; a listing of jobs SHALL NOT.

#### Scenario: one file sent

- **WHEN** a running job sent `preview.mp4` of 9 bytes and its artifacts are listed
- **THEN** the list holds one artifact whose key starts `agent-`, ends `-preview.mp4` and has no `/`, with `size` 9 and a `url` under the workspace's blobs

### Requirement: A video run's cut list is shown as cards

With the `enable_cuts_tab` flag on, the run window SHALL have a Cuts tab when the run sent a cut list: the newest JSON file with the word `edl` in its name, such as `edl.json` or `edit-edl.json`. The tab SHALL show one card per cut, in the list's order, with a frame from the middle of the cut, its number and beat, source, in and out points, and reason.

#### Scenario: a preview sent while the window is open

- **WHEN** a running run's cut list is on screen without a video and the run then sends `preview.mp4`, writing nothing to its log
- **THEN** the video appears and the cards can be pressed, without a reload

#### Scenario: a run with no cut list

- **WHEN** a run sent a video and no cut list
- **THEN** its window has no Cuts tab

### Requirement: A cut's card plays its part of the preview

Pressing a card SHALL play its part of the newest video with `preview` in its name, or else the newest video, and pause at the cut's end, also when the reader pauses midway and plays on. Moving the video out of the cut, or playing it with its own controls, SHALL let it run on, with the card of the cut on screen marked.

#### Scenario: a card is pressed

- **WHEN** the cuts last 2, 3 and 4 seconds and the reader presses the second card
- **THEN** the preview plays from 2 to 5 seconds and pauses

### Requirement: The Cuts tab says when its cards can't be trusted or played

When the video's length differs from the cuts' total by more than 0.1 seconds plus 0.05 seconds per cut, the tab SHALL give both lengths and say the cards may play the wrong part. With no video, or one that will not play, the tab SHALL say so and show the cards disabled. A cut list that can't be fetched or read SHALL be reported with the reason and Try again, and one with no cuts SHALL say it has none yet.

#### Scenario: a preview of another cut

- **WHEN** the cuts last 9 seconds and the preview lasts 5
- **THEN** the tab gives both lengths and says the preview may be from another cut list

#### Scenario: a cut list cut off midway

- **WHEN** the newest cut list is not valid JSON
- **THEN** the tab reads "Couldn't read edl.json: it is not valid JSON." with Try again

### Requirement: A run's starter can make a public link to it

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/share` SHALL make a public link to the run and answer `{share: {token, url, sharedAt}}`, where `url` is the server's address followed by `/share/run/<token>`. The caller needs `Workspace.Read` and must be the run's starter or hold `Workspace.Settings.Update`; others SHALL be refused with "Only the person who started this run can share it.". An unknown job SHALL be answered 404. The token SHALL be 24 random bytes in URL-safe base64.

#### Scenario: the starter shares a run

- **WHEN** the run's starter posts to its share route
- **THEN** the answer carries a token, a URL ending `/share/run/<token>` and the time it was shared

#### Scenario: another member

- **WHEN** a member who did not start the run and may not change workspace settings posts to its share route
- **THEN** the request is refused and no link is made

### Requirement: A link shows a copy taken when it was shared

Sharing SHALL store a copy of the run as it is at that moment: its title, status, transcript, result, error, and every entry of its question record as `kind`, `text`, `answer` and `allowed`. The link SHALL show that copy, not the live run. The device, instructions, context and the detail of a question (a permission's tool input) SHALL NOT be copied.

#### Scenario: the run goes on after it was shared

- **WHEN** a running run is shared and then writes more to its transcript
- **THEN** the link still shows the transcript as it was when shared

### Requirement: The copy is redacted before it is stored

The server SHALL redact the title, transcript, result, error and each question's text and answer before storing the copy. PEM private keys become `<private-key>`; JWTs `<jwt>`; bearer and basic tokens, GitHub, Slack, Google and `sk-` tokens `<token>`; AWS access key ids `<aws-key>`; `user:password@` in URLs and values after names such as password, secret, token, api key, auth, session, cookie or private key `<redacted>`; and email addresses `<email>`.

#### Scenario: a transcript holding a token

- **WHEN** a run whose transcript holds a bearer token and an email address is shared
- **THEN** the copy holds `<token>` and `<email>` in their place

#### Scenario: a transcript holding a private key

- **WHEN** a run whose transcript printed a PEM private key over several lines is shared
- **THEN** the copy holds `<private-key>` in its place, and the text around it

#### Scenario: a longer name that ends in password

- **WHEN** a run whose transcript holds `DB_PASSWORD=hunter2xx` is shared
- **THEN** the copy holds `DB_PASSWORD=<redacted>`

### Requirement: Sharing again refreshes the copy and keeps the link

Posting to the share route of a run that already has a link SHALL replace the stored copy with the run as it is now and SHALL keep the same token, so a link already sent shows the newer copy. `sharedAt` SHALL be the time of the last refresh.

#### Scenario: a refresh

- **WHEN** a shared run is shared again after it ended
- **THEN** the same token now shows the ended run, with a later `sharedAt`

### Requirement: A run's link can be read and turned off

`GET .../jobs/:jobId/share` SHALL answer `{share}` with the run's link, or `null` when it has none or the job is unknown, to a user with `Workspace.Read`. `DELETE .../jobs/:jobId/share` SHALL delete the link and its copy and answer `{ok}`, true when there was one; it is allowed to the same people as sharing, and answers 404 for an unknown job. A deleted link SHALL stop working at once.

#### Scenario: no link yet

- **WHEN** a member reads the share of a run that was never shared
- **THEN** the answer is `{share: null}`

#### Scenario: an unknown job

- **WHEN** a member reads the share of a job id the workspace does not have
- **THEN** the answer is `{share: null}`, not a 404

#### Scenario: turning a link off

- **WHEN** the starter deletes the run's share and the old link is opened
- **THEN** the delete answers `{ok: true}` and the link is answered 404

### Requirement: Links follow the workspace's sharing setting

The server SHALL refuse to make or refresh a link when sharing is turned off for the workspace ("Sharing is turned off for this workspace."), and SHALL answer every existing link of that workspace as not found while sharing is off.

#### Scenario: sharing turned off later

- **WHEN** a run is shared and the workspace then turns sharing off
- **THEN** the link is answered 404 until sharing is turned on again

### Requirement: Anyone with the link can read the copy

`GET /api/registry/shared-runs/:token` SHALL need no sign-in and SHALL answer `{run: {title, status, log, result, error, questions, sharedAt}}` from the stored copy. An unknown token SHALL be answered 404 with "This link was turned off or never existed.". The route SHALL be rate limited by the server's default throttle (120 requests per 60 seconds unless configured otherwise) and SHALL answer 404 when the registry API is disabled.

#### Scenario: a valid token

- **WHEN** a signed-out client requests a shared run by its token
- **THEN** it receives the stored copy and nothing else about the job

#### Scenario: an unknown token

- **WHEN** a client requests a token that matches no link
- **THEN** the answer is 404 with "This link was turned off or never existed."

### Requirement: The app shows a shared run on its own page

The page `/share/run/:token` SHALL show, without sign-in, the copy's title (or a placeholder when it has none), its status, that it is a snapshot and when it was taken, then the error, the result, each question with its answer (allowed or denied for a permission, a placeholder when unanswered) and the transcript. It SHALL show a not-found message for a 404 and a load-failed message with the reason for any other failure.

#### Scenario: a link that was turned off

- **WHEN** the page is opened with a token the server answers 404 for
- **THEN** it shows the not-found message and no run

### Requirement: The run window manages the link of a device run

The run window SHALL offer Share only for a run that became a device or cloud job. Share SHALL make the link and copy its URL to the clipboard. Once a run has a link the window SHALL show the URL and when its copy was taken, with actions to copy it, to refresh the copy (which copies the URL again) and to turn the link off. A failure SHALL be shown with the server's reason.

#### Scenario: a run in the browser

- **WHEN** the window of a run that never became a job is opened
- **THEN** no Share action is offered

### Requirement: Review recent runs starts an agent on a to-do

With the `enable_run_review` flag on, the Agents page SHALL offer "Review recent runs". Pressing it SHALL add an unticked to-do "Review agent runs from the last 3 days (<UTC date>)" to the note titled "Run reviews" (made when none exists outside the trash), start the "Run review" agent on that to-do, and open the run's log. The agent SHALL be found by that name, else by its instructions, else made as a personal agent that runs Claude Code on the cloud runner with at most 80 steps.

#### Scenario: the first review

- **WHEN** the button is pressed in a workspace with no "Run reviews" note and no "Run review" agent
- **THEN** the note is created, the to-do is added to it, the agent is created from the template and started on the to-do

#### Scenario: the to-do's text

- **WHEN** the button is pressed at 2026-11-26T20:00:00Z
- **THEN** the to-do reads "Review agent runs from the last 3 days (2026-11-26)"

#### Scenario: a later review

- **WHEN** the button is pressed and the note exists
- **THEN** no note is created and the to-do is added to the existing one

#### Scenario: a renamed agent

- **WHEN** the agent was renamed but keeps the review instructions
- **THEN** it is the agent that is started

### Requirement: The run review agent only reviews

The Run review agent's instructions SHALL tell it to list the runs with `list_agent_runs`, check what is live with `deploy_info`, write its findings under the to-do with one to-do per follow-up, and not to merge, close, deploy, re-run or delete anything or edit code, with one exception: it may push a branch that has unpushed commits to origin under its own name.

#### Scenario: the template

- **WHEN** the review agent is created
- **THEN** its instructions name `list_agent_runs` and `deploy_info` and say "Do not merge, close, deploy"
