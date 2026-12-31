# mcp-agent-control: sources

## Code

- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: the tools (`startAgentRun`, `agentRunStatus`, `catchUpTool`, `listAgentRunsTool`, `automationRunStatusTool`, `set_automation_description`), `automationTools` (one tool per runnable automation), `indexedBlockText`, the 45 s wait (`AUTOMATION_WAIT_MS`, `AUTOMATION_POLL_MS`), `MAX_LISTED_RUNS` and the write gate.
- `packages/backend/server/src/plugins/copilot/mcp/subtask-runs.ts`: what `start_agent_run` queues (`subtaskJobBody`, the kinds, the worker contract) and what `agent_run_status` answers (`runStatusAnswer`, `hasEnded`, the `next` texts).
- `packages/backend/server/src/plugins/copilot/mcp/run-output.ts`: the schema check (`outputSchemaProblem`), what a run is told about its output (`outputBrief`), and the check of its answer (`checkOutput`).
- `packages/backend/server/src/plugins/copilot/mcp/agent-runs.ts`: `list_agent_runs`'s window and each run's summary (`agentRunsAnswer`, `summarizeRun`).
- `packages/backend/server/src/plugins/copilot/mcp/automation-tools.ts`: which automations are runnable (`notRunnableReason`), tool names and descriptions, the run's answer (`automationRunAnswer`) and the wait (`waitForRun`).
- `packages/backend/server/src/plugins/registry/catch-up.ts`: the catch-up: waiting decisions, thread tags and details, the next move and the text.
- `packages/backend/server/src/plugins/registry/run-progress.ts`: side effects read from a transcript (`sideEffects`), kinds of run, `minutes` and quiet limits.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `enqueue` (what the queue keeps and refuses), `startRefusal` and `MAX_START_DEPTH` (how deep runs may start runs), `get`, `quietLimits` and `catchUp` (the run and at most 20 runs it started, `MAX_CATCH_UP_RUNS`).
- `packages/backend/server/src/plugins/registry/duplicate-starts.ts`: which starts may share a run already going (`mayShareRun`): not one that carries a payload, such as an output schema.
- `packages/backend/server/src/models/registry-job.ts`: `list` (newest first, the title and transcript search) and `latestStates`.
- `packages/backend/server/src/plugins/automations/describe-run.ts`: `cleanDescription` and the 600 character limit.
- `packages/backend/server/src/plugins/copilot/mcp/secret-guard.ts`: `guardSecrets`, called on what `start_agent_run` is given.
- `packages/backend/server/src/plugins/copilot/mcp/controller.ts`: builds the tool list on every request and answers "Tool not found" for a name that is no longer in it.

## Tests

