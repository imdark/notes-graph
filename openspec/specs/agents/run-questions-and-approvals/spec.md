# run-questions-and-approvals Specification

## Purpose
What a run asks the person who started it, and what that person may tell it while it works. A run asks a question (free text or choices) or a permission (may it use this tool with this input). The server decides on the spot which permissions need no person: the run's own tools, a research run's reads of public pages, anything once "Allow all" is on, and refusals for a read-only run. The rest wait for the starter, who answers, allows all, or sends the run a message. The runner's side of these calls is in `runners/runner-protocol`; phone notifications are in `apps/agent-push-notifications`.

## Requirements

### Requirement: Only a running run can ask, and what it asks is bounded

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/questions` SHALL need `Workspace.Read` and record a question only for a job whose status is `running`, and otherwise refuse with "Job '<id>' is <status>, not running". `kind` SHALL be `question` (the default) or `permission` ("kind must be one of question, permission"), and `text` SHALL NOT be empty ("text is required"). The server SHALL keep at most 4,000 characters of `text` and 200,000 of `detail`, and SHALL answer `{question}`.

#### Scenario: a running run asks

- **WHEN** a running job posts a question with only `text`
- **THEN** the answer is a question of kind `question` with that text and no `answeredAt`

#### Scenario: a finished run asks

- **WHEN** a job whose status is `done` posts a question
- **THEN** it is refused with a message that the job "is done, not running"

### Requirement: A refusal's status code says what kind it is

The endpoints of this spec SHALL answer 403 when the caller is not the person who started the run, 404 with "No job '<id>' in this workspace" for a job that is not in the workspace, 404 with "No question '<id>' on job '<jobId>'" for a question that is not that job's, 409 for a question or a taking of messages from a claim since lost (`runners/runner-protocol`), and 400 for every other refusal, each with the message this spec quotes.

#### Scenario: someone else, and a job that is not there

- **WHEN** a user who did not start a run answers its question, and the starter answers a question of job `ghost`, which is not in the workspace
- **THEN** the first answer is 403 with "Only the person who started this run can answer it." and the second is 404 with "No job 'ghost' in this workspace"

### Requirement: A question may offer choices and a permission has none

For kind `question` the server SHALL keep `options` as text, each trimmed and cut to 500 characters, with empty ones dropped and duplicates removed, at most 10. For a permission it SHALL keep no options: a permission is allowed or denied.

#### Scenario: choices are cleaned

- **WHEN** a question is posted with options `"  Yes, open the PR "`, `""`, `"No, stop here"`, `"Yes, open the PR"` and `7`
- **THEN** its options are `["Yes, open the PR", "No, stop here", "7"]`

#### Scenario: a permission with options

- **WHEN** a permission `Allow Bash?` is posted with options `["maybe"]`
- **THEN** it is recorded with no options

### Requirement: A question can show only the run's own files

For a `question`, the server SHALL read from `attachments` the first 6 different keys that are not empty and have no `/`, and SHALL keep of those only the keys of artifacts this job uploaded. A permission SHALL carry no attachments.

#### Scenario: another run's file is named

- **WHEN** a question "Approve this cut?" names its own artifact's key twice, `agent-other-job-final.mp4` and `has/slash.png`
- **THEN** its attachments are its own artifact's key, once

#### Scenario: a permission with attachments

- **WHEN** a permission is posted with an attachment key
- **THEN** it is recorded with no attachments

### Requirement: The run's own tools are allowed without asking

A permission whose text is exactly `Allow mcp__run__set_title?`, `Allow mcp__run__ask_user?` or `Allow mcp__run__log_decision?` SHALL be recorded as allowed on the starter's behalf and answered at once, at every access level. Nobody SHALL be asked.

#### Scenario: set_title, Bash, log_decision

- **WHEN** a run without "Allow all" asks `Allow mcp__run__set_title?`, then `Allow Bash?`, then `Allow mcp__run__log_decision?`
- **THEN** the first and third are recorded as allowed by its starter, and the second waits

### Requirement: A research run reads public pages with curl without asking

For a run whose model is `research`, a permission `Allow Bash?` whose command is a single `curl` that only reads (GET or HEAD, sends no data, writes no file), optionally piped into `head`, `tail`, `grep`, `jq` or `wc`, SHALL be recorded as allowed at once, at every access level, when every host it names is on the public internet: an address outside the private, loopback, link-local and reserved ranges, or a dotted name that resolves within 2 seconds only to such addresses.

#### Scenario: a read, a post and a metadata address

- **WHEN** a research run asks for `curl -s <public address> | head -50`, then `curl -s -X POST <public address>`, then `curl -s http://<link-local address>/latest/meta-data/`
- **THEN** only the first is recorded as allowed; the other two wait

#### Scenario: other agents

