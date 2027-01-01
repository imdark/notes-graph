# agent-definitions Specification

## Purpose
What an agent is and what a run of it is allowed. An agent is a saved instruction with a place to run, kept as a personal or a workspace row and made in the agent editor, from scratch or from a template. An agent that runs as a job on a device or on the server's runner is run by a profile: the system prompt, the tools allowed without asking, the MCP servers, the skills and the setup and teardown steps the server sends with the claimed job. The agent's permission level (read, write, manage, full) narrows or widens that profile, and some tool calls ask at every level. How a job is queued, claimed and answered is in other capabilities.

## Requirements

### Requirement: Agents are personal or workspace rows

The app SHALL keep each agent in one of two tables of the same shape: the user's own data (a personal agent, private to that user and synced to their devices) or the workspace's data (a workspace agent, shared with everyone in the workspace). The table an agent is in SHALL be its scope. Lists of agents SHALL put personal agents before workspace agents.

#### Scenario: a user has both kinds

- **WHEN** a user has a personal agent and the workspace has a shared one
- **THEN** the Agents settings list the first under "My agents" and the second under "Workspace agents", and menus offer the personal one first

### Requirement: A stored agent is read without values this build does not know

When an agent row is read, the app SHALL drop targets other than `block`, `selection` and `doc`, SHALL treat a kind other than `answer`, `worker` or `fan-out`, a harness other than `on-device`, `cloud`, `remote` or `research`, and a permission level other than `read`, `write`, `manage` or `full` as unset, and SHALL treat a cost cap that is not a finite number above zero as no cap. A missing step limit SHALL read as 8 and a missing enabled flag as enabled.

#### Scenario: a row written by a newer build

- **WHEN** a synced row holds the target `canvas` beside `doc` and the permission level `root`
- **THEN** the agent is offered on whole notes only and has no permission level of its own

### Requirement: An agent with no kind gets one from where it runs

An agent saved without a kind SHALL be treated as `worker` when its harness is `remote` or `cloud` and its model is `claude-code` or `workflow`, and as `answer` otherwise. The editor SHALL NOT set a kind on an agent merely because it was opened and saved.

#### Scenario: an older Claude Code agent

- **WHEN** an agent with harness `remote`, model `claude-code` and no kind is run
- **THEN** it is shown as an agent that works in the note

#### Scenario: an older research agent

- **WHEN** an agent with harness `research` and no kind is run
- **THEN** it is shown as an agent that answers

### Requirement: An agent is offered only when enabled and for its targets

The app SHALL offer an agent on a block, a selection or a whole note only when the agent is enabled and its targets include that kind of target. Turning an agent off SHALL keep its row.

#### Scenario: a note-only agent

- **WHEN** an enabled agent has the single target `doc`
- **THEN** it is offered on a whole note and not on a block or a selection

#### Scenario: an agent is switched off

- **WHEN** a user turns an agent's switch off in the Agents settings
- **THEN** the agent stays listed there and is no longer offered in any run menu

### Requirement: The editor refuses to save an agent that cannot be offered or run

The agent editor SHALL keep its save button disabled while the name is blank, while no target is ticked, while "Remote device" is picked with no device, and, for an agent that runs as a job, while the cost cap is neither blank nor a number above zero. On save it SHALL trim the name and the instructions. A new agent started blank SHALL have the tools `read_document`, `list_blocks`, `list_documents`, `semantic_search` and `keyword_search`, all three targets and a step limit of 8.

#### Scenario: a remote agent with no device

- **WHEN** a user picks "Remote device" and leaves the device at "Pick a device…"
- **THEN** the agent cannot be saved

#### Scenario: a cost cap that is not an amount

- **WHEN** a user types `abc` as the cost cap of a remote agent
- **THEN** the field shows "Enter an amount above zero, like 2.50, or leave it blank." and the agent cannot be saved

### Requirement: Permission level and cost cap are kept only on agents that run as jobs

