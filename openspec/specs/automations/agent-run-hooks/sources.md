# agent-run-hooks: sources

## Code

- `packages/backend/server/src/plugins/automations/hooks.ts`: what a hook's code is given and what its output means, the two hook templates.
- `packages/backend/server/src/plugins/automations/service.ts`: holding a run, starting prestart and end hooks, deciding a held run, giving up on stale prestart runs, applying an end hook's output.
- `packages/backend/server/src/plugins/automations/triggers.ts`: the `hook` trigger's check and which runs it wraps.
- `packages/backend/server/src/plugins/automations/controller.ts`: making, dropping and rotating a webhook token, and the public webhook route with its rate limit.
- `packages/backend/server/src/plugins/automations/cron.ts`: the poll every minute that gives up on stale prestart runs.
- `packages/backend/server/src/models/automation.ts`: hook runs by agent job, stale prestart runs, the token looked up by its hash.
- `packages/backend/server/src/plugins/registry/job-gates.ts`: the gate a prestart hook registers as.
- `packages/backend/server/src/plugins/registry/jobs.ts`: creating a run `held`, releasing or failing it, failing a run after its end, setting task statuses, and when a job's end is announced.
- `packages/backend/server/src/plugins/registry/task-status.ts`: which statuses a task may be given.
- `packages/backend/server/src/models/registry-job.ts`: leaving `held`, failing a `done` run after the fact, and the jobs a device holds on a live lease (`countHeld`).
- `packages/backend/server/src/models/registry-device.ts`: when a device's runner last asked for work (`runnerSeenAt`).
- `packages/backend/server/src/base/throttler/index.ts`: the rate limiter the webhook route uses.
- `packages/backend/server/src/server.ts`: the 2 MB limit on a JSON request body, above the run input limit.
- `packages/frontend/core/src/components/automations/index.tsx`: the banner that shows a webhook's address once, and "New webhook URL".
- `packages/frontend/core/src/modules/agents/services/automations.ts`: how the app builds the webhook address.

## Tests

- `packages/backend/server/src/plugins/automations/__tests__/hooks.spec.ts`: what hook outputs mean, the `fail-tasks-on-error` template, hook trigger checks and matching.
- `packages/backend/server/src/plugins/automations/__tests__/hooks-service.spec.ts`: holding, deciding, retries, giving up, end hooks, against stub models.
- `packages/backend/server/src/__tests__/models/automation-stale-prestart.spec.ts`: which prestart runs are stale, on a real database.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: a gate holding a run and a gate that cannot start, from the registry's side.

## Related specs

- `automations/automations`: the automation API, triggers in general, runs, retries, the input limit and the templates list.
- `agents/agent-run-lifecycle`: the `held` state, releasing and failing a held run, the run's end.
- `notes/task-lines`: task statuses.
- `agents/task-claims`: how a run's tasks are tracked and their statuses set.
- `runners/device-registry`: health checks, which no hook wraps.

## Requirements with no test

- A webhook trigger gives the automation a token that is shown once.
- A webhook token can be replaced.
- A request with the token starts a run.
- Webhook requests are rate limited.
- The app shows a webhook's address once.
- Two hook templates come with the server: `require-instructions`. `fail-tasks-on-error` is tested.
- Each prestart hook runs with the held run as its input: the order of the hooks, and that a later hook does not see an earlier one's rewrite.
- A prestart hook that cannot be started fails the run: that later hooks are not started and earlier ones go on. The failure message is tested in the registry's tests.
- Any other output lets the run start, with what the hook rewrote: a later hook's rewrite replacing an earlier one's, the 100,000 character cut, and the transcript line.
- A prestart hook that says no stops the run with its reason: the 500 character cut, and which of two refusing hooks decides.
- A prestart hook that did not succeed stops the run too: a `cancelled` hook run.
- A prestart hook nobody finishes is given up on after 75 minutes: that the poll calls it every minute.
- An end hook acts only when its last attempt succeeded: a failed or retried end hook.
- An end hook can fail a run that ended done: that a run not `done` is left alone, the 2000 character cut, the default error and the transcript line.

## Open questions

- The answer to creating an automation with a webhook trigger says `hasWebhook: false` beside the token, because it is built before the token is stored. This looks like an oversight.
- A runner that still reports on the cancelled job of a hook run that was given up on turns the hook run from `timed_out` into `cancelled`.
- End hooks run for every job that is not an automation: command jobs, monitor runs and the run that describes an automation included. Only device health checks are left out.
- A job's end is announced on each report that finds it ended. A run cancelled while its runner still reports can have its end hooks started more than once; one cancelled before any runner took it, and not part of a plan, has none started.
- A held run whose hook automation is disabled or deleted while its hook run is still out waits until that run ends or is given up on.
- The comment at the top of `hooks.ts` and `docs/reference/automations.md` do not say that a cancelled prestart hook also stops the run.
- Whether the rate limit is on depends on the server's throttle setting; with it off the webhook route has no limit.