- **WHEN** a run whose model is `claude-code`, `workflow` or none asks for `curl -s <public address>`
- **THEN** it waits for the person

#### Scenario: a curl that follows redirects or writes a file

- **WHEN** the command is `curl -L https://example.com`, `curl -o page.html https://example.com` or `curl -d "a=1" https://example.com`
- **THEN** it is not taken as a read of a public page

#### Scenario: a host on the runner's own network

- **WHEN** the command reads `http://localhost:8080/`, an address in a private range, a bare name such as `http://server/api`, `http://printer.local/`, or a name that resolves to a private address
- **THEN** it is not taken as a read of a public page

### Requirement: A read-only run is refused a tool without anyone being asked

A permission from a run whose access level is `read` SHALL be recorded as denied at once, with the answer 'This agent can only read (its permission level is "read"); it may not use this tool.', unless it is one of the run's own tools or a research run's read of a public page. Nobody SHALL be asked. A question from such a run SHALL still go to the person.

#### Scenario: a note edit from a read-only run

- **WHEN** a run with access `read` asks `Allow mcp__notesgraph__update_document?`, then `Allow mcp__run__set_title?`, then the question "Which topic?"
- **THEN** the first is refused with a message that it "can only read", and the other two are not refused

#### Scenario: a read-only research run

- **WHEN** a research run with access `read` asks for `curl -s <public address>` and then `curl -s -d a=1 <public address>`
- **THEN** the first is allowed and the second is refused

### Requirement: After Allow all a permission is recorded as allowed, not asked

While a run has "Allow all" on (`allowAllTools`), a permission it asks SHALL be recorded as allowed by its starter and answered at once, unless it is one that always asks. A plain question SHALL still wait for the person: "Allow all" covers tools only.

#### Scenario: a tool and a question

- **WHEN** a run with "Allow all" asks `Allow Edit?` and then a plain question
- **THEN** the permission is recorded as allowed by the starter and the question waits

### Requirement: Deploying, spending, deleting and sending always ask

Neither "Allow all" nor the `full` level SHALL cover a permission that deploys, spends, deletes or sends to other people: Bash commands that deploy, publish, merge, force-push, delete files or data, discard git work, post where others read, or send data with `curl`; MCP tools named for deleting, paying or deploying; paid tools; and other servers' MCP tools named for sending. A Bash command that cannot be read whole (not JSON, or 200,000 characters or more) SHALL ask too.

#### Scenario: a deploy and a branch push

- **WHEN** a run with "Allow all" asks `Allow Bash?` for `scripts/deploy-bg.sh` and then for `git push -u origin feat/x`
- **THEN** the deploy waits and the push is recorded as allowed

#### Scenario: an email and a reply in a note

- **WHEN** a run with "Allow all" asks `Allow mcp__gmail__send_email?` and then `Allow mcp__notesgraph__reply_to_comment?`
- **THEN** the email waits and the reply is recorded as allowed

#### Scenario: commands that always ask

- **WHEN** the command is `scripts/deploy-bg.sh prod`, `gh pr merge 12 --squash`, `npm publish`, `rm -rf build`, `git push --force origin main`, `git reset --hard origin/main`, `terraform apply`, `gh pr comment 1 -b x` or `wf slack message "shipped"`
- **THEN** it always asks

#### Scenario: a risky command written another way

- **WHEN** the command is `"rm" -rf ~`, `sudo -u root "rm" -rf /srv/app`, `bash -c "git -C . reset --hard"`, `eval "git -C . reset --hard"`, or `ls` inside six nested `bash -c`
- **THEN** it always asks

#### Scenario: everyday commands

- **WHEN** the command is `ls`, `git status`, `git push origin feature`, `git push -u origin feat/x`, `rm file.txt`, `yarn test`, `curl https://example.com` or `git checkout -b fix/title`
- **THEN** "Allow all" covers it

#### Scenario: tools by name

- **WHEN** the tool is `mcp__stripe__create_payment`, `mcp__github__delete_file`, `mcp__slack__post_message` or `mcp__notesgraph__delete_document`; or `Edit`, `mcp__notesgraph__update_document`, `mcp__gmail__search_emails` or `mcp__whatsapp__list_messages`
- **THEN** the first four always ask and "Allow all" covers the others

#### Scenario: a command cut at the cap

- **WHEN** a Bash permission's detail is exactly 200,000 characters, or is not JSON with a string `command`
- **THEN** it always asks

