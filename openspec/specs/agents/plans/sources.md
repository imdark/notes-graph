# plans: sources

## Code

- `packages/backend/server/src/plugins/plans/spec.ts`: reading and checking a plan (`parsePlan`), lanes and globs, `readySteps`, `missingSections`, what a step is told and given (`stepInstructions`, `stepContext`), `questionRoute`, the hand-off's instructions and context, `readVerdict`.
- `packages/backend/server/src/plugins/plans/service.ts`: `PlanService`, the conductor: start, list, advance, queue a step, open a gate, take a finished job, send work back from a check, answer a gate, stop, choose a device, route and hand off questions, estimate.
- `packages/backend/server/src/plugins/plans/controller.ts`: the `/api/plans/workspaces/:workspaceId` endpoints and who may call each.
- `packages/backend/server/src/plugins/plans/allocate.ts`: the Work split: `readSplit`, `splitInstructions`, `splitProblem`, `allocate`.
- `packages/backend/server/src/plugins/plans/work.ts`: a step's `work` (branch, merges, writable paths, fresh), the paths a run changed, `workProblem`.
- `packages/backend/server/src/plugins/plans/estimate.ts`: the cost estimate from past costs.
- `packages/backend/server/src/plugins/plans/catch-up.ts`: a plan run as a catch-up.
- `packages/backend/server/src/plugins/plans/templates.ts`: the shipped plan, `software-factory`.
- `packages/backend/server/src/plugins/plans/index.ts`: the plugin module.
- `packages/backend/server/src/models/plan-run.ts`: stored runs and steps: moving a step between states, resetting steps sent back, device loads, past costs.
- `packages/backend/server/src/plugins/registry/jobs.ts`: a job's plan fields on enqueue, the question router (`routeQuestionsWith`, `ask`), and the finished event sent when a plan step's job is cancelled.
- `packages/backend/server/src/plugins/registry/push.ts`: `planNotice`, the push for a gate and for a run's end.
- `packages/frontend/core/src/modules/agents/services/plans.ts`: the app's side: `PlansService`, `waitingGates`, `planProgress`, `planDevice`, `planCostText`.
- `packages/frontend/core/src/modules/agents/services/plan-graph.ts`: the graph layout.
- `packages/frontend/core/src/desktop/pages/workspace/agents/plans-section.tsx`: plan runs, gates and step questions on the Agents page.
- `packages/frontend/core/src/desktop/pages/workspace/agents/plan-graph.tsx`: the drawn graph and the picked step's detail.
- `packages/frontend/core/src/blocksuite/view-extensions/agents/block-actions.ts`: plans in a line's "Assign to agent" menu, the cost dialog, `startPlanOnBlock`.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flags `enable_plans` and `enable_plan_cost_estimate`.
- `docs/reference/plans.md`: the written description of plans.

## Tests

- `packages/backend/server/src/plugins/plans/__tests__/spec.spec.ts`: reading plans and what is refused, order, documents, lanes, asks, question routes, verdicts, what steps are told.
- `packages/backend/server/src/plugins/plans/__tests__/service.spec.ts`: whole runs: steps as jobs, gates, send-backs, retries, stop, moved and late jobs, lanes and branches, checks, splits, device choice, hand-offs.
- `packages/backend/server/src/plugins/plans/__tests__/allocate.spec.ts`: the Work split and the plan with pieces; the forms of a role's device.
- `packages/backend/server/src/plugins/plans/__tests__/estimate.spec.ts`: medians, one pass, unknown roles, where the service reads costs.
- `packages/backend/server/src/plugins/plans/__tests__/catch-up.spec.ts`: a run as a catch-up.
- `packages/frontend/core/src/modules/agents/services/plans.spec.ts`: gates and their documents, progress, the estimate in words, the device a plan starts on, the service's calls.
- `packages/frontend/core/src/modules/agents/services/plan-graph.spec.ts`: columns, stacking, arrows, broken plans.
- `packages/frontend/core/src/desktop/pages/workspace/agents/plans-section.spec.tsx`: gate cards, step questions, the run list, the graph, the flag.

## Related specs