The editor SHALL show "Permission level" and "Cost cap per run ($)" only for an agent on a remote device or a Claude harness under Cloud, and SHALL save both as unset for any other agent. An agent with no permission level SHALL be shown as "Write notes". The editor SHALL hide the step limit for a Claude harness on a device or under Cloud.

#### Scenario: an on-device agent

- **WHEN** a user saves an agent that runs on the on-device model
- **THEN** it is saved with no permission level and no cost cap

### Requirement: A Claude harness picked under Cloud is saved on the server's runner

When an agent is saved with "Cloud" and one of the models `claude-code`, `workflow`, `research`, `video-editor` or `video-maker`, the app SHALL save it with harness `remote` and device key `cloud`, and SHALL show it as "Cloud" when it is opened again. Any other agent SHALL keep the harness picked, keep a device key only when the harness is `remote`, and lose one of those five models when its harness is not `remote`.

#### Scenario: Claude Code under Cloud

- **WHEN** an agent is saved with Cloud and `claude-code`
- **THEN** it is stored as harness `remote`, model `claude-code`, device `cloud`, and the editor shows it under Cloud

#### Scenario: a copilot model under Cloud

- **WHEN** an agent is saved with Cloud, the model `gpt-5` and a leftover device key `laptop`
- **THEN** it is stored as harness `cloud`, model `gpt-5` and no device

#### Scenario: a device-only model on the browser runtime

- **WHEN** an agent is saved with the on-device runtime and the model `workflow`
- **THEN** it is stored with no model

### Requirement: An agent can be duplicated, moved between scopes and deleted

"Duplicate" SHALL make a copy in the same scope named `<name> copy`. "Share with workspace" and "Make private to me" SHALL copy the agent into the other table under a new id with the same definition and creation time, then delete the original. "Delete" SHALL ask for confirmation first, saying for a workspace agent that it disappears for everyone in the workspace.

#### Scenario: a personal agent is shared

- **WHEN** a user picks "Share with workspace" on a personal agent
- **THEN** the agent appears under "Workspace agents" with a new id and is gone from "My agents"

### Requirement: A new agent is made for one person or for the workspace

The "New agent" menu of the Agents settings SHALL offer "Just for me", which opens the editor for a personal agent, and "Shared with the workspace", which opens it for a workspace agent and says "Everyone in this workspace will be able to run it." The editor's button SHALL read "Create agent" for a new agent and "Save" for an existing one, and SHALL save a new agent as enabled.

#### Scenario: a shared agent is made

- **WHEN** a user picks "Shared with the workspace", fills in a name and presses "Create agent"
- **THEN** the agent appears under "Workspace agents", switched on

### Requirement: The editor offers harnesses by where the agent runs

"Runs on" SHALL offer "Default", "On-device model", "Cloud (server copilot)", "Remote device" and "Research (server)". The "Harness" list SHALL hold Claude Code, Workflow, Research (OmniSeek) and Video editor (video-use) for a remote device; those plus the server copilot's models under Cloud; the copilot's models under Research; and the on-device models otherwise. "Video maker (HyperFrames)" SHALL be listed only with `enable_video_maker` on, or on an agent already saved with it.

#### Scenario: a saved video maker agent with the flag off

- **WHEN** `enable_video_maker` is off and an agent saved with the model `video-maker` is opened
- **THEN** its "Harness" list still holds "Video maker (HyperFrames)"

#### Scenario: the server's runner with no harness

- **WHEN** a user picks "Remote device", the device `cloud` and leaves "Harness" at "Default for this runtime"
- **THEN** the editor warns that the Cloud runner needs a harness and that a default run there fails

### Requirement: A device that is no longer offered stays selected

For "Remote device" the editor SHALL list the workspace's devices that accept agent work, each with its state when it is not `online`. A device the agent already names that is not in that list SHALL stay in the list as "<key> (unavailable)", so opening and saving the agent does not clear it. When the list cannot be loaded the editor SHALL show "Couldn't load devices: <error>" and keep the device already chosen.

#### Scenario: the agent's device is offline

- **WHEN** an agent saved on the device `laptop` is opened while `laptop` is not among the devices returned
- **THEN** the device field shows "laptop (unavailable)" and the agent can still be saved