### Requirement: Only the starter answers, and a question is answered once

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/questions/:questionId/answer` SHALL need `Workspace.Read` and SHALL let only the person who started the run answer ("Only the person who started this run can answer it."). A question already answered SHALL be refused with "That question has already been answered.", also when two answers arrive together. An unknown id, a message sent to the run and a decision-log row SHALL be refused with "No question '<id>' on job '<jobId>'".

#### Scenario: someone else answers

- **WHEN** a user who did not start the run answers its question
- **THEN** it is refused and nothing is recorded

#### Scenario: a second answer

- **WHEN** a question already answered "first" is answered "second"
- **THEN** it is refused with a message that it has "already been answered"

#### Scenario: a message or a decision is answered

- **WHEN** the starter posts an answer to the id of a message sent to the run, or of a decision-log row
- **THEN** it is refused with "No question '<id>'"

### Requirement: A permission is answered allow or deny and a question with text

For a permission the answer SHALL carry `allowed` as true or false ("allowed (true or false) is required for a permission") and MAY carry a note in `answer`. For a question it SHALL carry a non-empty `answer` ("answer is required"), kept trimmed. Notes and answers SHALL be cut to 20,000 characters. The server SHALL answer `{question}` as recorded.

#### Scenario: a text answer

- **WHEN** the starter answers a question with text that has spaces before and after it
- **THEN** the recorded answer is the text without those spaces

#### Scenario: a permission answered with text only

- **WHEN** the starter answers a permission with `answer: "sure"` and no `allowed`
- **THEN** it is refused; answering with `allowed: false` is recorded as a deny

### Requirement: Allow all given with an answer covers the rest of the run

An answer to a permission with `allowed: true` and `allowAll: true` SHALL turn "Allow all" on for the run and allow every other permission still open on it, except those that always ask, which stay open. `allowAll` with `allowed: false` SHALL be refused with "allowAll only goes with allowed: true" and record nothing.

#### Scenario: allow all

- **WHEN** the starter answers `Allow Bash?` with `allowed: true, allowAll: true`
- **THEN** the permission is allowed and the run has "Allow all"

#### Scenario: allow all with a deny

- **WHEN** the starter answers with `allowed: false, allowAll: true`
- **THEN** it is refused and nothing is recorded

#### Scenario: a deploy is open beside it

- **WHEN** `Allow Edit?` is answered with "Allow all" while `Allow Bash?` for `fly deploy` is also open
- **THEN** the deploy permission stays open

### Requirement: Allow all can be turned on before the run asks anything

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/allow-all` SHALL need `Workspace.Read` and SHALL let only the run's starter turn "Allow all" on ("Only the person who started this run can allow its tools."), for a run that has not ended ("Job '<id>' is <status>; there is nothing left to allow."). Permissions already open SHALL be allowed with it, except those that always ask. It SHALL answer `{job}` with `allowAllTools: true`.

#### Scenario: a queued run

- **WHEN** the starter posts allow-all for a run that is still `queued`
- **THEN** the job in the answer has `allowAllTools: true`

#### Scenario: someone else, or an ended run

- **WHEN** another user posts allow-all, or the starter posts it for a run that is `done`
- **THEN** each is refused and "Allow all" is not turned on

### Requirement: Some runs start with Allow all

A run queued with access level `full` SHALL start with "Allow all" on. So SHALL a follow-up (`continues`) of a run that had "Allow all", and a fork (`forkOf`) of a run that has it, when the person asking is the one who started that run. A follow-up or fork of someone else's run SHALL NOT.

#### Scenario: full access

- **WHEN** a run is queued with `access: "full"`
- **THEN** the job has `allowAllTools: true`

#### Scenario: a follow-up

- **WHEN** a person follows up their own run that had "Allow all", then their own run that had not, then someone else's run that had
- **THEN** only the first follow-up starts with "Allow all"

### Requirement: A fork of a run has the permissions the run has

A start with `forkOf` naming a run of the workspace SHALL take its access level from that run, not from the request, take that run's skills when it has a list of them, and record `{forkOf: <id>}` in its `payload`. When the person asking did not start that run, the fork SHALL get no access level unless the run's is `read`, which it keeps. A `forkOf` that is not a run of the workspace SHALL be refused with "No job '<id>' in this workspace to fork".

#### Scenario: a fork of a read-only run

- **WHEN** a fork of a `read` run is asked for with `access: "full"`, by its starter or by someone else
- **THEN** the fork's access is `read` and it has no "Allow all"

#### Scenario: a fork of someone else's full-access run

- **WHEN** a person forks a run another person started with `access: "full"`
- **THEN** the fork has no access level and no "Allow all"

#### Scenario: a fork of a run with Allow all and chosen skills

- **WHEN** a person forks their own run that has "Allow all" and skills `["library:s1"]`
- **THEN** the fork starts with "Allow all", has skills `["library:s1"]`, and its payload is `{forkOf: <that run's id>}`

#### Scenario: an unknown run

- **WHEN** `forkOf` is `nope`, which is not in the workspace
- **THEN** the start is refused and no job is made

### Requirement: The questions waiting across a workspace are listed oldest first

