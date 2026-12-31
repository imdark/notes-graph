# device-registry: sources

## Code

- `packages/backend/server/src/plugins/registry/controller.ts`: the HTTP routes, under `/api/registry` and `/api/inventory`, with the permission each one needs and the 404 for an unknown device.
- `packages/backend/server/src/plugins/registry/service.ts`: registering, listing, removing, status reports, jobs at once, the admin-only flag and what a user who is not an admin sees.
- `packages/backend/server/src/plugins/registry/types.ts`: the kinds, the states, the largest jobs-at-once number and the record's shape on the wire.
- `packages/backend/server/src/plugins/registry/health.ts`: the health script, how its output is read and graded, queueing a check, and recording the result when the job ends.
- `packages/backend/server/src/plugins/registry/config.ts`: `registry.enabled`, `registry.maxDevicesPerWorkspace` and the old `INVENTORY` environment names.
- `packages/backend/server/src/models/registry-device.ts`: the stored device: upsert by key, removal with the folders, what a status report keeps and clears.
- `packages/backend/server/schema.prisma`: the `registry_devices` table and a new device's defaults.
- `packages/backend/server/src/plugins/registry/jobs.ts`: the queueing rules a health check passes through (agent target, admin-only) and the job-finished event the health check listens to.
- `packages/backend/server/src/models/registry-job.ts`: the job listing a health check looks through for one already waiting (the 50 newest by default).
- `packages/frontend/core/src/modules/agents/services/fleet.ts`: the app's side: the list and its refresh, a reading's age, reading checks, folders down with their machine, waiting for a check.
- `packages/frontend/core/src/components/monitoring/index.tsx`: the Monitoring page that shows the machines, starts checks and sets jobs at once.
- `packages/backend/server/src/plugins/registry/shell-commands.ts`: listed with this capability, but it splits a shell line into commands for the agents' "always ask" rules; nothing here uses it.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/service.spec.ts`: registration rules, the device limit, status states, epoch seconds, jobs at once, admin-only devices.
- `packages/backend/server/src/plugins/registry/__tests__/health.spec.ts`: reading the script's output, grading, a check that failed to run.
- `packages/backend/server/src/plugins/registry/__tests__/log-patterns.spec.ts`: the script with and without the log part, and readings that stop at `---logs---`.
- `packages/frontend/core/src/modules/agents/services/fleet.spec.ts`: the app's reading of state and age, counts, checks in both shapes, down folders, the refresh, a check that is out, jobs at once, a server without the registry.

## Related specs

- `agents/agent-run-lifecycle`: queueing a job on a device (only an agent target, an admin-only device only for server admins) and what `maxJobs` does when a runner claims.
- `runners/runner-protocol`: the claim, which answers the device's `maxJobs` and records that a runner asked for work, and `GET .../devices/:key/runner`, the runner's status.
- `automations/machine-health-monitoring`: the monitoring agent that learns from each status report, the log lines a health check sends for it, and `POST .../devices/:key/logs`.
- `runners/cloud-agent-runner`: the cloud runner registers itself as the device `cloud` and answers a health check itself.
- `runners/remote-terminal`: terminal and `wf ai` sessions on a device.
- `agents/run-questions-and-approvals`: the "always ask" rules that `shell-commands.ts` serves.
- `apps/agent-push-notifications`: the push routes served by the same controller.
- `workflow: runner/device-registry`: the `wf deploy` commands that register devices and report their status.
- `workflow: runner/agent-job-runner`: the runner that answers a health check's command job, or refuses it when the machine's owner has not allowed commands.

## Requirements with no test

- The registry API answers only where it is enabled: the server's 404. The app's message is tested.
- The old inventory names still work.
- A client can check its sign-in.
- Reading devices needs read access and changing them needs settings access.
- A device key is 1 to 128 safe characters: the check on the routes for one device. Registration is tested.
- A registration fills in defaults: the 200 character cut of the name, and the defaults of `recipe`, `channel`, `host`, `user`, `repo`, `pin` and `labels`, and a new device's state.
- Registering again keeps what was reported and set: the tests use a stub store, so the stored row is not checked.
- Devices are listed by key, with two filters: the order, both filters and the 404.
- Removing a machine removes its folders.
- A device's status is reported with a state from a fixed list: what a report that leaves out `checkedAt`, `version`, `statusDetail` or `checks` does.
- A change to a device that does not exist answers 404: the tests show the service finds no device; the 404 itself is not tested.
- The app sets how many agent runs a device takes at once: a body with no `maxJobs`.
- A health check is a command job on the machine: the job's fields and both refusals.
- A machine has one health check waiting or running at a time.
- The health script prints readings as key=value lines: the script itself. Reading its output is tested.
- A finished health check sets the machine's state and checks: storing them when the job ends. The grading is tested.
- Disk, memory and load are graded against fixed limits: the memory limits, the edge values and the 1 CPU default.
- A health check that failed to run marks the machine degraded: the cancelled check, the removed machine, the 500 character cut.
- All machines can be checked in one call: the server's side. The app's marking of the queued machines is tested.
- The app keeps its device list current: the 30 second re-read while a screen shows the list.
- The app waits for the machine's report after asking for a check: the 5 second re-read and the 3 minute limit.

## Open questions

- A status report with `checkedAt: 0` is timed now, because a missing and a zero value are read the same way.
- A status report that carries only a state clears the stored `statusDetail` and `checks`. Whether a partial report should keep them is undecided.
- `agentTarget` in the list query is compared with the text `true`, so `agentTarget=1` lists the devices that are not agent targets.
- A folder is registered without a check that its `parentKey` names a machine that exists, or that the parent is a machine.
- The search for a health check already waiting reads the machine's 50 newest jobs, so on a machine with more than 50 newer jobs a second check can be queued.
- A health check of an admin-only machine asked for by a user who is not a server admin is refused by the job rules; in "check all" that machine is listed as skipped with the admin message.
- The health check for a key with no device is refused as a bad request (400), while the other device routes answer 404 for the same case.
- `registry.enabled` and `registry.maxDevicesPerWorkspace` can also be stored in the server's config table. A comment in `config.ts` says a stored value wins over the environment variable; that order was not checked here.
- No screen in the app sets the admin-only flag; it is set through the route only.
- The routes raise their 404s with texts of their own ("Registry API is not enabled on this server", "No device '<key>' in this workspace"), but the server's error mapping answers every such 404 with "Resource not found." (`packages/backend/server/src/base/nestjs/exception.ts`). Whether the texts or the plain 404 are meant is undecided.
- Mismatch with `workflow: runner/device-registry`: a 403 here can mean a missing workspace right or an admin-only device ("Only a server admin can change '<name>'."). wf reports every 403 as "NotesGraph rejected the token" and tells the person to log in again, which does not help.