- `agents/agent-run-lifecycle`: the agent jobs the conductor queues, cancels and hears finish.
- `agents/agent-definitions`: the profiles a role runs as and the access levels.
- `agents/run-questions-and-approvals`: asking a question from a run, answering it, and Needs you.
- `agents/run-move-and-checkpoint`: a job that goes on as another job on another device.
- `agents/agent-spend-and-routing`: a job's cost and cost cap.
- `agents/skill-library`: the skills a role names, and the role recorded with a step's skill call.
- `runners/cloud-agent-runner`: following a step's `work`: the branch, the merges, refusing edits outside the lanes, reporting changes.
- `runners/device-registry`: devices, which ones agents may run on, admin-only devices and when a runner was last heard from.
- `apps/agent-push-notifications`: how the gate and end-of-run pushes are delivered.
- `mcp/mcp-agent-control`: the catch-up format a plan run is written in.
- `platform/feature-flags`: how the two flags are switched.
- `workflow: runner/multi-agent-plans`: `wf plan` (start, status, answer, stop), sending a repo's lanes, and wf's runner following a step's `work`.
- `workflow: runner/agent-run-interaction`: the `ask_user` tool a step on a wf device asks with.

## Requirements with no test

- Reading plans needs the workspace; starting and stopping need its settings right.
- A request names a plan as text, a template or a note: a plan read from a note, and its two errors.
- A gate is a step that waits for the person: the cut of an option's label at 80 characters.
- Starting a run copies the plan and checks every device first: the goal over 20,000 characters.
- Only the starter answers a gate, with one of its options: the answers for a run that has ended, a gate that is not waiting and a step that is not a gate; the cut of the words.
- A run ends done, failed or stopped: stopping a run that has ended or that is unknown, and the wording of the push.
- Work outside a role's lanes is never handed on: a step whose job carried no `work`, and the count past 20 paths.
- A step's question goes where its role's asks says: a role with no step, and a permission request.
- A question to another role is answered by a run of that role: a run that ends with no message, one that cannot be started, and the answering job's title.
- A run and its steps are listed with their state: the `docId` filter, the limit and the cut at 20,000 characters.
- A run stops at a gate and tells the person: the limit of 400 lines.
- The app starts a plan from a line: the menu and the cost dialog. Where it starts and the estimate's wording are tested.
- The likely cost of a run can be asked before it starts: the limits of 20 step runs and 10 runs, and which past runs and jobs are counted.
- The Agents page shows plan runs and what they need from the person: the 30 runs read and the failed "Stop".

## Open questions

- `docs/reference/plans.md` says the starter's phone gets a push when a run ends. The code sends none when the run is stopped, by hand, at a gate or by a cancelled step.
- The doc lists as a known gap that a hand-off run is not stopped with its plan run. The code agrees: ending a run cancels only its steps' jobs.
- A cancelled job tells the conductor only when it is a plan step. A hand-off run that is cancelled does not answer its question, so the asking step may wait until its own run ends.
- Stopping takes the settings right, not the run's starter: anyone with it can stop another person's run. Is that meant, when only the starter may answer a gate?
- `docs/reference/plans.md` says a read-only step that changed a file is sent back. The code checks a run's changes only when its job carried `work`: a step of a `read` role that follows no code-changing step and is not `writes: none` carries none, so its changes are not looked at.
- The doc says every document a later step reads or a gate shows ends with OPEN QUESTION. The code does not ask a check step for one: it is told to carry open questions into "Surviving objections".
- `user` is not refused as a role name. A role called `user` could never be asked, since `user` in `asks` always means the person.
- The plans endpoints do not check that the registry is on, as the registry's own endpoints and the skill library's do. Should they answer 404 on a server with the registry off?
- The lane check reads the changes the runner reports. The doc says that list names at most a few hundred paths, so a change past that is not checked here.
- The device choice counts every queued and running job on a device, not only those of plans, and does not know which devices have the repo.
- Mismatch with `workflow: runner/agent-run-interaction`: a step is told to ask another role by passing `to` to `mcp__run__ask_user`, but the tool on a wf device has no `to`. The question goes to the person, or is refused when the role may not ask the user, so on a wf device no role can ask another.
- Mismatch with `workflow: runner/multi-agent-plans`: `wf plan answer` with no run named reads `/runs/waiting` without `mine` and takes the first. When that run was started by someone else the answer is refused with 403, though the caller has a gate of their own waiting.
- The conductor asks for the "OPEN QUESTION" and "Surviving objections" sections in the instructions only. A step is held to one only when the plan lists it under `sections`.
- When a step's document is taken twice at once, only the first move from `running` wins; nothing tests two finished events for one job arriving together.
