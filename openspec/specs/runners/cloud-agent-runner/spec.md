# cloud-agent-runner Specification

## Purpose
The cloud runner is a process, shipped as a container image, that registers itself as a device (key `cloud` by default) and does that device's jobs. An agent run is Claude Code driven through the Claude Agent SDK in a folder of its own; an automation run is the workspace's code in an isolated worker. This spec covers what the runner does from start to final report. The HTTP calls it makes are specified in `runners/runner-protocol`; its credential proxy, push guard and approval gate in `runners/runner-credentials-and-guards`.

## Requirements

### Requirement: The runner refuses to start without its settings

The runner MUST exit with code 2 and print "agent-runner: <NAME> is required" when `RUNNER_NG_URL`, `RUNNER_NG_TOKEN` or `RUNNER_WORKSPACES` (a comma-separated list of workspace ids) is missing or blank. It MUST also exit with code 2 when neither `ANTHROPIC_API_KEY` nor `CLAUDE_CODE_OAUTH_TOKEN` is set, printing "agent-runner: ANTHROPIC_API_KEY (or CLAUDE_CODE_OAUTH_TOKEN, from `claude setup-token`) is required".

#### Scenario: no workspaces are named

- **WHEN** the runner starts with `RUNNER_WORKSPACES` unset
- **THEN** it prints "agent-runner: RUNNER_WORKSPACES is required" and exits with code 2

#### Scenario: no way to sign Claude Code in

- **WHEN** the runner starts with its NotesGraph settings and neither `ANTHROPIC_API_KEY` nor `CLAUDE_CODE_OAUTH_TOKEN`
- **THEN** it exits with code 2 after it has registered its device

### Requirement: The runner warns at start when its GitHub token cannot start workflows

When `GH_TOKEN` is set and `RUNNER_REPO` is a GitHub repo, the runner SHALL ask GitHub at start to run a workflow that does not exist in that repo. On a 403 it SHALL log "warning: GH_TOKEN can't start workflows in <repo>, so deploys from this runner will fail." with what to change; on a 404 it logs nothing; on anything else it SHALL log "warning: couldn't check whether GH_TOKEN can start workflows in <repo>". It SHALL start in every case.

#### Scenario: the token lacks Actions write

- **WHEN** GitHub answers the check with HTTP 403
- **THEN** the token is taken as not allowed to start workflows, and the warning is logged

#### Scenario: the token may start workflows

- **WHEN** GitHub answers the check with HTTP 404 for the missing workflow
- **THEN** the token is taken as allowed and nothing is logged

### Requirement: The runner registers itself as a device in every workspace it serves

At start the runner SHALL register, in each workspace of `RUNNER_WORKSPACES`, a device with the key `RUNNER_DEVICE_KEY` (default `cloud`), the name `RUNNER_DEVICE_NAME` (default `Cloud (server)`), kind `machine`, `agentTarget: true` and the label `runner: cloud`, and then log "serving <key> for N workspace(s)".

#### Scenario: a runner with default names starts for two workspaces

- **WHEN** the runner starts with two workspace ids and no device settings
- **THEN** each workspace has an agent-target machine `cloud` named `Cloud (server)`, and the log reads "serving cloud for 2 workspace(s)"

### Requirement: The runner asks each workspace for work, for the kinds it has room for

The runner SHALL claim jobs for its device from each workspace in turn, asking only for the kinds (`agent`, `automation`) whose lane has a free slot, as the runner `cloud-<host name>-<start time in epoch seconds>`, with a lease of 300 seconds and, when `RUNNER_VERSION` is set, that build as `version`. When a round claimed no job it SHALL wait 5 seconds before asking again. When a claim fails it SHALL log "claim failed: ..." and wait 20 seconds.

#### Scenario: both lanes are free

- **WHEN** the runner has no job running and automations are on
- **THEN** its claim asks for the kinds `agent` and `automation`

#### Scenario: automations are turned off

- **WHEN** the runner starts with `RUNNER_AUTOMATIONS=0`
- **THEN** its claims ask for the kind `agent` only

### Requirement: Agent runs are limited by the app's jobs at once, else by RUNNER_MAX_JOBS

The runner SHALL run at most `RUNNER_MAX_JOBS` agent runs at once (default 1, never under 1). When a claim's answer carries a `maxJobs` set for the device in the app, the largest such number across its workspaces SHALL replace the runner's own, and the runner logs "<workspace>: jobs at once set to N in the app". While it has no free slot to claim for, the runner SHALL read the device's `maxJobs` from `GET .../devices/<key>` every 5 seconds, so a raised number is noticed without a claim.

#### Scenario: the app says 1 and the runner's own setting is 3

- **WHEN** three agent jobs are queued and the device is set to 1 job at once in the app
- **THEN** one job runs and two stay queued

#### Scenario: the number is raised while the lane is full

- **WHEN** the app's number is raised to 2 while one job runs
- **THEN** the runner claims a second job

### Requirement: Automations run in a lane of their own

The runner SHALL run at most `RUNNER_AUTOMATION_JOBS` automation jobs at once (default 1), whatever the agent lane is doing. When a claim that asks for `automation` is answered 403, the runner SHALL log "<workspace>: this token may not run automations; taking agent jobs only" and from then on ask that workspace for agent jobs only.

#### Scenario: an agent run holds the only agent slot

- **WHEN** two agent jobs and two automation jobs are queued and `RUNNER_MAX_JOBS` is 1
- **THEN** both automations finish while the first agent run is still going, and the second agent job stays queued

#### Scenario: the token may not run automations

- **WHEN** the first claim for both kinds is refused with 403
- **THEN** every later claim in that workspace asks for `agent` only

### Requirement: The runner logs each job it takes and how it ended

The runner SHALL write its own log to standard output, each line led by the time in ISO 8601. For each job it claims it SHALL log "claimed <job id> (<model>) in <workspace>", with "automation" in place of the model for an automation job, and at the job's end "<end> <job id>", where the end is `done`, `error`, `cancelled` or `suspended`.

#### Scenario: an agent job finishes

- **WHEN** the runner claims a `research` job and the run finishes
- **THEN** its log has a "claimed" line that names the job, the model and the workspace, and then "done <job id>"

### Requirement: A running job is reported while it runs

Every 2 seconds the runner SHALL send the transcript text written since the last report, as `{status: "running", leaseSeconds: 300, logAppend}`. With no new text it SHALL still report at least once every 60 seconds, so the lease does not run out. When the server answers that the job is `cancelled` or `moved`, the runner SHALL stop the run.

#### Scenario: the run is stopped in the app

- **WHEN** a report's answer says the job is `cancelled`
- **THEN** the run is stopped, and the runner sends only the transcript that was left, with no end status

### Requirement: The final report says how the run ended

For a run that finished the runner SHALL report `{status: "done", result, steps}` with `costUsd`, `tokens` and `changes` when it has them. For a run that failed it SHALL report `{status: "error", error}` with the error cut to 2,000 characters, and what the run spent and changed when known. The last transcript text SHALL go with either.

