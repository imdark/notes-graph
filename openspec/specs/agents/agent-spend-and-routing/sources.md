# agent-spend-and-routing: sources

## Code

- `packages/backend/server/src/plugins/registry/model-router.ts`: `routeModel` (kinds, word lists, defaults, the small-cap rule, the tags, the fallback), `overridesIn`, `parseSavedRoutes`, `agentRoutesDto`.
- `packages/backend/server/src/plugins/registry/session-limit.ts`: `isSessionLimit`, `parseSessionReset`, `sessionLimitRunAfter` and their limits (30 minutes, 60 seconds, 8 days).
- `packages/backend/server/src/plugins/registry/jobs.ts`: `parseUsd`, `monthStart`, `checkBudget`, `budget`, `setBudget`, `spend` (120 days, 5,000 runs), the session-limit branch of `report`, `profile` (where the route is added on a claim) and `savedRoutes`.
- `packages/backend/server/src/plugins/registry/controller.ts`: the `agent-routes`, `agent-budget` and `agent-spend` routes and their permission checks.
- `packages/backend/server/src/models/registry-job.ts`: `requeue`, `holdQueued`, `heldUntil`, `spentSince`, `endedSince`, `getBudget`, `setBudget`, and the claim that skips a job before its `runAfter`.
- `packages/backend/server/src/models/user-settings.ts`: `agentRoutes`, where a user's saved choices are kept.
- `tools/agent-runner/src/run-job.ts`: `routeLine`, and the model, effort and fallback given to Claude Code.
- `tools/agent-runner/src/model-check.ts`: `modelDrift`, `billingDrift`.
- `packages/frontend/core/src/desktop/pages/workspace/agents/budget-line.tsx`: the month's spend and the budget editor on the Agents page.
- `packages/frontend/core/src/desktop/pages/workspace/agents/spend-by-project.tsx`: the spend table on the Agents page (4 weeks).
- `packages/frontend/core/src/modules/agents/services/run-spend.ts`: `weekStarts`, `projectFromProps`, `spendByProject`.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/model-effort.tsx`: the "Model and effort" table in the settings.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: the app's calls to the budget and spend routes.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-log-status.ts`: `waitingText`, what an empty log says for a held job.
- `packages/frontend/core/src/modules/agents/services/executor.ts`: the "⏸ Session limit reached on" line a watched device run gets.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/model-router.spec.ts`: every kind and default, saved choices, the small cap, the tags, what a save refuses, the routes table.
- `packages/backend/server/src/plugins/registry/__tests__/session-limit.spec.ts`: each wording of the limit message, reset times, the run-after time.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: a run put back for the limit and the queue held with it; a new run that waits too; an ordinary failure; the budget refusal; the spend report; the cost cap on a job.
- `tools/agent-runner/src/__tests__/runner.spec.ts`: the routed model, effort and fallback given to Claude Code and the transcript line; a claim with no routing.
- `tools/agent-runner/src/__tests__/model-check.spec.ts`: a run on another model, answers from the fallback only, the helper model, billing to an API key.
- `packages/frontend/core/src/modules/agents/services/run-spend.spec.ts`: week starts, the project property, grouping and ordering.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/model-effort.spec.tsx`: the table, a changed effort, a server with no registry, a refused save.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-log-status.spec.ts`: the empty log's text for a held job and for a hold that has passed.
- `packages/frontend/core/src/modules/agents/services/executor.spec.ts`: a job held for the session limit says so in the run's log.

## Related specs

- `agents/agent-run-lifecycle`: queuing, claiming and reporting a job; the limits on how many runs may wait and for how long; the step limit.
- `agents/run-move-and-checkpoint`: the part of a cost cap that goes with a moved run; a moved job is not put back by a session limit.
- `agents/agent-definitions`: where an agent's cost cap and model are set.
- `agents/run-questions-and-approvals`: the approval a run needs before it spends money through a tool.
- `runners/runner-protocol`: the report that carries `costUsd` and `tokens` and how the server cleans and keeps them; the claim answer that carries `profile.routing`.
- `runners/cloud-agent-runner`: the cloud runner's sign-in and run profile; the spending limit it gives Claude Code for a job with a cost cap, and the cost it reports.
- `runners/runner-credentials-and-guards`: which Claude account or key a run is billed to.
- `workflow: runner/agent-job-runner`: how `wf agent serve` applies `profile.routing` and reports cost on a device.
- `workflow: runner/agent-service`: which Claude sign-in (API key or subscription) a device's runs are billed to.

## Requirements with no test

- A workspace's monthly agent budget can be read.
- The budget is set by those who may change workspace settings.
- The server reports what ended runs cost: the default of 28 days and the 5,000 limit.
- The Agents page shows the month's spend and sets the budget.
- The Agents page shows spend by project: the table itself. The grouping is tested.
- A claimed job is told which model and effort to run on: that the claim answer carries the route. The route itself is tested.
- The starter's saved choice for a kind replaces its default: a job with no starter, and settings that cannot be read.
- A user reads and saves their model and effort per kind: the two routes. What they build and check is tested.
- A save with an unknown kind, model or effort is refused whole: a body with no `saved`.
- The rest of the device's queue waits for the limit too: a job moved to a held device, and the claim that skips a job before its `runAfter`.
- A run stopped by the Claude session limit goes back in the queue: a `done` report whose short result is the limit message, and a cancelled or moved job.
- A limit report's cost is not kept.
- The reset time is read from the limit message: a dated reset that falls in next year, and an unknown zone.

## Open questions

- The run's transcript and the routing reasons send the reader to "the Agents page" to set the defaults, but the "Model and effort" table is in the Agents section of the settings dialog. The budget is on the Agents page.
- The settings table describes "Notes task that needs thought" as "Says research, design, plan and the like", but "plan" is not among the hard words.
- The monthly budget is checked when a person's or tool's agent run is queued. It is not checked for an automation's own job or for the continuation of a moved run. A run counts toward the month it was created in (UTC), not the month it spent in. Is that meant?
- A moved run and its continuation are two rows in the spend report, and both count toward the month's spend. Is the first job's cost meant to be counted beside the continuation's?
- Putting a job back for the session limit does not check that the job was running: a late limit report for a job that already ended as `done` or `error` would queue it again.
- A report that is the limit message has its `costUsd` and `tokens` dropped, so what the stopped attempt spent is not counted toward the budget. Is that meant?
- The small-cap rule moves only `opus` to `sonnet`; a saved or default `fable` choice is left as it is under a cap below $1.
- A `#model:` tag is matched by containment, so an id such as `claude-opus-5-5` chooses `opus`, and the first alias in the order haiku, sonnet, opus, fable that the id contains wins.
- The code comment cites a research note kept outside the repo for the reasoning and prices behind the tiers; it was not read for this spec.
- Whether a device's runner (wf) acts on `profile.routing` is specified in the workflow repo; here only the cloud runner is covered.