- `packages/backend/server/src/__tests__/copilot/mcp-subtask-runs.spec.ts`: `start_agent_run`, `agent_run_status` and `catch_up` through the provider, over a stubbed job service; the depth limit over the real job service with jobs in memory.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/subtask-runs.spec.ts`: the queued body, the worker contract, and the status answer: `since`, counts, `stuck`, `next`.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/run-output.spec.ts`: the schema check, the output check, coverage, and the brief given to the run.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/agent-runs.spec.ts`: a run's summary, clipping, and the days window.
- `packages/backend/server/src/__tests__/copilot/mcp-automation-tools.spec.ts`: the automation tools, their names and descriptions, the loop and deletion refusals, `automation_run_status` and `set_automation_description`.
- `packages/backend/server/src/plugins/registry/__tests__/catch-up.spec.ts`: picks, waiting decisions, thread tags, the next move and the text.
- `packages/backend/server/src/plugins/registry/__tests__/run-progress.spec.ts`: side effects in a transcript, an automation's output lines, and quiet limits.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: the job service's `catchUp`: the starter first, then the runs it started, oldest first.

## Related specs

- `agents/agent-run-lifecycle`: queuing a run (devices open to agents, the brief's length limits, the waiting line, sharing a run already going, holding a run), a run's states, the transcript and its offsets, the kinds of run and how a kind's quiet limit is worked out.
- `agents/agent-definitions`: the agent profiles `workflow`, `claude-code` and `research`.
- `agents/run-questions-and-approvals`: the questions a run asks a person, which `waitingFor` and `catch_up` report.
- `agents/plans`: plan runs, which are caught up the same way, and hand-off questions.
- `agents/run-review`: the review agent that uses `list_agent_runs`.
- `automations/automations`: automations, their deployments, triggers, runs and descriptions, starting one and its default device.
- `mcp/mcp-server`: the endpoint, the write gate, the `X-NotesGraph-Run` header that names the calling run, the secret guard and the refusal of unknown and invalid arguments.
- `mcp/mcp-write`: `file_task` and `update_task`, which a coordinator uses with `start_agent_run`.

## Requirements with no test

- Listing runs is always offered and starting or following them needs the write tools: every test turns the write tools on.
- kind picks the agent profile that works the task: `claude-code`, and the agent names.
- start_agent_run needs the right to edit the task's note: the "Agent runs are not available on this server." answer.
- start_agent_run bounds its text arguments.
- The run's title comes from the task's text: the 120 character cut and the "Subtask in <note title>" title.
- The run's context says where the task is and who started it: the "Untitled" note title.
- parentJobId records which run started this one: that the queue drops an id that is not a run of this workspace.
- The output asked of a run is handed to it and kept with it: the limits on `exclusion` (200 entries, 300 characters).
- previousRunId goes on from an ended run: an earlier run that left no result.
- A start the queue refuses is reported, and a shared run is flagged: the "Couldn't start the run:" error.
- agent_run_status gives the run's open questions and clipped text: the 2,000 character cut of `result` and `error`.
- A run is called stuck by what it did, not by what its log says: the hours form of `quietFor` and `quietLimit`.
- next names one thing for the follower to do: the "Still running" text, and the order when a question, a stuck run and `since` apply together.
- The output check reports schema, evidence and exclusion problems: the cap of 20 problems.
- Coverage is best-effort unless the run says what it checked against: dropped `grounding` entries are tested through the missing-evidence problem only; a null `confidence` is not tested.
- catch_up sums up a run and the runs it started: the limit of 20 started runs.
- Decisions that wait on the person come first: that a hand-off question is left out, the 400 character cut of `evidence`, and `from` when the run has no title.
- Each thread carries exactly one of five tags: the `held` and `moved` states, and a run with only a hand-off question open.
- A thread's detail says what came of it: "failed, without a reason" and "stopped".
- A running thread's detail says where the run is.
- A thread that waits on the person says how many questions are open: more than one question, and a run with a question open whose state is not `waiting`.
- list_agent_runs lists the recent agent runs, newest first: the tool itself is not called by any test, so `status`, `search`, the bounds on `days` and the 300 run cap are untested. The window is tested on the helper.
- An automation's tool name is made from its name: accented letters, and the whole id added when two names still match.
- An automation tool's description says what it does and where it runs: an automation deployed to one device.
- Calling an automation's tool starts it and waits up to 45 seconds: the 45 second limit, the 1.5 second interval and a dropped request (the test's run has ended at the first read), and a blank `target`.
- An automation's run is answered in one shape: that `logTail` is left out when there is no log.

## Open questions

- `agent_run_status` and `catch_up` say "It only reads", but reading a run through the job service can write to it: it notes a lost runner or an unclaimed run in the transcript and finishes a stale move. Should the descriptions say so, or the read be made free of writes?
- `agent_run_status` and `catch_up` are listed only where the write tools are on, although they change no note. Should they be listed with the read tools?
- `start_agent_run` checks `Doc.Update` on the note but not that `blockId` is a block of it, or a to-do. A wrong id queues a run whose context tells it to find a block that is not there. Should the block be checked?
- A run's `outputSchema` and `exclusion` are kept in the job's payload, and the queue does not share a run that has a payload, so a start with a schema never joins a run already going, even for the same task. Is that intended?
- `list_agent_runs` passes `status` to the query as given. Its description names six statuses, but any text is accepted and an unknown one answers an empty list. Should an unknown status be refused?
- `list_agent_runs` reads the 300 newest matching runs and then applies `days`. In a workspace with more than 300 agent runs inside the window, the older ones are left out and `count` does not say so. Should the answer say it was cut?
- The worker contract's first paragraph is kept word for word alike with wf's subagent contract by hand (a comment in `subtask-runs.ts` names the wf file). Nothing checks the two against each other. Should a test?
- `catch_up` lists only the runs started directly by the named run. Runs those started in turn are not included, though the tool's description says to pass your own run's id "for everything you coordinate". Should it walk further down?
- `docs/reference/automations.md` gives the automation tool's answer as `{automationId, runId, status, ended, target, output, error, logTail?}`. The code also answers `jobId`, `createdAt`, `startedAt` and `finishedAt`. The doc is behind the code.
- The server builds the tool list again on every request. An automation deleted or renamed after a client listed the tools is therefore answered by the endpoint with "Tool not found: <name>", and the tool's own `"<name>" no longer exists.` refusal is reached only if the automation goes between the start of that request and the call. `docs/reference/automations.md` says the tools "are made when a session lists them" and that a deleted one "is refused when called": the refusal holds, but it is the endpoint's, with another message. Which is meant?
- `set_automation_description` accepts up to 4,000 characters and stores 600. The answer returns the stored text, but nothing says it was cut. Should the limit on the argument be 600?
- An automation tool's schema lists the deployed devices as the allowed values of `target`, but the tool passes any text of up to 100 characters on, and the automation service refuses a device it is not deployed to. Should the tool check `target` itself?
- A run that starts an automation whose code starts an agent run begins a new chain: the automation's job does not record the run that started it, so the limit of 3 does not reach across it. An automation cannot be started again by a run it started itself, but two automations could take turns. Should the automation's job record its starter?