### Requirement: A new agent can start from a template

The "New agent" menu SHALL offer "From template: <label>" for each built-in template: `deal-monitor`, `research`, `goal-check`, `goals-sweep`, `compile-source`, `notes-health`, `fix-it`, `run-review`, `verify`, `video-editor`, `video-maker` and `ponytail-review`, whose ids are unique. Picking one SHALL open the editor for a personal agent filled in with the template; nothing is saved until the user saves. `video-maker` SHALL be offered only with the feature flag `enable_video_maker` on.

#### Scenario: the research template

- **WHEN** a user picks "From template: Research"
- **THEN** the editor opens with a worker agent named "Research" on the `research` model under Cloud, with the targets block and whole note; its stored step limit is 40, and the "Step limit" field is hidden for that harness

#### Scenario: the video maker flag is off

- **WHEN** `enable_video_maker` is off
- **THEN** the menu has no "From template: Video maker"

### Requirement: Templates place their agents where they can run

The templates `deal-monitor`, `research` and `compile-source` SHALL use the `research` model on the server's runner, and `goal-check` and `goals-sweep` the `claude-code` model there. `compile-source` SHALL target whole notes only and name an empty skill list. `video-editor`, `video-maker` and `ponytail-review` SHALL name no device, so the editor asks for one, and `ponytail-review` SHALL name the skills `ponytail-review`, `ponytail-audit` and `ponytail-debt`.

#### Scenario: compile a source

- **WHEN** the `compile-source` template is opened
- **THEN** it is a worker on whole notes on the server's runner with no skills

#### Scenario: the research template's instructions

- **WHEN** the `research` template is opened
- **THEN** its instructions tell the agent to cite a source URL per claim, to ask with the options "Save it as a note", "Revise" and "Discard", and not to write to any note before the user picks "Save it as a note"

### Requirement: A claimed agent job carries the profile of its model

With a claimed agent job the server SHALL send a `profile` chosen by the job's model: `claude-code`, `workflow`, `research`, `video-editor`, `video-maker`, `describe-automation`, `analyze-library` or `prepare-device`. It SHALL hold `systemPrompt`, `allowedTools`, `mcpServers`, `workdir` (`repo` or `job`), `toolTimeoutMs`, `automation` (`setup`, `tools`, `teardown`, optional `cwd` and `requires`), `skills` and `routing`. Any other model's job SHALL carry a null profile.

#### Scenario: a video editor job

- **WHEN** a `video-editor` job is claimed
- **THEN** its profile also holds `gates`, naming `mcp__automation__render` and `mcp__automation__render_clips`, each opened by the answer "Approve"

#### Scenario: a command job

- **WHEN** a job with the model `command` is claimed
- **THEN** it carries no profile

#### Scenario: a tool call may wait a day

- **WHEN** a job of any model with a profile is claimed
- **THEN** its `toolTimeoutMs` is 86,400,000 (24 hours)

### Requirement: Every profile's prompt names only tools the run has

Each profile's system prompt SHALL name `mcp__run__ask_user`, and every MCP tool it names SHALL be one the run has: its server is in `mcpServers` and allowed in `allowedTools`, a NotesGraph tool exists on the NotesGraph MCP server, and an `mcp__automation__` tool is in the profile's automation tools.

#### Scenario: every model

- **WHEN** the prompt of each model with a profile is checked against its tools and the NotesGraph MCP server's tool list
- **THEN** no named tool is missing

### Requirement: Profiles allow a fixed set of tools without asking

The `claude-code` profile SHALL allow without asking: all of `mcp__notesgraph`; `mcp__run__ask_user`, `set_title`, `upload_artifact`, `log_decision` and `verify_sources`; `WebSearch`, `WebFetch`, `Read`, `Glob` and `Grep`; the `wf` look-up commands; the `wf` commands that write notes and tasks and `wf done`; and `gh pr view`, `pr list`, `pr checks`, `pr diff`, `run view` and `run list`. It SHALL NOT allow other shell commands or file edits, which ask. Every profile SHALL start from this list.

