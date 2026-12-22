# Agents, runs and plans

Route: `@/agents` (sidebar: Operations, Agents). Automations: `@/automations`.

Signed out (checked 2026-12-11) the page renders its sections: Agents (empty,
"Create your first agent"), Monitors ("Monitors run on a server, and this
workspace is local"), Terminal (needs a cloud workspace) and Runs with the
All / Needs you / Running / Failed / Done filters, all at 0.

Needs a cloud workspace: starting a run, run detail and its ask chat, plans
and plan runs (started from the Assign menu, shown on this page), monitors,
the terminal.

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

`launch mobile` after `cleanup` needs the sign-in again; open the workspace by
its URL.
