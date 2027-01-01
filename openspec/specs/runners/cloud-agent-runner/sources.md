# cloud-agent-runner: sources

## Code

- `tools/agent-runner/src/main.ts`: the entry point: the settings it needs, registering the device, the stop signals.
- `tools/agent-runner/src/serve.ts`: the claim loop, the two lanes, the running and final reports, giving a suspended run back.
- `tools/agent-runner/src/run-job.ts`: one agent run from setup to teardown: the job folder, the prompt, Claude Code's options, the turn limit, the cost cap, sign-in, Headroom.
- `tools/agent-runner/src/automation.ts`: setup and teardown steps, placeholders, the profile's tools as an MCP server.
- `tools/agent-runner/src/run-tools.ts`: the `run` MCP server (`ask_user`, `upload_artifact`, `verify_sources`, `set_title`, `log_decision`, `query_log`), permission questions, steering.
- `tools/agent-runner/src/narrate.ts`: the transcript lines.
- `tools/agent-runner/src/api.ts`: the HTTP calls the runner makes to NotesGraph.
- `tools/agent-runner/src/health.ts`: the readings the runner gives for a health check.
- `tools/agent-runner/src/github.ts`: the Deployments requests answered with `gh`.
- `tools/agent-runner/src/code-runner.ts`: automation code in a worker, its limits and the `notesgraph` helper.
- `tools/agent-runner/src/suspend.ts`: suspending a waiting run, `suspended.json`, resuming, the clean-up sweep.
- `tools/agent-runner/src/changes.ts`: what a run changed in notes, files and git.
- `tools/agent-runner/src/verify-gate.ts`: sending back a run whose checks are failing or missing, the 3 rounds, the verdict of a review.
- `tools/agent-runner/src/check-command.ts`: which checks a shell command runs, and when one passing makes up for another that failed.
- `tools/agent-runner/src/verify-urls.ts`: fetching and judging the pages `verify_sources` checks.
- `tools/agent-runner/src/fetch-guard.ts`: refusing a site that failed twice.
- `tools/agent-runner/src/skills.ts`: fetching the profile's skills into one plugin.
- `tools/agent-runner/src/available.ts`: the "Available here" block: looking for commands, listing NotesGraph's tools, which secrets are set.
- `tools/agent-runner/src/skill-ledger.ts`: recording each `Skill` call.
- `tools/agent-runner/src/paid.ts`: asking before a paid tool's first call.
- `tools/agent-runner/src/login-router.ts`: which sign-in a run starts on after a key ran out of credit.
- `tools/agent-runner/src/model-check.ts`: the "! Model:" and "! Billing:" lines.
- `tools/agent-runner/src/session-input.ts`: keeping the session open for background tasks.
- `tools/agent-runner/src/claude-process.ts`: starting Claude Code as a process the runner can kill.
- `tools/agent-runner/src/local-only.ts`: files `upload_artifact` refuses.
- `tools/agent-runner/src/workdir.ts`: the job folder's path.
- `tools/agent-runner/src/query-log.ts`: a research run's record of searches and fetches.
- `tools/agent-runner/src/moved.ts`: restoring a run that moved here from another device.
- `tools/agent-runner/src/plan-work.ts`: a plan step's branch and writable paths, and whether the work merged in for it changed code.
- `tools/agent-runner/Dockerfile`: the image: the user, `HOME`, the work root, the pinned wf.
- `tools/agent-runner/start.sh`: gives up root, starts the terminal server and then the runner.
- `tools/agent-runner/terminal-serve.py`: serves terminals for the runner's device.
- `scripts/prod/agent-runner.md`: the operator's guide; read as a doc, not as evidence.

## Tests

- `tools/agent-runner/src/__tests__/runner.spec.ts`: steps and tools, the transcript, the turn limit, questions, decisions, steering, a whole run, the lanes, reports, skills, sign-in, Headroom, routing.
- `tools/agent-runner/src/__tests__/automation-jobs.spec.ts`: automation jobs, the kinds a claim asks for, the automation lane.
- `tools/agent-runner/src/__tests__/code-runner.spec.ts`: automation code, its limits and the `notesgraph` helper.
- `tools/agent-runner/src/__tests__/suspend.spec.ts`: suspending, resuming and cleaning up.
- `tools/agent-runner/src/__tests__/changes.spec.ts`: the record of what a run changed.
- `tools/agent-runner/src/__tests__/verify-gate.spec.ts`: the verify gate, which commands are checks and which check covers which.
- `tools/agent-runner/src/__tests__/loop-stop.spec.ts`: whole runs of plan steps that review code, and what counts as merged code.
- `tools/agent-runner/src/__tests__/verify-urls.spec.ts`: page text, dead pages, redirects.
- `tools/agent-runner/src/__tests__/fetch-guard.spec.ts`: the fetch guard.
- `tools/agent-runner/src/__tests__/github.spec.ts`: Deployments requests and the workflow permission check.
- `tools/agent-runner/src/__tests__/skills.spec.ts`: skill files and the stripped header.
- `tools/agent-runner/src/__tests__/available.spec.ts`: the "Available here" block, tools too old, names kept out of the shell.
- `tools/agent-runner/src/__tests__/skill-ledger.spec.ts`: the skill ledger.
- `tools/agent-runner/src/__tests__/paid.spec.ts`: paid tools.
- `tools/agent-runner/src/__tests__/model-check.spec.ts`: model and billing drift.
- `tools/agent-runner/src/__tests__/session-input.spec.ts`: the session's input stream.
- `tools/agent-runner/src/__tests__/local-only.spec.ts`: files that are not uploaded.
- `tools/agent-runner/src/__tests__/query-log.spec.ts`: the query log.
- `tools/agent-runner/src/__tests__/moved.spec.ts`: a moved run's restore.
- `tools/agent-runner/src/plan-work.spec.ts`: a plan step's work.
- `tools/agent-runner/src/__tests__/fake-notesgraph.ts`: the stand-in server the tests run against.