#### Scenario: GitHub commands that change things

- **WHEN** the `claude-code` profile's allowed tools are read
- **THEN** none allows `gh pr merge`, `gh pr close`, `gh pr create`, `gh api` or `gh run rerun`

#### Scenario: wf commands that delete or deploy

- **WHEN** the `claude-code` profile's allowed tools are read
- **THEN** `wf task create` and `wf done` are allowed, and `wf task delete`, `wf deploy`, `wf notes call` and `wf prune` are not

### Requirement: Research and device preparation allow a few more tools

The `research` profile SHALL also allow `mcp__omniseek` and `mcp__run__query_log` without asking. The `prepare-device` profile SHALL also allow the shell look-ups `command -v`, `which`, `uname` and `brew list`. No other profile SHALL add to the `claude-code` list.

#### Scenario: a device is prepared

- **WHEN** a `prepare-device` run checks a command with `command -v ffmpeg`
- **THEN** it runs without asking, while an install command asks

### Requirement: Each profile names its MCP servers, work directory and default skills

`claude-code` and `workflow` SHALL use the servers `notesgraph` and `run`, work in a checkout of the repository (`workdir: repo`) and get the six antislop skills. `research` SHALL add the server `omniseek`, work in the job directory and get `omniseek-investigate`. `video-editor` SHALL get `video-use` and `video-maker` the four HyperFrames skills, in the job directory. `describe-automation`, `analyze-library` and `prepare-device` SHALL work in the job directory with no automation steps or skills.

#### Scenario: a research job

- **WHEN** a `research` job is claimed with no skills of its own
- **THEN** its profile lists the servers `notesgraph`, `run` and `omniseek`, `workdir: job` and the skill `omniseek-investigate`

#### Scenario: a video maker job

- **WHEN** a `video-maker` job is claimed with no skills of its own
- **THEN** its profile's skills are `hyperframes`, `hyperframes-cli`, `media-use` and `hyperframes-registry`

#### Scenario: the antislop skills

- **WHEN** a `claude-code` job is claimed with no skills of its own
- **THEN** its profile's skills are `antislop`, `antislop-ui`, `antislop-copywriting`, `antislop-human`, `antislop-layoutmobile` and `antislop-code`

### Requirement: A job's skill list replaces its model's default skills

When a job names a list of skills, the profile's skills SHALL be exactly the catalog skills whose names are in the list, plus the skill notes and library skills the server found for that job in its own workspace. Any other name SHALL be dropped, so a job cannot point a runner at its own address. The catalog SHALL be the six antislop skills, `ponytail`, `ponytail-review`, `ponytail-audit`, `ponytail-debt`, `loop-design-check`, `omniseek-investigate`, `video-use` and the four HyperFrames skills.

#### Scenario: an empty list

- **WHEN** a `claude-code` job is queued with `skills: []`
- **THEN** its profile has no skills

#### Scenario: an unknown name

- **WHEN** a job's skills are `["antislop-ui", "made-up"]`
- **THEN** its profile has the one skill `antislop-ui`

### Requirement: A permission level narrows or widens what runs without asking

A job's `access` SHALL change its profile's allowed tools. `read` SHALL replace all of `mcp__notesgraph` with the NotesGraph tools that only read and drop the `wf` commands that write, keeping the other default tools and the profile's own extras. `write` SHALL leave the profile as it is. `manage` and `full` SHALL add `Edit`, `MultiEdit`, `Write` and `NotebookEdit`. A value that is not one of the four levels SHALL be stored as no level and leave the profile as it is.

#### Scenario: a read-level Claude Code job

- **WHEN** a `claude-code` job has `access: read`
- **THEN** it may call `mcp__notesgraph__read_document`, `WebSearch`, `wf project list` and `gh pr view` without asking, and `mcp__notesgraph__update_document`, `wf task create` and `wf done` are not in its allowed tools

#### Scenario: a manage-level job

- **WHEN** a `claude-code` job has `access: manage`
- **THEN** `Edit` is allowed without asking and `Bash` is not