#### Scenario: a run finishes

- **WHEN** a run ends after 3 turns with the answer "Bluey"
- **THEN** the last report carries `status: "done"`, `result: "Bluey"` and `steps: 3`, and the job's log holds "✓ finished in 3 turns"

#### Scenario: a run costs money

- **WHEN** a run ends having cost $0.42 over 125 tokens
- **THEN** the last report carries `costUsd: 0.42` and `tokens: 125`

### Requirement: The transcript reads as a list of what the agent did

The runner SHALL write a transcript line for the session's start ("▶ started · model <model> · <folder>"), each piece of the agent's text, each tool call ("→ <tool>  <input>", the input on one line, cut to 160 characters), its result ("  ← <result>", or "  ✗ <result>" for a call that failed, cut to 400 characters) and each `ask_user` call ("? asking you: <question>  (answer in NotesGraph)"). A subagent's lines SHALL start with "    ↳ ".

#### Scenario: a run that asks and searches

- **WHEN** a session on model `claude-x` in `/w` says "Looking for Cosmo", asks "Who is Cosmo?", and searches notes for "Cosmo" with the result "none"
- **THEN** the transcript holds, in order, "▶ started · model claude-x · /w", "Looking for Cosmo", "? asking you: Who is Cosmo?  (answer in NotesGraph)", `→ mcp__notesgraph__keyword_search  {"query":"Cosmo"}` and "  ← none"

### Requirement: The transcript opens with what runs and closes with how it ended

Before setup the runner SHALL write "$ claude … (<model>, job <id>, cloud)". At the session's start it SHALL write "! MCP server <name> is <status>" for each server that is not connected. At the end it SHALL write "✓ finished in N turns · $<cost>" or "✗ failed after N turns · $<cost>: <why>", the cost with 4 decimals and left out when it is not known, the reason cut to 300 characters.

#### Scenario: a run ends after 3 turns at one cent

- **WHEN** a run ends with a result after 3 turns having cost $0.01
- **THEN** the transcript's last line of the run is "✓ finished in 3 turns · $0.0100"

#### Scenario: a run stopped at a 40-turn limit with no cost known

- **WHEN** a run with a limit of 40 turns is stopped after 41 turns
- **THEN** the line starts "✗ failed after 41 turns: stopped at the 40-turn limit"

### Requirement: A notes search is followed by how much it found

After the result of a `notesgraph` tool `semantic_search`, `keyword_search`, `search_blocks` or `list_blocks` that did not fail, the runner SHALL write "  Found N notes across M docs", or "  Found N notes" when the result names no doc. Other `notesgraph` tools get no such line.

#### Scenario: three searches and a read

- **WHEN** a keyword search returns two notes from two docs, a block search three blocks from two docs, a semantic search two passages, and a document is read
- **THEN** the transcript holds "  Found 2 notes across 2 docs", "  Found 3 notes across 2 docs" and "  Found 2 notes", and no line for the read

### Requirement: Each agent run works in a folder of its own, removed when it ends

The runner SHALL give each agent run the folder `<RUNNER_WORK_ROOT>/jobs/<job id>` (work root `/work` by default), emptied before the run unless the run resumes a suspension, holding the task as `prompt.md` and the job's title as `title.txt`. It SHALL delete the folder when the run ends, however it ends, unless the run is suspended.

#### Scenario: a run ends

- **WHEN** the job `job-1234abcd-ffff` finishes
- **THEN** `<work root>/jobs/job-1234abcd-ffff` no longer exists

### Requirement: The profile's setup and teardown steps run as shell commands

The runner SHALL run each setup step of the job's profile with `sh -c`, in order, before the agent starts, and each teardown step after the run ends, also when it failed or was stopped. A step is stopped after its `timeout` (600 seconds by default). Each step SHALL be written to the transcript as "⚙ <phase> · <name> ✓ (<seconds>s)" or "⚙ <phase> · <name> ✗ <why> (<seconds>s)", where the why is "exit N" or "timed out after Ns", followed by the end of a failed step's output.

#### Scenario: setup, a run and teardown

- **WHEN** a profile has the setup step `prepare` and the teardown step `note`, and the run finishes
- **THEN** the transcript has a line that starts "⚙ setup · prepare ✓" before the agent's lines, and its last line starts "⚙ teardown · note ✓"

#### Scenario: an optional step fails

- **WHEN** the optional setup step `probe` exits 3
- **THEN** the transcript has a line with "probe ✗ exit 3" and the next step runs

### Requirement: A setup step that fails stops the run before any model runs

A setup step that fails or times out and is not marked `optional` MUST fail the run with "setup step '<name>' failed (<why>): <the last 300 characters of its output>"; the steps after it SHALL NOT run and no model is started. A teardown step that fails SHALL end the teardown there and SHALL NOT change how the run ended.

#### Scenario: a step fails

- **WHEN** setup has the steps `make`, `probe` (optional, exits 3), `broken` (exits 2 after printing "boom") and `never`
- **THEN** the run fails with "setup step 'broken' failed (exit 2): boom", `never` does not run, and no model is started

#### Scenario: a step runs too long

- **WHEN** a step with a timeout of 0.2 seconds runs `sleep 5`
- **THEN** it is stopped and the error says "timed out after 0.2s"

### Requirement: Steps and tools get the run's values as placeholders