## Related specs

- `runners/runner-protocol`: the claim, report, question, suspend, artifact and checkpoint calls the runner makes.
- `runners/runner-credentials-and-guards`: isolation, the credential proxy (and that a proxied run goes without Headroom), the push guard and what it keeps out of teardown, the approval gate, the denied secret files and the rules taken from wf.
- `runners/device-registry`: the device the runner registers, jobs at once, and what the server does with a health check's result.
- `runners/remote-terminal`: the terminal events the image's terminal server speaks.
- `agents/agent-definitions`: the profile a job carries (tools, servers, setup, teardown, skills).
- `agents/agent-run-lifecycle`: a job's states on the server.
- `agents/run-questions-and-approvals`: questions, permission answers and "Allow all" on the server and in the app.
- `agents/agent-spend-and-routing`: the cost cap, the model route and paid tools as the server sets them.
- `agents/run-move-and-checkpoint`: moving a run; the runner's restore of a checkpoint belongs there.
- `agents/plans`: plan steps; the branch and writable paths the runner enforces belong there.
- `agents/skill-library`: where skills come from and the skill-use records.
- `agents/run-review`: the changes and decisions a finished run shows.
- `capture/research`: research runs, OmniSeek and the query log.
- `automations/automations`: what an automation is and the API its code calls.
- `platform/release-and-deploy`: the Deployments screen that sends the `github:` requests.
- `platform/production-operations`: how the container is run in production, with its memory, process and network limits.
- `workflow: runner/cloud-runner-contract`: what the image takes from wf: `wf agent prepare-task`, `serve` for terminals and the imported rules.
- `workflow: safety/run-hardening`: the same rule on a device for a site that failed twice.
- `workflow: safety/repo-trust-limits`: the secret file list and the skill header rule the runner shares with wf.
- `workflow: runner/agent-service`: the same choice between an API key and a subscription on a device.

## Requirements with no test

- A review passes code only on a check of its own: that a run moved here from another device is compared with `origin/HEAD`. The comparison is tested, the choice of the commit is not.
- The runner refuses to start without its settings.
- The runner warns at start when its GitHub token cannot start workflows: the log lines. How a 403, a 404 and anything else are read is tested.
- The runner registers itself as a device in every workspace it serves.
- The runner asks each workspace for work, for the kinds it has room for: the runner's name, the 5 and 20 second waits, and the `version`. The kinds are tested.
- Agent runs are limited by the app's jobs at once, else by RUNNER_MAX_JOBS: the log line and the default of 1.
- The runner logs each job it takes and how it ended.
- A running job is reported while it runs: the report every 60 seconds with no text, and the stop on `moved`.
- The transcript reads as a list of what the agent did: the 160 and 400 character cuts, the "✗" result and the subagent's lines.
- The transcript opens with what runs and closes with how it ended: the "$ claude" line, the MCP server line and the 300 character cut.
- Each agent run works in a folder of its own, removed when it ends: `prompt.md`, and the emptying before a run.
- The profile's setup and teardown steps run as shell commands: the 600 second default, and teardown after a failed run.
- A setup step that fails stops the run before any model runs: that a failed teardown step leaves the run's end as it was.
- Steps and tools get the run's values as placeholders: the error on a runner with no `RUNNER_REPO`.
- The profile's tools are shell commands the agent calls: the time limit and the 20,000 character cut.
- Steps and tools never see the Claude credentials.
- The runner answers a health check itself: that `disk` is the fuller of `/` and the work root.
- A Deployments request that is not well formed is refused: the limit of 100 pull requests.
- A Deployments list reads open and merged pull requests, and runs reads deploys: `runs`, and the limits of 50, 15 and 5.
- A Deployments delete removes only a merged pull request's own branch: `master`, `canary`, `develop` and `stable`. `main` and `keep` are tested.
- A run stops at its cost cap: the $0.01 floor.
- A tool that is not pre-approved is put to the person: the 200,000 character cut.
- The run tools upload files, set the title and log decisions: `set_title`, and the 100 MB cap.
- verify_sources reads public pages only and marks dead ones: the timeout, the size cap and the 4 at a time.
- A skill's files are limited in size and time: both size limits, the 20 second timeout and the line for a file that could not be fetched. The path check is tested.
- A paid tool asks before its first call: the 120 second limit on the `minutes` command.
- Only node automations run on the cloud runner.
- The system prompt ends with what is available to the run: the block on a run that goes on after a suspension.
- A run starts even when what is available cannot be read: the 10 second limit on the tool list.
- Folders of suspended runs that ended elsewhere are cleaned up: the 10 minute interval, and a job the server answers 404 for.
- Automation code is stopped at its time and memory limits: the memory limit and the 10,000 character cut.
- A stop signal makes the runner stop claiming and stop its runs.
- The image runs the runner as a non-root user beside a terminal server: the terminal server.
- A container started as root gives it up: checked only by `tools/agent-runner/container-test/isolation.mjs`, which is run by hand.
- The image carries wf at a pinned commit.
- The cloud device serves terminals in a clone of the runner's repo.
- A terminal's Claude Code gets the workspace's notes tools from an owner-only file.