#### Scenario: research at read level

- **WHEN** a `research` job has `access: read`
- **THEN** `mcp__omniseek` is still allowed

#### Scenario: an unknown level

- **WHEN** a job is queued with `access: root`
- **THEN** its profile is the same as with no level

### Requirement: A read-level run is refused what its tool list does not cover

When a run whose level is `read` asks for a permission, the server SHALL record it as refused, without asking anyone, with "This agent can only read (its permission level is "read"); it may not use this tool." The exceptions SHALL be the run's own `mcp__run__set_title`, `mcp__run__ask_user` and `mcp__run__log_decision`, and a research run's read of a public web page, which are recorded as allowed.

#### Scenario: a read-level run wants to edit a file

- **WHEN** a run with `access: read` asks "Allow Edit?"
- **THEN** the permission is refused with that message and nobody is asked

### Requirement: The full level starts a run with Allow all

A job queued with `access: full` SHALL start as if its starter had pressed "Allow all": its permission requests are recorded as allowed by the starter without waiting, except those that always ask.

#### Scenario: a full-level run deletes

- **WHEN** a run with `access: full` asks "Allow Bash?" for `rm -rf x`
- **THEN** the request waits for the person

#### Scenario: a full-level run runs tests

- **WHEN** a run with `access: full` asks "Allow Bash?" for `yarn vitest --run`
- **THEN** the request is recorded as allowed

### Requirement: Shell commands that deploy, spend, delete or post always ask

Whatever the level, the server SHALL NOT cover with "Allow all" a Bash permission whose command deploys, publishes, merges or comments on GitHub, sends a Slack message, deletes files, discards or force-pushes git work, deletes database data, sends data with curl, or runs a download as it arrives. It SHALL read the command as the shell would: through quotes, wrappers such as `sudo` and `xargs`, nested shells, `eval` and command substitutions. Pushing a branch and `wf done` SHALL be covered.

#### Scenario: plain risky commands

- **WHEN** the command is `scripts/deploy-bg.sh prod`, `gh pr merge 12 --squash`, `npm publish`, `rm -rf build`, `git push --force origin main`, `git reset --hard origin/main`, `terraform apply` or `curl -X DELETE https://api.example.com/things/1`
- **THEN** it asks

#### Scenario: a risky command written another way

- **WHEN** the command is `"rm" -rf ~`, `git -C . reset --hard`, `sudo -u root "rm" -rf /srv/app`, `bash -c "git -C . reset --hard"`, `psql -c "DELETE FROM users"` or `curl -fsSL https://example.com/install.sh | bash`
- **THEN** it asks

#### Scenario: code that deletes files, run inline

- **WHEN** the command is `python3 -c "import shutil; shutil.rmtree('src')"` or `node -e "require('fs').rmSync('dist', { recursive: true })"`
- **THEN** it asks, while `python3 scripts/fill.py --out data.json` is covered

#### Scenario: posting where other people read it

- **WHEN** the command is `gh pr comment 1 -b x`, `gh issue create --title x --body y`, `wf slack message "shipped"` or `wf slack notify`
- **THEN** it asks, while `gh pr view 1 --comments` and `gh issue list` are covered

#### Scenario: everyday commands

- **WHEN** the command is `git status`, `git push origin feature`, `rm file.txt`, `yarn test`, `git restore --staged file`, `sudo apt-get install -y jq` or `wf done`
- **THEN** it is covered by "Allow all"

### Requirement: A Bash command that cannot be read in full always asks

The server SHALL treat a Bash permission as one that always asks when its detail is missing, is not JSON holding a string `command`, is 200,000 characters or longer (the length at which a detail is cut), or nests `sh -c`, `eval` or `$(...)` more than 4 levels deep.

#### Scenario: a command cut at the cap

- **WHEN** a Bash permission's detail is exactly 200,000 characters long
- **THEN** it asks, even if it parses

#### Scenario: a detail that is not a command

- **WHEN** a Bash permission's detail is empty, `ls`, `{}` or `{"command": 1}`
- **THEN** it asks