In a step's or tool's command the runner SHALL replace `{job_id}`, `{job_short}` (the id's first 8 characters), `{job_dir}`, `{branch}` (`cloud/<job_short>`), `{repo}`, `{base_branch}`, `{cache}` (`<work root>/cache`) and `{prompt_file}`. Other braces SHALL be left as written. A profile with a setup step that uses `{repo}`, on a runner with no `RUNNER_REPO`, MUST fail with "The cloud runner has no repo to work in (RUNNER_REPO).".

#### Scenario: a command with the shell's own braces

- **WHEN** the command is `cd {job_dir} && echo ${HOME} {other}` and the job folder is `/w/j`
- **THEN** it runs as `cd /w/j && echo ${HOME} {other}`

#### Scenario: a job's branch

- **WHEN** the job id is `abcdef123456`
- **THEN** `{job_short}` is `abcdef12` and `{branch}` is `cloud/abcdef12`

### Requirement: The profile's tools are shell commands the agent calls

The runner SHALL offer each tool of the profile to the agent as `mcp__automation__<name>`, allowed without asking. A call SHALL run the tool's command with each parameter in the environment as `ARG_<NAME>` (upper case, other characters as `_`), never pasted into the command. It SHALL answer "exit code N", or "timed out after Ns" past the tool's `timeout` (600 seconds by default), then the last 20,000 characters of the output, and write "⚙ tool · <name> ✓ (<seconds>s)" or "✗" to the transcript.

#### Scenario: a parameter that looks like code

- **WHEN** the tool `echo_path` is called with `path` set to `x"; touch hacked; echo "`
- **THEN** the command sees that text in `$ARG_PATH`, the answer is "exit code 0\ndone", and no file `hacked` is made

#### Scenario: a parameter with a dash in its name

- **WHEN** a tool has the parameter `max-results`
- **THEN** its value is in the environment as `ARG_MAX_RESULTS`

### Requirement: Setup can hand the agent its folder, prompt and plugins

When a setup step writes `automation.json` into the job folder, the runner SHALL start the agent in its `cwd`, give it its `prompt` in place of the built one, and load the folders in `plugins` as Claude Code plugins. The agent's folder SHALL be in the environment of tools and teardown steps as `AGENT_CWD`.

#### Scenario: setup prepares a worktree

- **WHEN** setup writes `{"cwd": "<job folder>/wt", "prompt": "TASK: CLOUD-1 Plan movie night", "plugins": ["<job folder>/skills"]}`
- **THEN** the agent starts in `<job folder>/wt` with that prompt and that plugin, and a teardown step reads `<job folder>/wt` from `$AGENT_CWD`

### Requirement: The prompt puts the note item first and the agent's instructions second

When a job carries the note item it was started on, the runner SHALL build the prompt as "THE TASK - the note item this run was started on:" followed by the item, then "HOW TO WORK ON IT - standing instructions from the agent "<name>". They say how to approach the task above; they are not a separate feature or change to make:" followed by the agent's instructions. A job with only one of the two gets that one as its prompt. The prompt SHALL be sent as a stream, not as one string.

#### Scenario: a run started on a note item

- **WHEN** the agent `shows` with the instructions "Find a show to watch with Cosmo" runs on the item "note text"
- **THEN** the prompt starts with "THE TASK - the note item this run was started on:\nnote text" and ends with the instructions

### Requirement: The agent gets only the servers, tools and settings its profile names

The runner SHALL start Claude Code with the preset `claude_code` system prompt plus the profile's text and the "Available here" block, the profile's allowed tools, and only these MCP servers: `notesgraph` (the workspace's endpoint `/api/workspaces/<id>/mcp`, with the runner's token and the header `X-NotesGraph-Run: <job id>`), `run` and `omniseek` when the profile names them, and `automation` when the profile has tools. It SHALL load no settings files or CLAUDE.md of the runner's own.

#### Scenario: a profile with notes, run tools and a shell tool

- **WHEN** a job's profile names the servers `notesgraph` and `run`, allows `mcp__notesgraph` and `mcp__run__ask_user`, and has one tool
- **THEN** Claude Code is started with the servers `automation`, `notesgraph` and `run` and no others, the allowed tools `mcp__notesgraph`, `mcp__run__ask_user` and `mcp__automation`, and no setting sources

### Requirement: The system prompt ends with what is available to the run

After setup, and again when a suspended run goes on, the runner SHALL end the system prompt with a block headed "## Available here". It names the device, the commands the profile requires and its library skills declare, the MCP servers, the profile's own commands, the workspace automations the run can start, and the secrets those skills declare. A line with nothing to say is left out. Anything missing SHALL also be named on one "Missing here:" line of the transcript.

#### Scenario: an optional tool and a secret are missing

- **WHEN** a profile requires an optional command that could not be installed, and a skill declares a secret that is not set
- **THEN** the block has the command as MISSING with what it is for and the secret as NOT SET, and the transcript names both after "Missing here:"

#### Scenario: automations the run can start

- **WHEN** NotesGraph lists the tools `search` and `automation_title_notes` for the run
- **THEN** the block has "notesgraph (2 tools)" and `mcp__notesgraph__automation_title_notes`

### Requirement: Commands are looked for on the runner once setup is done

The runner SHALL look for each command with `command -v` and give it as present or MISSING. A command the profile requires in a minimum version is also asked for its version, and is TOO OLD when that is lower or cannot be read. A command only a skill declares SHALL NOT be run. A name that is not a plain command name SHALL never reach the shell.

#### Scenario: setup installed the tool

- **WHEN** a setup step installs a command the profile requires
- **THEN** the block has it as present

#### Scenario: an older version

- **WHEN** a profile needs version 1.10 of a tool and the one found says 1.9.3
- **THEN** it is TOO OLD, with both versions

### Requirement: The block gives a secret's name and whether it is set, never its value

The runner SHALL give each secret the library skills declare as set or NOT SET in the environment the agent gets, and say when one that is not set is saved in the workspace, since agent runs are not given workspace secrets.

#### Scenario: a secret saved in the workspace

- **WHEN** a skill declares `PDF_KEY`, which the workspace has and the run's environment does not
- **THEN** the block has "PDF_KEY NOT SET" with "saved in the workspace, but agent runs are not given workspace secrets"

### Requirement: A run starts even when what is available cannot be read

A profile without `surroundings`, or a NotesGraph tool list that fails or takes over 10 seconds, SHALL NOT stop the run.

#### Scenario: NotesGraph's tool list cannot be read

- **WHEN** the workspace's MCP endpoint answers `tools/list` with an error
- **THEN** the run starts, and the block has "notesgraph (its tool list could not be read)"

### Requirement: A research run goes on without OmniSeek when it cannot be reached

For a profile that names `omniseek`, the runner SHALL check before the run that `OMNISEEK_URL` and `OMNISEEK_TOKEN` are set, that `<url>/healthz` answers (tried twice, 5 and then 15 seconds) and that `<url>/mcp` accepts its token. When a check fails the run SHALL start without the `omniseek` server, the transcript SHALL say why and "This run goes on without it, on web search and page reads.", and the agent is told in its system prompt that OmniSeek is not available.

#### Scenario: the sidecar does not answer

- **WHEN** a research run starts and `/healthz` times out twice
- **THEN** the run has `notesgraph` and no `omniseek`, the transcript has "OmniSeek isn't running for the cloud runner" and "This run goes on without it", and the run still ends with its answer

#### Scenario: the runner has no OmniSeek settings

- **WHEN** a research run starts on a runner with no `OMNISEEK_URL`
- **THEN** nothing is fetched, and the transcript has "OmniSeek isn't set up on the cloud runner (OMNISEEK_URL and OMNISEEK_TOKEN)."

#### Scenario: the MCP endpoint refuses the token

- **WHEN** `/healthz` answers and `/mcp` answers 401
- **THEN** the run starts without `omniseek` and the transcript has "MCP endpoint refused"

### Requirement: Steps and tools never see the Claude credentials

The shell environment of setup steps, teardown steps and the profile's tools SHALL hold only `PATH`, `HOME`, `LANG`, `JOB_ID`, `JOB_DIR`, `AGENT_CWD`, and `GH_TOKEN` and `NOTESGRAPH_NO_DEV_SERVER` when the runner has them, and in an isolated run the credential proxy's variables. It SHALL NOT hold `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` or the runner's NotesGraph token.

#### Scenario: a tool prints its environment

- **WHEN** a profile tool runs `env`
- **THEN** the output has no `ANTHROPIC_API_KEY` and no `RUNNER_NG_TOKEN`

### Requirement: Jobs that need a Mac are refused

A job with no profile from the server MUST fail with "A <model> job runs on a Mac device only; the cloud runner runs Claude Code, Workflow and Research agents." ("plain" stands for a job with no model), except the health check and the Deployments requests the runner answers itself.

#### Scenario: a command job

- **WHEN** a job with model `command` and no profile is claimed
- **THEN** it is reported as an error whose text contains "Mac device only"

### Requirement: The runner answers a health check itself

For a job with model `command` and an agent id that starts with `health:`, the runner SHALL NOT run the script it was sent. It SHALL answer with `key=value` lines it reads itself: `host`, `os`, `cpus` (left out when it reads none), `load`, `disk` (the fuller of `/` and the work root, a whole percent), `mem` (a whole percent used) and `uptime`, write "$ health check (read by the cloud runner)" to the transcript, and report 0 steps.

#### Scenario: a health check whose script would make a file

- **WHEN** a health check job arrives with the instructions `touch <work root>/ran`
- **THEN** the result has lines for `host`, `os`, `cpus`, `load`, `disk`, `mem` and `uptime`, and the file `ran` is not made

### Requirement: The runner answers Deployments requests with gh, without a model

For a job with model `command` and an agent id that starts with `github:`, the runner SHALL read the instructions as JSON with an `op` of `list`, `merge`, `check`, `delete` or `runs`, run the matching `gh` commands with its `GH_TOKEN` (60 seconds each at most), write "$ gh: <op> (run by the cloud runner)" to the transcript, and report their output with 0 steps. It SHALL start no model and run no shell text from the job.

#### Scenario: a merge

- **WHEN** the instructions are `{"op":"merge","repo":"a/b","number":3}`
- **THEN** the runner runs `gh pr merge 3 -R a/b --merge`, reports its output with 0 steps, and starts no model

### Requirement: A Deployments request that is not well formed is refused

The runner MUST fail a Deployments job whose instructions are not JSON with "A Deployments request is JSON; this one isn't.", one with another `op` with "Unknown Deployments request: <op>", a `repo` that is not `owner/name` with "Not a GitHub repo: <repo>", a pull request number that is not a positive whole number with "Not a pull request number: <value>", and a `prs` that is not a list of at most 100 with "Expected up to 100 pull requests".

#### Scenario: a repo with shell text in it

- **WHEN** a `merge` request names the repo `a/b; rm -rf /`
- **THEN** the job fails with "Not a GitHub repo: a/b; rm -rf /" and `gh` is not run

#### Scenario: an unknown request

- **WHEN** the instructions are `{"op":"rm"}`
- **THEN** the job fails with "Unknown Deployments request: rm"

#### Scenario: shell text in place of a request

- **WHEN** the instructions are `gh pr list`
- **THEN** the job fails with "A Deployments request is JSON; this one isn't."

### Requirement: A Deployments list reads open and merged pull requests, and runs reads deploys

For `list` the runner SHALL read, for each repo in `repos` (or the repo of `RUNNER_REPO` when none is named), up to 50 open and up to 15 merged pull requests, one JSON object a line. With no repo to read it MUST fail with "No task names a pull request yet, and the cloud runner has no repo (RUNNER_REPO).". For `runs` it SHALL list up to 5 running and up to 5 queued runs of the workflow `deploy-prod.yml` of the named repo, each with `url`, `status` and `createdAt`.

#### Scenario: a list with no repos named

- **WHEN** `{"op":"list","repos":[]}` arrives on a runner whose `RUNNER_REPO` is a GitHub repo
- **THEN** that repo's open and merged pull requests are listed

#### Scenario: a list with nothing to read

- **WHEN** the same request arrives on a runner with no `RUNNER_REPO`
- **THEN** the job fails with the "no repo (RUNNER_REPO)" message

#### Scenario: a check of three pull requests

- **WHEN** `check` names #7 (merged, branch `fix/x` still there), #8 (open, branch gone) and #9 (not found) of `a/b`
- **THEN** the result is three tab-separated lines: `7 a/b MERGED fix/x true`, `8 a/b OPEN gone false` and `9 a/b MISSING  false`

### Requirement: A Deployments delete removes only a merged pull request's own branch

For `delete` the runner SHALL remove a branch only when its pull request is `MERGED` and the branch is not `main`, `master`, `canary`, `develop`, `stable` or one named in the request's `keep`. It SHALL answer one line per pull request: "ok <repo>#<number>" or "fail <repo>#<number>".

#### Scenario: four pull requests, one deletable

- **WHEN** `delete` names #7 (merged, `fix/x`), #8 (open), #9 (merged, `main`) and #10 (merged, `stage`) with `keep: ["stage", "main"]`
- **THEN** the answer is `ok a/b#7`, `fail a/b#8`, `fail a/b#9`, `fail a/b#10`, and one branch is deleted

### Requirement: A run has a turn limit, and is asked for an answer when it reaches it

When a job carries a step limit the runner SHALL raise it to at least 200 turns for a run that works in the repo and 150 otherwise. A run that reaches the limit SHALL be given 10 more turns to answer from what it found; its result then ends with "Cut short: the run reached its N-turn limit, so this answer covers what it found by then.". With no answer the run MUST fail with "stopped at the N-turn limit without a final answer. Narrow the task or split it, then run it again.".

#### Scenario: a research run with a step limit of 8

- **WHEN** the run uses its 150 turns and then answers in 2 more
- **THEN** the transcript holds "! Reached the 150-turn limit: asking for a final answer from what it found", the result ends with the "Cut short" line, and 153 steps are reported

#### Scenario: no answer in the extra turns

- **WHEN** the run also uses its 10 extra turns without an answer
- **THEN** the run fails with "stopped at the 150-turn limit without a final answer" and still reports what it spent

### Requirement: A run stops at its cost cap

When a job carries `maxCostUsd` the runner SHALL pass it to Claude Code as the run's budget, less what the run spent before a suspension and never under $0.01. A run stopped by the budget MUST be reported as an error "stopped at its cost cap ($X spent)" with the cost.

#### Scenario: a cap of $2

- **WHEN** a run with `maxCostUsd: 2` is stopped having spent $2.01
- **THEN** the report is `status: "error"` with `costUsd: 2.01` and an error that contains "cost cap ($2.01 spent)"

### Requirement: An API key is used before a subscription token, until it runs out of credit

With both `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` set, the runner SHALL sign Claude Code in with the key. When a run fails with "Credit balance is too low" (in any letter case), the runner SHALL carry the run on with the token, in the same session when it can be found, write a line that starts "! Billing: the Anthropic API key is out of credit" to the transcript, and start runs on the token for the next 30 minutes before it tries the key again. With no token the run fails.

#### Scenario: the key runs out mid-run

- **WHEN** a run on the key fails with "Credit balance is too low" and a token is set
- **THEN** the run resumes its session signed in with the token, and the next run starts on the token with a "! Billing:" line that says the key was out of credit a short while ago

#### Scenario: only a key is set

- **WHEN** the same failure happens with no token
- **THEN** the run is reported as an error

### Requirement: The transcript says which model a run was routed to, and when it ran on another

When the job's profile carries the server's pick, the runner SHALL start Claude Code on that model, effort and fallback model and write "  Model: <model>, effort <effort> (<reasons joined by "; ">)." to the transcript, then where to set the defaults and the `#model:<name>` and `#effort:<level>` tags. When the session ran on another model, or a runner with only a subscription token was billed to an API key, it SHALL write a line that starts "! Model:" or "! Billing:" at the run's end.

#### Scenario: a routed run

- **WHEN** the profile routes the run to a model with an effort and reasons
- **THEN** Claude Code gets that model, effort and fallback, and the transcript has the "Model:" line

#### Scenario: a profile from an older server

- **WHEN** the profile carries no route
- **THEN** Claude Code keeps its defaults and no "Model:" line is written

### Requirement: ask_user waits for the person's answer

The `run` server's tool `ask_user` SHALL put a question on the job (a `question`, optional `options` to pick from, optional `attachments` by artifact key, and `to` for a role of a plan) and wait, reading the question every 2 seconds, until it is answered; the answer is the tool's result. When the run is stopped while it waits, the result is "Stop: <reason>. Do not continue the task.".

#### Scenario: a question is answered

- **WHEN** the agent asks "Who is Cosmo?" with the option "My son" and the person answers "My son, 7"
- **THEN** the tool returns "My son, 7" and the run goes on

#### Scenario: a question for a role of a plan

- **WHEN** the agent asks "REST or GraphQL?" with `to: "planner"`
- **THEN** the question is stored for the role `planner`, and its answer "REST" is the tool's result

#### Scenario: the run is stopped while it waits

- **WHEN** the job is cancelled while a question is open
- **THEN** the wait ends, and the tool's result starts with "Stop:" and tells the agent not to continue

### Requirement: A tool that is not pre-approved is put to the person

When the agent calls a tool the profile does not allow outright, the runner SHALL put a permission question "Allow <tool>?" on the job with the call's input as JSON (cut to 200,000 characters) and wait for the answer. A yes lets the call run. A no refuses it with "The user denied this." and, when the person wrote a note, " They said: <note>".

#### Scenario: the person says no, with a note

- **WHEN** the agent calls `Bash` with `{"command":"rm -rf /"}` and the person denies it, writing "not that"
- **THEN** the question read "Allow Bash?" with that JSON as its detail, and the call is refused with "The user denied this. They said: not that"

#### Scenario: the person allows the call

- **WHEN** the agent calls `Bash` with `{"command":"ls"}` and the person allows it
- **THEN** the call runs with that input

### Requirement: An instruction sent while a run works reaches the agent

After each tool call, and when the agent is about to end, the runner SHALL take the instructions the person sent since the last time. After a tool call they are added to what the agent reads next, as "The user sent a new instruction while you were working: <text>", then "Take it into account from here on."; several are listed, each after "- ". At the end they send the agent back to work. Each is delivered once. With the server out of reach nothing is delivered and the run goes on.

#### Scenario: an instruction arrives mid-run

- **WHEN** the person sends "Use the staging DB" while the agent runs a tool
- **THEN** the agent reads it after that tool call, and not again after the next one

#### Scenario: an instruction arrives as the agent finishes

- **WHEN** "Also update the README" is waiting when the agent stops
- **THEN** the agent is sent back to work with a reason that holds that text

### Requirement: The run tools upload files, set the title and log decisions

The `run` server SHALL offer `upload_artifact` (a file of at most 100 MB, by `path` and optional `name`, the file's name by default), `set_title` (the title on one line; answers "Run renamed to: <title>"), `log_decision` (needs `decision` and `why`; answers "Logged as decision N.") and `verify_sources` (up to 30 claims). `upload_artifact` MUST refuse the page snapshot of an app check (an `.html` or `.htm` file under a `.verify/` folder). A research run also gets `query_log`.

#### Scenario: a decision is logged

- **WHEN** a run with 2 rows logs the decision "  Use the 2024 price list " with the reason "The 2025 one is a draft"
- **THEN** the row is stored trimmed and the tool answers "Logged as decision 3."

#### Scenario: a decision without a reason

- **WHEN** `log_decision` is called with a blank `why`
- **THEN** the row is refused as an error and nothing is stored

#### Scenario: a run that is not research

- **WHEN** a job's profile has no `omniseek` server
- **THEN** the run has `log_decision` and no `query_log`

### Requirement: verify_sources reads public pages only and marks dead ones

`verify_sources` SHALL answer each claim SUPPORTED, NOT FOUND or DEAD. It SHALL fetch each claim's URL once (15 second timeout, 3 MB cap, 4 at a time), refuse private addresses also after a redirect, and look for the claim's phrase in the page's visible text, ignoring case and quote style. A page SHALL be DEAD when it answers 400 or above, redirects to the site's home page, is a short "not found" page, or is a short sign-in wall.

#### Scenario: a phrase only in a script

- **WHEN** the phrase appears only inside a `<script>` of the page
- **THEN** the claim is NOT FOUND

#### Scenario: a redirect to a private address

- **WHEN** a public URL redirects to a private address
- **THEN** the fetch is refused and the claim is DEAD

### Requirement: The final report lists what the run changed

The runner SHALL report `changes` with the notes the run created, edited and linked through the `notesgraph` tools (calls that succeeded only), the files it wrote with `Edit`, `MultiEdit`, `Write` or `NotebookEdit` (paths relative to the run's folder, texts cut to 8,000 characters), and, in a checkout, git's base, head, branch, commits, stat and patch (cut to 60,000 characters). Lists are capped at 100 notes each and 50 files. A run that changed nothing reports no `changes`.

#### Scenario: a run creates a note

- **WHEN** the agent's `create_document` call for "Movie night" succeeds with doc id `d1`
- **THEN** the final report's `changes.notes.created` is `[{docId: "d1", title: "Movie night"}]`

#### Scenario: a run changes nothing

- **WHEN** the agent only talks
- **THEN** the final report has no `changes`

### Requirement: Note changes are read from the notes tools' own calls

The runner SHALL count a note as created from a `create_document` call that answers with a doc id, as linked from `link_document`, and as edited from `update_document`, `update_document_meta`, `update_block`, `replace_text`, `delete_blocks` or `update_task`. A call that failed, or that answers `success: false`, counts for nothing. A note the run created SHALL NOT also be listed as edited, and each note or link is listed once.

#### Scenario: a note is created and then edited

- **WHEN** the run creates the note `d1` with the title "  Movie\n  night ", updates it, and updates a block of the note `d2`
- **THEN** `changes.notes.created` holds `d1` with the title "Movie night", and `changes.notes.edited` holds `d2` and not `d1`

#### Scenario: a call that failed and a read

- **WHEN** a `create_document` call fails and a `read_document` call succeeds
- **THEN** neither adds anything to `changes`

### Requirement: A run that edited code is sent back until its checks pass, 3 times at most

When the agent stops after editing a code file, and no test, typecheck or lint has passed since the last edit or one that failed has not passed since, the runner SHALL send it back with the reason, up to 3 times. The next stop is let through: the result ends with "Not verified: <why>." and the transcript holds "! Not verified: <why>". A run writing its answer past its turn limit is not sent back, only marked. Files such as `.md` and `.txt` do not count as code.

#### Scenario: code edited after the last passing test

- **WHEN** the agent runs `npx vitest run` (passing), edits `src/a.ts` and stops four times with no further check
- **THEN** the first three stops are sent back, with a reason that names `src/a.ts`, and the fourth is let through with the run marked not verified

#### Scenario: a check that printed failures

- **WHEN** the check after the edit prints "Tests  1 failed | 4 passed" with exit code 0
- **THEN** it does not count, and the agent is sent back

#### Scenario: checks that pass after a send-back

- **WHEN** `yarn test` failed, the run was sent back, and `yarn test` then passes after the last edit
- **THEN** the next stop is let through and the run is not marked

#### Scenario: only a note file was edited

- **WHEN** the agent edits `notes.md` and stops
- **THEN** it is let through

#### Scenario: a run that was suspended in between

- **WHEN** a run is sent back once, waits on a question long enough to be suspended, and is resumed
- **THEN** the round it used and its failing checks still count

### Requirement: A check in the background counts when it ends

A check Claude Code runs in the background SHALL count as neither passed nor failed until the session's transcript says it ended. Exit code 0 with no failures in its output SHALL then pass it, and a "failed" status SHALL fail it; one that was killed counts as neither. A pass SHALL NOT count when code was edited while it ran. A check the shell detached with a single `&` SHALL NOT count at all.

#### Scenario: still running, then green

- **WHEN** the agent edits code and starts `yarn test` in the background
- **THEN** starting it does not make the edit checked, and its end with exit code 0 does

#### Scenario: red in the background

- **WHEN** that `yarn test` ends with exit code 1 and the agent stops
- **THEN** it is sent back with a reason that says `yarn test` failed and has not passed since

#### Scenario: detached by the shell

- **WHEN** the agent edits code, runs `yarn test > out.log 2>&1 &` and stops
- **THEN** it is sent back over the unchecked edit

### Requirement: A failed check is made good only by the same check

A failed check SHALL stay open until a check of the same kind (`vitest`, `tsc`, `yarn test`) passes on the same targets or wider ones, with no filter the failed one did not have. Another kind passing, or the same one on other files, MUST NOT close it. A command that only names a check, such as `rg vitest` or a commit message, is not a run of it, and a check that is not installed is not a failed one.

#### Scenario: other checks pass

- **WHEN** `npx vitest run src/a.spec.ts` fails, then a typecheck and `npx vitest run src/b.spec.ts` pass, and the agent stops with "Done, all tests pass."
- **THEN** it is sent back with a reason that names `npx vitest run src/a.spec.ts`

#### Scenario: the whole suite passes

- **WHEN** `npx vitest run` with no file named then passes
- **THEN** the failed check is closed

#### Scenario: a narrower run passes

- **WHEN** `npx vitest run a.ts` fails and `npx vitest run a.ts -t one` passes
- **THEN** the failed check stays open

### Requirement: Saying "Not verified" does not end a run whose check is failing

An answer that holds "Not verified: <why>" SHALL let a run end only when it was already sent back, none of its checks is failing and it is not a review passing code unchecked: that is for checks that cannot run on this machine. While a check is failing the run SHALL be sent back whatever the answer says, until its 3 times are used.

#### Scenario: a check that cannot run here

- **WHEN** a run that edited code and ran no check stops twice with "Not verified: there's no docker here."
- **THEN** the first stop is sent back and the second is let through, marked not verified

#### Scenario: a failing test called flaky

- **WHEN** `yarn test` failed after an edit and the answers say "Done.", "Not verified: flaky." and "I could not test it."
- **THEN** all three are sent back

### Requirement: A failed last write is sent back once

When a run with no open check stops and its last call that changes something failed, the runner SHALL send it back, unless it was sent back before. A second stop is let through and the run is marked not verified. A failed lookup, such as an `rg` with no match, does not count.

#### Scenario: a note edit that failed

- **WHEN** the run's last call is an `update_block` that failed, and it stops twice
- **THEN** the first stop is sent back with the error, and the second is let through, marked not verified

### Requirement: A PASS verdict is sent back while a check the run made is failing

An answer whose last verdict line is "VERDICT: PASS" SHALL be sent back, up to the same 3 times, while a check the run made is failing, even when the run edited nothing. An answer whose last verdict is "VERDICT: FAIL" SHALL NOT be sent back for that check: reporting it is the work.

#### Scenario: a reviewer whose test run failed

- **WHEN** a run that edited nothing has a failed `yarn test`, then reads a file, and ends "VERDICT: PASS"
- **THEN** it is sent back with a reason that names `yarn test`

#### Scenario: the reviewer reports the failure

- **WHEN** the same run ends "It breaks." and "VERDICT: FAIL"
- **THEN** it is let through

### Requirement: A review passes code only on a check of its own

A plan step with no branch of its own that has code of earlier steps merged in SHALL be sent back, up to the same 3 times, when the last verdict of its answer is PASS and no check has passed in the run, before or after a suspension. "Not verified:" SHALL NOT end it sooner. If its final answer is still such a PASS, the run SHALL fail. Merged work that changed no code file needs no check.

#### Scenario: never checked

- **WHEN** such a step runs no check and stops four times with "VERDICT: PASS"
- **THEN** three stops are sent back with "your verdict is PASS but no test, typecheck or lint command has passed in this run", and the fourth ends the run as failed, with the error "the review passed code it did not check"

#### Scenario: checked after the send-back

- **WHEN** a test passes after the first send-back and it stops with "VERDICT: PASS" again
- **THEN** the run is done with that answer

#### Scenario: the work is rejected

- **WHEN** its answer quotes an earlier "VERDICT: PASS" and ends "VERDICT: FAIL"
- **THEN** it may stop with no check run

#### Scenario: prose

- **WHEN** the merged work changed only `docs/guía.md` and the answer is "VERDICT: PASS"
- **THEN** it may stop with no check run

### Requirement: A site that failed twice is not fetched again in the run

After 2 failed `WebFetch` calls to one site in a run, the runner SHALL refuse further `WebFetch` calls to that site for the rest of the run, with a message that names the site. A site is the host without `www.`, in lower case. Each run counts on its own.

#### Scenario: two failures

- **WHEN** fetches of `https://www.hp.com/1` and `https://hp.com/2` fail
- **THEN** a fetch of `https://www.hp.com/3` is refused with a message that names `hp.com`, and a fetch of another site goes ahead

### Requirement: The profile's skills are loaded as one plugin

Before the agent starts the runner SHALL fetch each skill the profile names into `<job folder>/.skills-plugin` and load them as the plugin `notesgraph-skills`. A URL that starts with `/` is fetched from the NotesGraph server with the runner's token; any other host gets no token. A skill that cannot be loaded is skipped with a transcript line "⚙ skill · <name> ✗ couldn't load it (...); going on without it".

#### Scenario: one skill is missing

- **WHEN** a profile names two skills and the second cannot be fetched
- **THEN** the first is loaded, the transcript says the second could not be loaded, and the run goes on

#### Scenario: a skill note and a skill on another host

- **WHEN** one skill's URL starts with `/` and another's names a different host
- **THEN** the runner's token is sent with the first request only

### Requirement: A skill's files are limited in size and time

The runner MUST skip a skill whose `SKILL.md` is longer than 524,288 characters or takes more than 20 seconds to fetch. One of its other files that is longer than 262,144 characters or cannot be fetched SHALL be left out, with the line "⚙ skill · <name> · <path> ✗ couldn't fetch it (...)", and the skill still loads. A file whose path would leave the skill's folder, or that is named `SKILL.md`, SHALL be left out without a line.

#### Scenario: a file path that climbs out of the folder

- **WHEN** a skill lists a file whose path has a `..` part
- **THEN** that file is not fetched or written, and the skill loads without it

### Requirement: Each use of a skill is recorded without its arguments

When a `Skill` call's result is in, from the main session or a subagent, the runner SHALL record it on the job as `{skill, found, argsLen, sessionId}`: the skill's name, whether it was found, and the length of the arguments, never their text. A record that cannot be written SHALL NOT fail the run.

#### Scenario: a skill is called with arguments

- **WHEN** the agent calls a skill with arguments and the call succeeds
- **THEN** one record is sent with `found: true` and the arguments' length, and the arguments are not in it

### Requirement: A paid tool asks before its first call

For a profile tool marked `paid`, the runner SHALL run the tool's `minutes` command (120 seconds at most) before the first call and put the permission question "Allow mcp__automation__<name>?" with the estimate, worded "about $X.XX (N.N min at $Y.YY/hour)", or "under $0.01 (...)" for less than a cent. A yes covers that tool for the rest of the run, also across a suspension; each paid tool is asked about on its own. A call that bills 0 minutes runs unasked and is no yes for the next.

#### Scenario: a yes, then more calls

- **WHEN** the tool `hosted` at $0.20 an hour counts 30 minutes, the first call is approved and the tool is called again
- **THEN** the question read "Allow mcp__automation__hosted?" with "about $0.10 (30.0 min at $0.20/hour)" in its detail, both calls run with `PAID_APPROVED=1` in their environment, and one question was asked

#### Scenario: calls made at once

- **WHEN** two calls of the same paid tool start together
- **THEN** the person is asked once

#### Scenario: half a minute

- **WHEN** a tool at $0.20 an hour counts 0.5 minutes
- **THEN** the estimate reads "under $0.01 (0.5 min at $0.20/hour)"

### Requirement: A paid call that is not approved does not run

A paid call the person denies MUST NOT run; the agent is told "Not run: the user denied paying for <name> (<estimate>)." and, with a note, " They said: <note>", and a later call asks again. When the `minutes` command fails or its last line is not a number, the call MUST NOT run, nobody is asked, and the answer starts "Not run: could not work out what <name> would cost.". Each answer SHALL be written to the transcript as "$ <name>: <estimate>, approved" or "denied" and logged as a decision.

#### Scenario: a no with a note

- **WHEN** the person denies the first call of `hosted`, writing "use the local one"
- **THEN** the tool does not run, the answer has "denied" and "They said: use the local one", a decision that starts "Do not use the paid tool hosted" is logged, and the next call asks again

#### Scenario: the cost cannot be worked out

- **WHEN** the `minutes` command prints "soon"
- **THEN** the call fails with "could not work out what hosted would cost" and no question is asked

#### Scenario: the run is stopped while the question waits

- **WHEN** the job is cancelled while the cost question is open
- **THEN** the tool does not run and its answer starts "Stop:"

### Requirement: A run that waits long on the person is suspended

When a question has waited as long as the claim's `suspendAfterMs`, and the agent has no other tool call open and no subagent or background task running, the runner SHALL stop Claude Code, keep the job folder with a file `suspended.json` (mode 0600), tell the server with `POST .../jobs/<id>/suspend`, and free the slot. It SHALL report no end and run no teardown. A claim with no `suspendAfterMs` never suspends.

#### Scenario: a permission question waits past the limit

- **WHEN** a `Bash` permission question `q1` waits longer than `suspendAfterMs`
- **THEN** Claude Code is killed, the suspension is posted for `q1`, no end is reported and teardown has not run

#### Scenario: another tool call is still open

- **WHEN** the question waits past the limit while a `Read` call is open
- **THEN** the run keeps waiting and is not suspended

### Requirement: Giving a suspended run back copes with an answer, a stop and a server that is away

When the server's answer to the suspend call says the question was answered meanwhile, the runner SHALL go on with the run in the same claim. When it says the job ended, the runner SHALL run the kept teardown, delete the job folder and end the run as cancelled. When the call fails, the runner SHALL try again, up to 5 times with a longer wait each time, and then leave the run suspended.

#### Scenario: answered while it was being closed

- **WHEN** the person allows the call while the runner posts the suspension
- **THEN** the run resumes its session `s1` in the same claim and ends `done`

#### Scenario: stopped while it was being closed

- **WHEN** the job is cancelled while the runner posts the suspension
- **THEN** teardown runs once, the job folder is removed and the run ends as cancelled

#### Scenario: the server is restarting

- **WHEN** the first two suspend calls fail
- **THEN** the third is made and the run ends suspended

### Requirement: A suspended run goes on where it stopped when it is claimed again

When a job with a kept `suspended.json` is claimed and its question is answered, the runner SHALL resume the same Claude Code session without running setup again, tell the agent the answer, and let an allowed call run once without asking again. When the question is still open the run goes back to suspended and no model starts. When the session cannot be found the run starts over in the files it left, with "! The run's conversation is gone, so it starts over in its files." in the transcript.

#### Scenario: the person allows the call

- **WHEN** the suspended run is claimed after the person allowed the call
- **THEN** the session `s1` is resumed, the call runs unasked, teardown runs once at the end, and the reported steps count both halves

#### Scenario: claimed before the answer

- **WHEN** the job is claimed while the question is still open
- **THEN** it is suspended again and no model is started

### Requirement: Folders of suspended runs that ended elsewhere are cleaned up

At start and then every 10 minutes the runner SHALL look at each suspended job folder and, when the server says the job is `done`, `error`, `cancelled` or `moved`, or answers 404 for it, run its teardown steps, delete the folder and log "removed <job id>: it ended while suspended". A job that still waits, or that the server could not be asked about, keeps its folder.

#### Scenario: one ended, one waits

- **WHEN** two runs are suspended, one is then cancelled and the other still runs
- **THEN** the first folder is removed after one teardown and the second is kept

### Requirement: A run stays open while its background tasks work

The runner SHALL keep the agent's session open after a result while a background task of the run is alive, and SHALL end it 120 seconds after the last background task ended when nothing woke the agent in between. A subagent's result SHALL NOT end the run.

#### Scenario: a background task outlives the result

- **WHEN** the agent gives a result while a background task runs
- **THEN** the session stays open

#### Scenario: nothing happens after the last task

- **WHEN** the last background task ends and the agent stays quiet for 120 seconds
- **THEN** the session is closed and the run ends

### Requirement: Context compression is used only when the proxy answers

When a profile asks for compressed context the runner SHALL probe `<RUNNER_HEADROOM_URL>/health` (default `http://127.0.0.1:8787`, 3 seconds at most) and, when anything answers, send Claude Code's API calls through it and write "  Headroom: compressing this run's context through <url>.". Otherwise it SHALL write "  Headroom: no proxy at <url> (...), so this run's context is not compressed." and run without it. A profile that does not ask is never probed.

#### Scenario: the proxy is down

- **WHEN** a profile asks for compression and nothing answers at the URL
- **THEN** the run goes on without it and the transcript says so

#### Scenario: the proxy answers

- **WHEN** a profile asks for compression and the proxy answers
- **THEN** Claude Code is started with `ANTHROPIC_BASE_URL` set to the proxy's URL

### Requirement: An automation job runs its code in an isolated worker

For a job of kind `automation` the runner SHALL run the job's code as the body of an async function in a worker with an empty environment, where it sees `input`, a read-only `secrets`, `console`, `fetch` and, when the claim carries a run token, `notesgraph`. The JSON of the return value is the result and console lines are the log.

#### Scenario: code that doubles its input

- **WHEN** the code is `console.log("doubling"); return { n: input.n * 2, t: secrets.TOKEN }` with input `{n: 2}` and the secret `TOKEN` set to `t`
- **THEN** the job is reported `done` with the result `{"n":4,"t":"t"}` and "doubling" in the log

#### Scenario: code that throws

- **WHEN** the code logs "step 1" and throws "no luck"
- **THEN** the job is reported as an error "no luck" with "step 1" in the log

### Requirement: Only node automations run on the cloud runner

An automation job with no code MUST fail with "The job carries no code". One with a `shell` flag or a runtime other than `node` MUST fail with "<runtime> automations run on a device with wf, not on the cloud runner".

#### Scenario: a shell automation

- **WHEN** an automation job with the `shell` flag is claimed
- **THEN** it is reported as an error that says shell automations run on a device with wf

### Requirement: Automation code is stopped at its time and memory limits

The runner MUST stop automation code after the job's `timeoutSeconds` (60 seconds by default) with the error "Timed out after Ns", and when it uses more than 256 MB with "Ran out of memory (256 MB)". A return value that is not JSON MUST fail with "the return value is not JSON: ...". A console line is cut at 10,000 characters. A job stopped in the app ends the code at once and is not reported as an error.

#### Scenario: a loop that never ends

- **WHEN** the code is `while (true) {}` with a limit of 1 second
- **THEN** the job is reported as an error that starts with "Timed out"

#### Scenario: stopped in the app

- **WHEN** the job is cancelled while the code waits on a 10 second timer
- **THEN** the code stops at once and the run ends as cancelled

### Requirement: A stop signal makes the runner stop claiming and stop its runs

On `SIGTERM` or `SIGINT` the runner SHALL log "<signal>: finishing running jobs", claim no more jobs, stop the runs it has, wait for them to wind down, and log "stopped". A run stopped this way is reported with no end status, so its lease runs out and the job can be claimed again.

#### Scenario: the container is stopped during a run

- **WHEN** the runner gets `SIGTERM` while an agent run is going
- **THEN** the run is stopped, no `done` or `error` is reported for it, and the process exits after logging "stopped"

### Requirement: The image runs the runner as a non-root user beside a terminal server

The container image SHALL run as the non-root user `node`, with `HOME` at `/work/home` and the work root at `/work`. Its start script SHALL start the terminal server for the runner's device, start it again 10 seconds after it stops with the log line "terminal-serve: stopped (<code>), starting again in 10s", and run the job runner as the container's main process; `RUNNER_TERMINALS=0` leaves the terminal server out.

#### Scenario: terminals are turned off

- **WHEN** the container starts with `RUNNER_TERMINALS=0`
- **THEN** only the job runner runs

#### Scenario: the terminal server stops

- **WHEN** the terminal server exits while the job runner works
- **THEN** it is started again after 10 seconds, and the job runner goes on

### Requirement: A container started as root gives it up

Started as root, which isolation needs, the start script SHALL run the job runner and the terminals as `node`, and nothing after itself as root.

#### Scenario: the container starts as root without isolation

- **WHEN** it starts as root with `RUNNER_ISOLATE` unset or 0, on a volume an isolated runner used
- **THEN** the job, cache and home folders go back to `node`, and the runner and its runs work as `node`

### Requirement: The image carries wf at a pinned commit

The image SHALL hold wf, installed with pip from its git repository at the commit the build argument `WF_REF` names, in the virtual environment `/opt/wf`, with the `wf` command on the `PATH`. A change in wf MUST NOT reach the cloud runner until `WF_REF` is changed and the image is built again.

#### Scenario: a setup step calls wf

- **WHEN** a profile's setup step runs `wf agent prepare-task`
- **THEN** it is the wf of the pinned commit that answers

#### Scenario: wf moves on

- **WHEN** wf's own repository gets a new commit and `WF_REF` stays as it is
- **THEN** an image built after that still holds the wf of `WF_REF`

### Requirement: The cloud device serves terminals in a clone of the runner's repo

The terminal server SHALL serve the device `RUNNER_DEVICE_KEY` (default `cloud`) in every workspace of `RUNNER_WORKSPACES`, and exit with code 2 and "terminal-serve: RUNNER_NG_URL, RUNNER_NG_TOKEN and RUNNER_WORKSPACES are required" with one missing. A session SHALL start in a clone of `RUNNER_REPO` at `<work root>/terminal/<repo name>`, made once and never pulled or reset, or in `<work root>/terminal` with no repo or a failed clone. A plain shell is served only with `RUNNER_TERMINAL_SHELL=1`.

#### Scenario: a terminal is opened on the cloud device

- **WHEN** a session is opened on the runner's device and `RUNNER_REPO` names a repo `notes`
- **THEN** it starts in `<work root>/terminal/notes`

#### Scenario: the clone fails

- **WHEN** the repo cannot be cloned at first start
- **THEN** the log says "could not clone it" and sessions start in `<work root>/terminal`

### Requirement: A terminal's Claude Code gets the workspace's notes tools from an owner-only file

For each workspace the terminal server SHALL write `~/.wf/terminal/mcp-<workspace id>.json` with mode 0600, in a folder made with mode 0700, naming the `notesgraph` MCP server at `/api/workspaces/<id>/mcp` with the runner's token, and SHALL start a `claude` session as `claude --mcp-config <that file>`.

#### Scenario: a Claude Code session is opened in a workspace

- **WHEN** a `claude` session is opened on the cloud device for workspace `ws-1`
- **THEN** it runs `claude --mcp-config` with the file `mcp-ws-1.json`, which only the runner's user can read