## Open questions

- The capability is described as "an isolated container", and `scripts/prod/agent-runner.md` gives the limits (4 GB of memory, 512 processes, a network without the database). Those are in the production compose file, which is not in this repository, so nothing here states them as a requirement.
- On a stop signal the log says "finishing running jobs", but the runs are stopped and reported with no end; each is claimed again only after its lease of up to 300 seconds runs out. Whether runs should finish first is undecided.
- The claim loop's own default for agent runs at once is 2, while the entry point always passes `RUNNER_MAX_JOBS` or 1, so the 2 is never used.
- `ask_user` tells the agent "at most 10" options and "at most 6" attachments, but the runner does not enforce either number.
- An edit made by a shell command (`sed`, a here-document) is not seen, so such a run is not sent back for it.
- `verify_sources` checks the first 30 claims and drops the rest without saying so.
- Only a setup step that names `{repo}` triggers the "no repo" error; tools and teardown steps are not looked at.
- The Claude sign-in is checked last at start: a runner with neither `ANTHROPIC_API_KEY` nor `CLAUDE_CODE_OAUTH_TOKEN` first registers its device as an agent target in every workspace, and only then exits with code 2.
- A `RUNNER_MAX_JOBS` or `RUNNER_AUTOMATION_JOBS` that is not a number is not refused. The lane's size then compares false against it, so the runner claims no job of that kind and says nothing.
- A teardown step that fails is shown in the transcript only. The steps after it do not run and the job's end does not say so.
- The start check of OmniSeek is specified here because the runner does it; the research method and the query log are left to `capture/research`.
- When a run finishes but its `done` report is refused, the runner then reports the job as an error with the refusal's text, so a finished run can be shown as failed.
- Mismatch with `workflow: runner/cloud-runner-contract`: the Workflow profile's `task` step has 300 seconds, up to 240 of them waiting for the git lock, while the `wf agent prepare-task` it runs gives the repository's `scripts/worktree-setup.sh` up to 600. Past 300 seconds the run fails with the wf task already In Progress.
- Mismatch with `workflow: runner/cloud-runner-contract`: wf keeps a job's task in `task.json` in the job folder, but the runner empties that folder at every start that does not resume a suspended run. A Workflow job claimed again after its lease ran out gets a second `CLOUD-n` task and branch; the first task stays In Progress, and its worktree stays in the cache when the container was killed.
- Mismatch with `workflow: runner/cloud-runner-contract`: the start script starts terminals again only when wf's `serve` ends, but `serve` goes on running, and gives no event, when the server refuses the attach. The cloud device then serves no terminal and the log only lacks its "serving terminals for" line.
- Mismatch with `workflow: runner/cloud-runner-contract`: the server's profiles let a cloud run call `wf notes` commands unasked, but the run's environment has no `NOTESGRAPH_WORKSPACE` and the wf config the server writes has no `deploy.notesgraph`, so each one ends with "No NotesGraph workspace configured." The agent still has the `notesgraph` MCP tools.
- Mismatch with `workflow: runner/cloud-runner-contract` (no effect on a run): the server writes a top-level `backend`, and `name`, `git_enabled` and `github_enabled` inside the project, into the wf config; wf reads none of them.
- The wf config and the checkout on the volume are written once. A later change of `RUNNER_REPO_BRANCH` or `RUNNER_REPO` does not reach them, so Workflow jobs keep branching from the old base. Should the setup rewrite them?