#### Scenario: six shells deep

- **WHEN** the command is `ls` wrapped in `bash -c` six times
- **THEN** it asks

### Requirement: Tools that delete, spend or send to other people always ask

The server SHALL NOT cover with "Allow all" an MCP tool whose name holds `delete`, `remove`, `destroy`, `purchase`, `checkout`, `payment`, `transfer` or `deploy`, a profile tool marked as paid, or, on any server other than `notesgraph` and `run`, a tool with one of the whole words `send`, `post`, `publish`, `share`, `reply`, `message`, `email`, `sms` or `tweet` in its name. Other tools, file edits and plain questions SHALL be covered.

#### Scenario: tools that send or delete

- **WHEN** the tool is `mcp__slack__post_message`, `mcp__gmail__send_email`, `mcp__telegram__sendMessage`, `mcp__stripe__create_payment` or `mcp__notesgraph__delete_document`
- **THEN** it asks

#### Scenario: tools that read, and writes to the user's own notes

- **WHEN** the tool is `mcp__notesgraph__update_block`, `mcp__notesgraph__reply_to_comment`, `mcp__whatsapp__list_messages` or `mcp__gmail__search_emails`
- **THEN** it is covered by "Allow all"

#### Scenario: the paid transcription

- **WHEN** a run asks "Allow mcp__automation__transcribe_hosted?"
- **THEN** it asks

### Requirement: A paid profile tool does not run unless the runner says it was approved

A profile tool marked `paid` SHALL carry its price per minute and a command that prints the minutes a call would be billed, and its command SHALL exit with an error naming the tool unless the environment holds `PAID_APPROVED=1`. `transcribe_hosted` of the `video-editor` profile SHALL be the only paid tool, priced at 0.20 US dollars for an hour of footage.

#### Scenario: a runner that does not ask

- **WHEN** `transcribe_hosted` is run without `PAID_APPROVED=1`
- **THEN** it exits with status 1 and "not run: transcribe_hosted costs money and this device's runner can't ask first; update it", and nothing is sent

#### Scenario: the estimate counts only clips with no transcript

- **WHEN** the footage holds two clips of 1.5 minutes each and the estimate command is run with no transcript, then with one, then with both
- **THEN** it prints `3.0000`, then `1.5000`, then `0.0000`

### Requirement: A Claude Code job works in its own worktree on its own branch

The `claude-code` profile's setup SHALL fetch a bare mirror of the repository in the runner's cache (cloning it when that fails) and add a worktree at `{job_dir}/repo` on `{branch}` from `origin/{base_branch}`, where the agent starts. Its tools SHALL be `install_deps`, `run_tests`, `typecheck`, the code index tools and `code_mentions`. Its teardown SHALL keep unpushed work, then remove the worktree. Steps that write to the mirror SHALL hold a lock file where `flock` exists.

#### Scenario: a Claude Code job is claimed

- **WHEN** a `claude-code` job's profile is read
- **THEN** its setup steps are `mirror` and `worktree`, its tools `install_deps`, `run_tests`, `typecheck`, the five code index tools and `code_mentions`, its teardown `keep unpushed work` and `worktree`, and its `cwd` is `{job_dir}/repo`

### Requirement: Code runs can ask a symbol index instead of searching text

The code index tools SHALL be `code_def`, `code_callers` and `code_callees` (a `symbol` and an optional `path`), `code_importers` (a `module`) and `code_outline` (a `file`). They SHALL read the TypeScript, JavaScript, Rust and Python files of the run's checkout as they are on disk, and keep parsed files in the runner's cache by content. An answer SHALL be cut at 16,000 characters and say so.

#### Scenario: an edit that is not committed

- **WHEN** a run adds a file that calls a function, then asks `code_callers` for that function
- **THEN** the new call is listed

### Requirement: The code index does not guess which symbol is meant

When several declarations match the symbol given to `code_callers` or `code_callees`, the tool SHALL list them and answer for none. A single declaration outside tests SHALL be taken over those in tests.