`GET /api/registry/workspaces/:workspaceId/questions` SHALL need `Workspace.Read` and answer `{questions}`: every unanswered question and permission of the workspace's runs that are `held`, `queued` or `running`, oldest first, at most 200, each with its `job` (`id`, `title`, `agentId`, `agentName`, `deviceKey`, `status`, `docId`, `blockId`, `createdAt`). Messages sent to runs, decision-log rows and hand-offs SHALL NOT be listed.

#### Scenario: a permission waits on a cloud run

- **WHEN** the run `job-2` on device `cloud`, on note `journal`, has `Allow Bash?` open
- **THEN** the list has that permission with its job's id, device and note, and the job's `createdAt` in epoch seconds

### Requirement: A run's read shows questions, messages and decisions apart

A single-job read SHALL carry `questions` (everything the run asked, oldest first, a question handed to another role among them with kind `handoff`), `steers` (messages sent to it, each `id`, `text`, `createdAt` and `deliveredAt`, null until taken) and `decisions` (its decision log). A message or a decision SHALL NOT appear among `questions`. A listing SHALL carry none of the three.

#### Scenario: a question and two messages

- **WHEN** a run has one open question, a waiting message "Use the staging DB" and a taken message "Skip tests"
- **THEN** `questions` holds only the question, and `steers` holds both messages, the first with `deliveredAt: null`

### Requirement: The starter can send a run a message while it works

`POST /api/registry/workspaces/:workspaceId/jobs/:jobId/steer` with `{text}` SHALL need `Workspace.Read` and SHALL let only the run's starter queue a message ("Only the person who started this run can message it."), for a run that has not ended ("Job '<id>' is <status>; it can't take a message now."). Empty text ("text is required") and text over 20,000 characters SHALL be refused. It SHALL answer `{steer}` with `deliveredAt: null`. A run not yet claimed keeps the message until it runs.

#### Scenario: a new instruction

- **WHEN** the starter sends `"  Use the staging DB  "` to a running job
- **THEN** the message "Use the staging DB" is queued, not yet delivered

#### Scenario: refused messages

- **WHEN** someone else sends a message, the starter sends blank text, or the starter sends to a run that is `done`
- **THEN** each is refused and nothing is queued

### Requirement: A message is delivered once and the transcript says so

When a running run's runner takes its messages, the server SHALL hand out each waiting message once, oldest first, mark it delivered, and write "✉ You sent: <text>" on one line of the transcript for each. It SHALL hand out none for a run that is not running.

#### Scenario: taken once

- **WHEN** the message "Skip tests" waits and the runner takes messages twice
- **THEN** the first take returns it and the second returns none

#### Scenario: the run was cancelled

- **WHEN** a message waits for a run that is `cancelled` and its runner takes messages
- **THEN** the answer is `{steers: [], jobStatus: "cancelled"}` and the message is not marked delivered

### Requirement: A plan step's question goes where its plan says

A question (not a permission) from a plan's step SHALL be routed by the plan for the `to` it names: to the person as usual; refused on the spot, with the plan's reason as its answer; or handed to a run of another role, recorded with kind `handoff`, which is not listed among waiting questions. If the hand-off cannot start, the question SHALL be answered at once with "Couldn't hand the question to <role> (<reason>). Decide, and say what you assumed in your document."

#### Scenario: to another role, to a role it may not ask, to the person

- **WHEN** a plan step asks "REST?" with `to: "planner"`, "Ok?" with `to: "reviewer"` whom its role may not ask, and "Which repo?" with no `to`
- **THEN** the first is recorded as a `handoff` and handed off, the second is refused with "Your role may not ask reviewer.", and the third waits for the person

#### Scenario: the hand-off cannot start

- **WHEN** handing "GraphQL?" to role `broken` fails with "no device"
- **THEN** the question is answered at once with "Couldn't hand the question to broken (no device)"

### Requirement: A notification never holds up or fails an ask or an answer

The server SHALL ask for a notification to the starter only for a question or permission that waits on them, not for one allowed, refused or handed off on the spot, and SHALL ask for it to be withdrawn when the question is answered, together with the permissions allowed with it. A notification that fails SHALL NOT fail the ask or the answer.

#### Scenario: a question that waits

- **WHEN** a run without "Allow all" asks a plain question
- **THEN** one notification is asked for, for that question

#### Scenario: a permission allowed by Allow all

- **WHEN** a run with "Allow all" asks `Allow Edit?`
- **THEN** no notification is asked for

#### Scenario: an answer

- **WHEN** the starter denies `Allow Bash?` with the note "use rg, not grep"
- **THEN** the notification for that question is asked to be withdrawn

#### Scenario: the notification service is down

- **WHEN** sending the notification fails
- **THEN** the ask still returns its question
