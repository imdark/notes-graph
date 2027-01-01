# task-claims: sources

## Code

- `packages/backend/server/src/plugins/registry/task-claims.ts`: `JobTaskClaims`: `queued`, `claimed`, `finished`, `set`, and the starter and `Doc.Update` rule every edit goes through.
- `packages/backend/server/src/plugins/registry/task-status.ts`: reading and writing a status on the note's stored document: `readStatus`, `writeStatus`, `dropExtraChips`, `queueTasks`, `startTasks`, `releaseTasks`, `readStatuses`, `setTaskStatuses`, `isTaskStatus`.
- `packages/backend/server/src/plugins/registry/duplicate-starts.ts`: `mayShareRun`, `sameStart`, `comparableContext` and its own list of leading statuses.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `parseTaskIds` (200 ids of 200 characters), and where the claims are called: on `enqueue`, on `claim`, in `ended` and in `cancel`; `shared: true` on the answer; `taskStatuses` in the finished event.
- `packages/backend/server/src/models/registry-job.ts`: `createInLine` (the per-device lock and the search for a live job to share), `tasksClaimedElsewhere`, `addStartedTasks`.
- `packages/backend/server/src/plugins/automations/service.ts`: the end hook that calls `setTaskStatuses` with the statuses a hook returns.
- `packages/frontend/core/src/modules/agents/services/task-claim.ts`: the app's side: `readTaskStatus` and its keyword list, `targetTaskIds`, `markTasksQueued`, `markTasksStarted`, `releaseQueuedTasks`, `reopenTasks`, `extraChipDeletes`, the 5 second settle.
- `blocksuite/notesgraph/shared/src/utils/org-status.ts`: `orgStatusLabel`, which says which statuses read as to-do and as in progress in the app.
- `packages/frontend/core/src/modules/agents/services/run-session.ts`: which runs claim in the app (`claimsHere`), the claim when a run is asked for, the start at the first step, the hand-back at the end and on `dequeue`.
- `packages/frontend/core/src/blocksuite/view-extensions/agents/assign-widget.ts`: when the assign button shows on a line.
- `packages/frontend/core/src/blocksuite/view-extensions/agents/block-actions.ts`: `openAssignToAgentMenu`, what the assign button's menu lists.
- `blocksuite/notesgraph/components/src/context-menu/menu-renderer.ts`: the menu itself: its height, the side it opens on, its scrolling and its search.
- `packages/frontend/core/src/blocksuite/view-extensions/mobile/block-toolbar-items.ts`: the phone toolbar's assign item, disabled on a line that is neither an open task nor plain.
- `packages/frontend/core/src/mobile/dialogs/agent-block-runs.tsx`: the phone's dialog that hands a block to another agent: stop its runs, reopen its tasks, start the new agent.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/task-status.spec.ts`: queuing to-do tasks only, starting, handing back, reading where tasks ended, a hook's statuses, two chips left by two claims.
- `packages/backend/server/src/plugins/registry/__tests__/duplicate-starts.spec.ts`: what two contexts may differ in and still match.
- `packages/backend/server/src/__tests__/models/registry-waiting-line.spec.ts`: against a real database: ten starts at once share one run, a start shares a run already going, a start that asks for something else (or is a plan's, or names no task) gets its own run, a task can be started again once its run ended.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: task ids cleaned and dropped without a note; the claims called on queue, claim, every end and cancel; the statuses given to the push.
- `packages/backend/server/src/__tests__/copilot/mcp-subtask-runs.spec.ts`: a subtask start that joined an existing run says `shared`.
- `packages/frontend/core/src/modules/agents/services/task-claim.spec.ts`: the app's marking, starting, handing back and reopening; open and plain lines; the tasks under a parent; the second chip.
- `packages/frontend/core/src/modules/agents/services/run-session.spec.ts`: a run claims at once; a device run leaves its tasks to the server; a dequeued run hands back; in progress at the first step; hand-back at the end unless asked for again.
- `tests/notesgraph-local/e2e/blocksuite/agent-menu.spec.ts`: the menu with 2 and with 40 agents in a browser: on the screen, scrolling, search, keyboard.
- `tests/notesgraph-mobile/e2e/agent-menu.spec.ts`: the same menu as a phone's sheet.

## Related specs

- `notes/task-lines`: what a task line and its status chip are in the editor, and the status keywords.
- `agents/agent-run-lifecycle`: queuing, claiming, ending and cancelling a job; the waiting line; a task list run again until its tasks are done.
- `agents/run-move-and-checkpoint`: a moved run's tasks stay with its continuation.
- `agents/agent-spend-and-routing`: a run put back in the queue by a session limit, which keeps its tasks.
- `automations/agent-run-hooks`: the end hook that reads `taskStatuses` and may set statuses.
- `apps/agent-push-notifications`: how a run's end is worded from where its tasks ended.
- `mcp/mcp-agent-control`: the subtask tool that reports a shared start.
- `mcp/mcp-write`: `update_task`, with which an agent moves a task on itself.
- `notes/projects-and-boards`: the board, which writes statuses the same way.

## Requirements with no test

- A job names the task lines it is on: the limits of 200 ids and 200 characters.
- A job's to-do tasks are marked queued when it is asked for: that a shared start marks nothing.
- A claimed job's queued tasks go to in progress: that the tasks the claim moved are recorded on the job. The status change is tested.
- Tasks another job has taken are not handed back.
- Where a run's tasks ended is announced with its end: the `registry.job.finished` event's `taskStatuses`, that they are read before the hand-back, and the empty map. The push is tested.
- A cancel hands tasks back without saying where they ended: the event. The hand-back is tested.
- The server edits tasks as the job's starter, and never fails the job over it.
- An end hook can set the statuses of the job's own tasks: that only the job's own tasks are written. The status check is tested.
- A second start of the same request shares the first run: a difference in cost cap, tools or skills, and that the oldest matching job is the one shared.
- The comparison knows a leading status by its own list: the keywords one by one.
- Only a person's run on named tasks can be shared: a follow-up, a fork, a run that answers a question and a run with an output check.
- Assigning is offered only on a line no agent has taken: the button itself. Which lines are open or plain is tested.
- Handing a line to another agent takes its tasks back first: the stop, the wait, the restart and the disabled state. The reopening is tested.

## Open questions

- The server reads any typed first word of 2 to 25 capitals as a status, while the app reads only its keyword list. A line that starts "API docs" is a task with status `API` to the server and plain text to the app. The server never queues or hands back such a line, but it reports the word in `taskStatuses`, and an end hook can rewrite it as a chip.
- Three lists of status keywords exist: the app's task claim (15 words), the shared editor helper and the context comparison (both add STARTED, IN-PROGRESS and FAILED). Whether they should be one list is undecided.
- A job ending leaves alone tasks named by another job that is `queued` or `running`, but not one that is `held` for its prestart hooks, so a held job's `QUEUED` tasks can be set back to `[ ]` by an older job ending.
- A cancel sends no `taskStatuses`. But when the runner of a cancelled job reports afterwards, that report is answered with the cancelled job and the server emits `registry.job.finished` again, this time with `taskStatuses`, once per such report. Whether end hooks should run on a cancelled job this way is undecided.
- A job put back in the queue by a session limit keeps its tasks at `[-]`; they are handed back only when it ends.
- A run on a whole note has every task in the note counted as its tasks for the "run again until done" loop, but claims none of them.
- The phone has the dialog that hands a block to another agent; the desktop's dialog for the same block lists the runs and has no such action.