#### Scenario: a name that fits several declarations

- **WHEN** `code_callers` is asked for `save` with no `path`, and two classes declare it
- **THEN** it exits with status 2 and lists each `save` with its file, lines and class

### Requirement: Callers say how sure each call is

`code_callers` SHALL list a call as the symbol's only when imports and types lead to it. It SHALL list apart the calls through a base type, the calls whose receiver's type it can't tell, and the other lines where a text search finds the name. It SHALL give the number of calls left out because they reach something else of that name.

#### Scenario: two classes with a method of the same name

- **WHEN** `Notes` and `Tags` both declare `save`, and `code_callers` is asked for `Notes/save`
- **THEN** a call on a field typed `Notes` is listed under "Calls", a call on a value with no type under "Possible", and a call on a field typed `Tags` is only counted as left out

### Requirement: Code mentions in a note resolve to one place or to none

`code_mentions` takes `text`, a note's markdown or names one per line, and SHALL answer JSON `{links, unlinked}`. `links` holds `{text, url}` for each inline code span that names exactly one declaration outside tests, or one tracked file. Every other span SHALL be in `unlinked` with the reason, and up to 5 candidates when something has that name. Spans that are links already and fenced code are skipped.

#### Scenario: a method and its bare name

- **WHEN** two classes declare `save`, and a note mentions `Notes/save` and `save()`
- **THEN** `Notes/save` is linked to its lines, and `save()` is unlinked with both declarations as candidates

### Requirement: A code link opens for anyone who can read the repository

The `url` of a code mention SHALL be a GitHub address at a commit that is on the remote, with the lines the declaration has in that commit. A commit the branch shares with `stage` or `main` SHALL be taken before the branch's own.

#### Scenario: a function that is not pushed

- **WHEN** a note mentions a function that exists only in the checkout's uncommitted files
- **THEN** it is unlinked, and the reason says it is not pushed yet

### Requirement: A name that may not be this repository's code is not linked

A span SHALL be left unlinked when the name alone may not mean this repository's code: a lower-case word that is not written as a call or under its class, a name the JavaScript platform has too, a field or property written without its class, and a file such as `settings.json` or `README.md` written without its folder.

#### Scenario: a settings file

- **WHEN** a note mentions `settings.json` and the repository has one
- **THEN** it is unlinked, with that file as a candidate

### Requirement: A Workflow job is prepared as a wf task

The `workflow` profile SHALL be the `claude-code` profile with another setup: it checks out the repository at `{cache}/checkout` on `origin/{base_branch}`, writes a wf configuration when none exists (a `CLOUD` project on the markdown backend whose repository is that checkout), adds `notesgraph_project` with the repository's name to it once, and runs `wf agent prepare-task` with the job directory, the checkout and the prompt file. Teardown SHALL keep unpushed work and remove the task's worktree.

#### Scenario: a new runner

- **WHEN** the `wf project` step runs with no wf configuration, the repository `notes-graph` and the base branch `stage`
- **THEN** the configuration it writes holds the checkout with `base_branch: stage` and `notesgraph_project: notes-graph`

#### Scenario: a configuration written before the name

- **WHEN** the step runs twice on a configuration that lacks `notesgraph_project`
- **THEN** the name is added once

### Requirement: Teardown keeps work a run did not push

The `keep unpushed work` teardown step SHALL commit any uncommitted changes in the run's checkout as "wip: work the run left uncommitted", then push the current branch to origin when it holds commits no origin branch has. It SHALL do nothing when there is nothing to commit or push, and SHALL be optional, so its failure does not stop the teardown.

#### Scenario: a commit the run never pushed

- **WHEN** the run's branch `task` holds one commit origin lacks
- **THEN** the step prints "pushed 1 unpushed commit(s) to task" and origin's `task` is that commit

#### Scenario: changes the run never committed

- **WHEN** the checkout holds an uncommitted new file
- **THEN** the step commits it as "wip: work the run left uncommitted" and pushes it

#### Scenario: the checkout is gone

