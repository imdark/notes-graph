# run-review: sources

## Code

- `packages/backend/server/src/plugins/registry/share.ts`: the share service and its controller: making, refreshing, reading and deleting a link, and the public `shared-runs/:token` route.
- `packages/backend/server/src/models/registry-job-share.ts`: the stored copy and its token.
- `packages/backend/server/src/plugins/registry/log-patterns.ts`: `redact`, the redaction the copy goes through.
- `packages/backend/server/src/base/utils/secret-patterns.ts`: the secrets `redact` replaces and what with.
- `packages/backend/server/src/plugins/registry/controller.ts`: the `changes`, `rating` and `artifacts` routes and their permission checks.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `changes`, `rate`, `listArtifacts`, `toArtifactDto`, and `toJobDto`, which puts `rating`, `changes` and, on a single-job read, `artifacts` in a job's answer.
- `packages/backend/server/src/models/registry-job.ts`: `report` keeps `changes` only on an ending report; `setRating`; `listArtifacts`.
- `tools/agent-runner/src/changes.ts`: `ChangeRecorder`, `gitChanges`, `collectChanges` and their caps.
- `tools/agent-runner/src/run-job.ts`: where the cloud runner records tool calls and reports the changes with the run's end.
- `packages/frontend/core/src/modules/agents/services/run-changes.ts`: the record's shape in the app, `changesAreEmpty`, `parsePatch`.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-changes.tsx`: the Changes tab.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-log.tsx`: the run window: which tabs an ended run has, where Share and the rating are shown, and the Details tab's artifact list, which reads `artifacts` off the job read. The same list decides whether there is a Cuts tab.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-cuts.tsx`: the Cuts tab: the cards, their thumbnails, the player and its messages.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/edl.ts`: which artifacts are the cut list and its video, `parseEdl`, where each cut is in the video, `matchesLength`.
- `packages/frontend/core/src/modules/agents/stores/agent-runs.ts`: `reviewPending`: when it is set (`finish`), cleared (`start`, `settleReview`), and the chat rows (`startAsk`, `latestAsk`, `resumeAsk`).
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-review-card.tsx`: the review card and bar: Approve, Review changes, Ask, Undo.
- `packages/frontend/core/src/components/hooks/notesgraph/use-agent-review-notification.tsx`: the notice and the system notification for a run that waits for review.
- `packages/frontend/core/src/modules/agents/services/run-session.ts`: `keep`, `canUndo`, `undo`: the snapshot Undo goes back to.
- `packages/frontend/core/src/modules/agents/services/run-chat.ts`: `runChatMessages`, `continuationBrief`, `resumeBrief`, `canResume`, `standInAgent`, `askTranscript` and their limits.
- `packages/frontend/core/src/modules/agents/services/run-continue.ts`: `agentOf`, `recordOf`, `continue`.
- `packages/frontend/core/src/modules/agents/services/question-fork.ts`: `forkTranscript`, which strips stamps and cuts the transcript (12,000 characters by default).
- `packages/frontend/core/src/modules/agents/services/executor.ts`: `chatAboutRun`, `chatOnDevice`, the 20-step limit of a chat turn on a device.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-chat.tsx`: the Ask tab: the chat's row, its log, "Continue the run".
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-rating.tsx`: the rating row.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-share.tsx`: Share, copy, refresh, turn off.
- `packages/frontend/core/src/desktop/pages/share-run/index.tsx`: the public `/share/run/:token` page.
- `packages/frontend/core/src/desktop/router.tsx`: registers `/share/run/:token`.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: the app's calls to the share and rating routes, and `blobText`, which reads the cut list.
- `packages/frontend/core/src/modules/agents/services/run-review.ts`: "Review recent runs": the note, the to-do, the agent template and its instructions.
- `packages/frontend/core/src/desktop/pages/workspace/agents/index.tsx`: the "Review recent runs" button and the review cards on the Agents page.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: `enable_run_rating`, `enable_run_review`, `enable_cuts_tab`.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/job-rating.spec.ts`: rating, taking it back, the refusals, a stray stored value.
- `packages/backend/server/src/plugins/registry/__tests__/artifacts.spec.ts`: an artifact's key, mime, size and URL, the listing, and the list on a single-job read.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/edl.spec.ts`: picking the files, reading a cut list, the cuts' places in the video.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-cuts.spec.tsx`: the cards, playing and stopping, pausing midway, each message, Try again.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: `changes` on a single-job read and not on a listing.
- `packages/backend/server/src/plugins/registry/__tests__/log-patterns.spec.ts`: `redact`.
- `packages/backend/server/src/base/utils/__tests__/secret-patterns.spec.ts`: each kind of secret through `redact`.
- `tools/agent-runner/src/__tests__/changes.spec.ts`: notes and files recorded from tool results, the cuts and caps, the git part in a real checkout.
- `packages/frontend/core/src/modules/agents/services/run-changes.spec.ts`: `parsePatch`, `changesAreEmpty`.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-changes.spec.ts`: the Changes tab registers its renderer.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-decisions.spec.tsx`: the Changes tab's summary and decision count.
- `packages/frontend/core/src/modules/agents/stores/agent-runs.spec.ts`: which runs wait for review, a run settled again, a new run taking over.
- `packages/frontend/core/src/modules/agents/services/run-chat.spec.ts`: the chat's opening, the clipped answer, both continuation briefs, `canResume`, `standInAgent`, the chat's log.
- `packages/frontend/core/src/modules/agents/services/run-continue.spec.ts`: a message to a run that has ended goes on in a new run or in its own session.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-rating.spec.tsx`: Good, Not right with a note, Escape and Cancel, a saved rating, a refused save.
- `packages/frontend/core/src/modules/agents/services/run-review.spec.ts`: the to-do's title, the template, finding the agent, the note made or reused.

## Related specs

- `agents/agent-run-lifecycle`: queuing, reports, re-running, and how the server treats a job that `continues` another.
- `agents/run-questions-and-approvals`: the questions, permissions, steering messages and decision log of a run; the decision list on the Changes tab.
- `agents/run-move-and-checkpoint`: a run that moved; its earlier transcript in the log.
- `runners/runner-protocol`: the report that carries `changes`, which report's `changes` the server keeps and how it cuts them to 200,000 bytes; the artifact upload and what it refuses.
- `runners/cloud-agent-runner`: the rest of what the cloud runner does with a job. It also sums up the change record in one requirement; the detail is here.
- `agents/task-claims`: the tasks a continued run takes up again.
- `platform/release-and-deploy`: the Deploy tab of an ended run.
- `inherited/blob-storage-and-quota`: `/api/workspaces/:workspaceId/blobs/:key`, where an artifact's file is served.
- `inherited/accounts-workspaces-sharing`: the workspace's sharing setting.
- `apps/agent-push-notifications`: pushes to the phone when a run ends.
- `mcp/mcp-agent-control`: `list_agent_runs`, which the review agent uses.
- `workflow: runner/agent-run-records`: what `wf agent serve` records of a run on a device, its changes included.
- `workflow: memory/learn-from-runs`: `wf learn`, which reads a `down` rating as a complaint.

## Requirements with no test

- A run's changes can be read by workspace readers: the `changes` route and its 404. The single-job read and the listing are tested.
- A tool call that did not succeed records nothing: a result that says `success: false`. A call that ended in an error is tested.
- The cloud runner's change record is bounded: the 200,000 character limit on the whole record and the order things are dropped in. The text cut and the list caps are tested.
- The recorded git diff is bounded.
- An ended run's window shows what it changed: only the patch parser and the decision count are tested.
- The Changes tab says why there is nothing to show: only `changesAreEmpty` is tested.
- A run waiting for review can be approved, read, asked about or undone.
- The app announces a run that starts waiting for review.
- The chat about a run is answered where the run ran: only the rebuilt agent is tested.
- A chat about a run is kept as a row of its own: only the log text is tested.
- The chat can hand its text to a new run that continues the work: the button. The briefs are tested.
- Continuing is refused when the agent or the target is gone: the two messages.
- Only the starter rates, and only an ended run: the order of the checks, and a `moved` run.
- A rating's note is short and kept only with a rating: the 2,000 character cut and the blank note.
- The files a run sent back are listed with the run: the route's permission.
- A video run's cut list is shown as cards: when the run window has the tab, its flag, and the thumbnails.
- A run's starter can make a public link to it.
- A link shows a copy taken when it was shared.
- The copy is redacted before it is stored: that sharing calls the redaction. The redaction itself is tested.
- Sharing again refreshes the copy and keeps the link.
- A run's link can be read and turned off.
- Links follow the workspace's sharing setting.
- Anyone with the link can read the copy.
- The app shows a shared run on its own page.
- The run window manages the link of a device run.
- Review recent runs starts an agent on a to-do: the button and its flag. The service is tested.

## Open questions

- The share routes are served under `/api/registry` only; the rest of the registry API is also served under the older `/api/inventory`.
- The chat about a run is told by its opening message that it cannot act, while a chat answered on a device is told to create a task or a note when asked. The Ask tab's hint says the second.
- The public page has labels for `queued`, `running`, `done`, `error` and `cancelled`; a copy of a `moved` or `held` run shows the raw status word.
- Deleting a link is allowed while the workspace's sharing is off; making one is not.
- A link has no expiry: its copy stays until someone who may share the run turns it off, or the job's row is deleted.
- The app has no caller of the `changes` route: it reads the record from the single-job read.
- A `moved` job counts as ended for a rating, so the first half of a moved run can be rated apart from its continuation. Is that meant?
