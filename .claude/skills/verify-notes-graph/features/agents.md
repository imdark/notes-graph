# Agents, runs and plans

Route: `@/agents` (sidebar: Operations, Agents). Automations: `@/automations`.

Signed out (checked 2026-12-11) the page renders its sections: Agents (empty,
"Create your first agent"), Monitors ("Monitors run on a server, and this
workspace is local"), Terminal (needs a cloud workspace) and Runs with the
All / Needs you / Running / Failed / Done filters, all at 0.

Needs a cloud workspace: starting a run, run detail and its ask chat, plans
and plan runs (started from the Assign menu, shown on this page), monitors,
the terminal.

The "Assign to agent" menu works signed out (checked 2026-12-31): hover a
to-do line and click `agent-assign-button` at its end. For a long list,
`seedAgentsAndTasks` in `tests/kit/src/utils/agents.ts` makes 40 agents at
once. Picking one starts a run that only shows in the side panel.

Runs without a real device (checked 2026-12-22), on a local backend:

1. `scripts/debug-local-server.sh up`, then `launch`. Sign in from `eval` with
   a POST to `/api/auth/sign-in` (dev@notesgraph.com / dev), reload, and enable
   cloud on the Demo Workspace: `settings-modal-trigger`,
   `workspace-setting:preference`, `publish-enable-notesgraph-cloud-button`,
   `confirm-enable-notesgraph-cloud-button`.
2. Under `/api/registry/workspaces/<ws>`, play the device: POST `/devices`
   (`key`, `kind: 'folder'`, `path`, `agentTarget: true`; key `cloud` stands
   in for the server's runner), `/devices/<key>/jobs` to queue a run,
   `/devices/<key>/jobs/claim`, then `/jobs/<id>/report` with
   `status: 'running'` or `'done'`.
3. `@/agents?job=<id>` opens the run's log. The desktop app lists a job it
   didn't start within seconds; the phone app only shows rows synced to it.
4. `@/agents?job=<id>&ask=<questionId>` opens a chat with a fork of the run
   beside that question, as Ask on a phone's notification does. POST the
   question to `/jobs/<id>/questions` (`kind: 'permission'`,
   `text: 'Allow Bash?'`, `detail`: the tool input as JSON); a run with Allow
   all or `access: 'full'` only waits on a command that deletes or deploys
   (`rm -rf x`). Claim and report the chat's job as the device to answer it.
   Its `payload.forkOf`, `access` and `allowAllTools` match the run's.

Give a queued run a `docId`: the app skips jobs on no note. It looks for new
ones once a minute, so `?job=<id>` can take that long to open the first time.

The Cuts tab (checked 2027-01-01) needs the run's files. Between claim and the
final report, POST each file's bytes as `application/octet-stream` to
`/jobs/<id>/artifacts?name=preview.mp4` and `?name=edl.json`. Make the preview
with ffmpeg, one plain colour per cut, so a screenshot shows which cut plays.

`launch mobile` after `cleanup` needs the sign-in again; open the workspace by
its URL. Only a workspace made in the app opens there: one made with
`debug-local-server.sh workspace` has no root doc and stays on the skeleton.

Take a `shot` right before `type`: keys sent to a page that Chrome counts as
hidden are dropped without an error, and the shot brings it forward.

On the emulator, `AgentNotificationsTest` with `-e keep true` leaves a
permission's notification up to press. Press it from the shade with the app
closed as well: starting the activity with `am start` boots with other timing
and missed a target lost on the way in.