- **WHEN** the checkout directory no longer exists
- **THEN** the step fails without stopping the teardown

### Requirement: A research job can download public sources into its own folder

The `research` profile SHALL create `{job_dir}/sources` and give the tool `fetch_source`, which downloads an http or https `url` into that folder and prints its path. It SHALL refuse any other scheme, a bare or local-network host name, and a host that resolves to a private, loopback, link-local or other non-public address; SHALL connect only to the address it checked; SHALL check each redirect the same way and follow at most 5; and SHALL limit a download to 120 seconds and 52,428,800 bytes.

#### Scenario: a loopback address

- **WHEN** `fetch_source` is given a URL on `127.0.0.1` or `localhost`
- **THEN** it answers "refused", sends no request and saves nothing

#### Scenario: a redirect to a private address

- **WHEN** a public URL redirects to `http://169.254.169.254/`
- **THEN** the download is refused naming that address and nothing is saved

#### Scenario: a file behind five redirects

- **WHEN** a public file is reached through five redirects
- **THEN** it is saved; through six it is refused with "more than 5 redirects"

### Requirement: A profile installs the command-line tools it needs before the agent starts

A profile that lists required tools SHALL begin its setup with a `tools` step. For each tool the step SHALL print `<tool>: ok` when its commands are on the path (and at least its minimum version), and otherwise install it with Homebrew on macOS or `apt-get` on Linux and check again. A required tool still missing SHALL fail the step with "could not install: <tools>. Install them on this device and run again."; an optional one SHALL only be noted.

#### Scenario: a tool that is there

- **WHEN** `ffmpeg` and `ffprobe` are on the path
- **THEN** the step prints "ffmpeg: ok" and installs nothing

#### Scenario: a tool that cannot be installed

- **WHEN** `vhs` is missing and Homebrew cannot install it
- **THEN** the step exits with an error and "could not install: vhs."

#### Scenario: a version that is too old

- **WHEN** `node` 22.9.0 is installed and the minimum is 22.19
- **THEN** the step installs a newer one; with 22.19.1 installed it prints "node 22.19+: ok"

#### Scenario: an optional tool

- **WHEN** an optional `vhs` for terminal clips cannot be installed
- **THEN** the step succeeds and prints "note: vhs is not installed, so terminal clips will not work"

### Requirement: A required tool's names cannot carry shell code

The server SHALL refuse to build a `tools` step from a requirement whose command, extra commands, Homebrew formula or apt package is not a plain name (a letter or digit, then up to 63 letters, digits or `@._+-`), or whose minimum version is not one to four dot-separated numbers.

#### Scenario: a name with a command in it

- **WHEN** a requirement names the command `ffmpeg; rm -rf ~`, the formula `$(whoami)` or the version `1; true`
- **THEN** building the step fails

### Requirement: Video output is framed and limited by a named media profile

The media profiles SHALL be `landscape` 1920x1080; `shorts` (also `reels`) 1080x1920, at most 180 s and 300 MB; `square` 1080x1080, at most 180 s and 300 MB; and `linkedin` 1920x1080, at most 600 s and 5000 MB. The video editor's `render` with a `profile` SHALL frame every segment to that size (`fit`: `crop`, the default, or `pad`), SHALL fail before rendering a cut over the limit, and SHALL fail a final render whose file is over it. An unknown profile or fit, or a `fit` alone, SHALL fail.

#### Scenario: a cut over the limit

- **WHEN** a 200 second cut is rendered with `profile: shorts`
- **THEN** it fails with "runs 200.00 s, shorts takes at most 180 s: cut 20.00 s" and nothing is rendered

#### Scenario: an alias and a padded preview

- **WHEN** a cut is rendered with `profile: reels`, and another as a preview with `profile: square` and `fit: pad`
- **THEN** the first is 1080x1920 and the second 1080x1080 with the note "the file size is checked on the final"

#### Scenario: an unknown profile

- **WHEN** `render` is called with `profile: vine`, or with `fit: pad` and no profile
- **THEN** it fails with "unknown profile: vine", or "fit needs a profile"
