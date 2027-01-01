# machine-health-monitoring: sources

## Code

- `packages/backend/server/src/plugins/registry/monitoring-agent.ts`: reading checks, judging a reading, new states, the modes, folding repeats, the push, triage, feedback, settings, reset, the poll every minute.
- `packages/backend/server/src/plugins/registry/baseline.ts`: the moving mean and variance, the weight of a reading, the warm-up count.
- `packages/backend/server/src/plugins/registry/log-patterns.ts`: redaction, masking, mining lines into patterns, the catalog's limits, new lines and spikes, a pattern's label.
- `packages/backend/server/src/base/utils/secret-patterns.ts`: the secrets both redactions replace, and the `sed` command made from them.
- `packages/backend/server/src/plugins/registry/health.ts`: the part of the health script that reads the journal, splitting log lines from readings, where the next scan starts, which machines a check of all machines takes.
- `packages/backend/server/src/plugins/registry/controller.ts`: the `/monitoring-agent` routes and `POST /devices/:key/logs`, and who may call them.
- `packages/backend/server/src/plugins/registry/service.ts`: the `registry.device.status` and `registry.device.logs` events the agent learns from.
- `packages/backend/server/src/models/monitoring-agent.ts`: the agent's settings, baselines, decisions (500 kept), log catalogs, agents due.
- `packages/backend/server/schema.prisma`: the `MonitoringAgent`, `MonitoringBaseline`, `MonitoringDecision` and `MonitoringLogCatalog` tables.
- `packages/backend/server/src/plugins/registry/push.ts`: the phone push an escalation rides on.
- `packages/frontend/core/src/components/monitoring/agent.tsx`: the agent's panel on the Monitoring page.
- `packages/frontend/core/src/modules/agents/services/fleet.ts`: the app's client for the agent's routes.
- `docs/reference/monitoring-agent.md`: the feature described, with its API table.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/monitoring-agent.spec.ts`: stored alerts, muted machines, reading checks, baselines, anomalies, new states, slow learning of an anomaly, folding repeats, the triage instructions.
- `packages/backend/server/src/plugins/registry/__tests__/log-patterns.spec.ts`: redaction, masking, merging lines, new lines, spikes, rates, accepting a pattern, the catalog's limit, the health script's log part.
- `packages/backend/server/src/base/utils/__tests__/secret-patterns.spec.ts`: each kind of secret through the server's redaction and through the health script's `sed`, run for real, and that the two agree.
- `packages/frontend/core/src/modules/agents/services/fleet.spec.ts`: the app loading the agent and its decisions, open decisions, feedback.

## Related specs

- `runners/device-registry`: machines, status reports, health checks and the fixed limits that grade them; it stops where the log lines begin.
- `agents/agent-run-lifecycle`: the triage job and the job a health check queues.
- `apps/agent-push-notifications`: the phone push, its severities and story keys.
- `automations/block-monitors`: monitors of a note's block, whose alert push type the escalation reuses.
- `automations/agent-run-hooks`: hooks, which leave health checks alone.
- `workflow: runner/device-automations`: the runner on a machine that runs the health script and the triage job (the capability's name is a guess).

## Requirements with no test

- Reading the agent needs workspace read and changing it needs settings access.
- The agent is off until someone configures it.
- Configuring turns the agent on and checks each setting.
- Alert settings are merged and cleaned: the merge with what is stored. Reading stored alerts is tested.
- The mode decides what is done with a finding.
- An escalation is pushed to the phone unless the machine is muted: the push's name, severity and story. Which machines are pushed is tested.
- A decision can be triaged by a read-only agent run on the machine: the job, its agent id and title, who it is queued for, the second request, the 404 and the 400. The instructions are tested.
- A triage run's answer is kept on its decision.
- A person's verdict teaches the agent: a reading's baseline, the stored verdict, the 400 and both 404s. Accepting a log pattern is tested.
- Decisions are listed newest first and the newest 500 are kept.
- What was learned can be forgotten.
- The agent checks every machine itself on its interval.
- With the agent on, a health check also reads the machine's journal: which lines `journalctl` is asked for and what `sed` replaces. That the script reads logs only when asked is tested.
- A machine can send its own log lines.
- Lines that differ only in values become one pattern: the 1000 line, 500 character and 40 word limits.
- A warn or fail state a machine was never in is new: a warning state, the summary, and the loose reading of `warn`, `warning` and `degraded`.
- A reading far from a machine's normal is an anomaly: the "(4σ above)" end of the summary. The rest is tested.
- The catalogs can be read and a pattern labelled: the routes. A pattern known at 20 sightings is tested.
- The Monitoring page has a panel for the agent.

## Open questions

- `POST /monitoring-agent/reset` with no `deviceKey` saves the agent's mode, which also turns on an agent that was off. The spec states it as built; whether a reset should turn the agent on is undecided.
- An agent turned on without an interval is due at once, so its first check of every machine starts within a minute. Whether that is meant is undecided.
- `expected` on a log decision whose pattern left the catalog answers 404 and stores no verdict, so that decision can only be closed with `resolved`.
- `docs/reference/monitoring-agent.md` lists `alerts?: { push }` for `POST /monitoring-agent`; the code also takes `mutedDevices`. The schema's comment on `MonitoringAgent.alerts` says `{ push }` too.
- The doc says a known pattern logged far above normal is a spike. The code asks only for 10 rate samples and 5 lines in the scan; the pattern need not be known (20 sightings or a label).
- Whether a pattern is known changes no finding: a new line is news only in the scan that first makes its pattern, and a spike does not look at the label. The label and the 20 sightings only show in the catalog. A comment in `log-patterns.ts` says a pattern labelled known "is never news"; it can still spike.
- A pattern's id is made from its first template. `log-patterns.ts` says the id is stable while the template widens, so the id does not name the template shown.
- Log findings and reading findings share the 6 hour fold, keyed by `log:<pattern id>`; a pattern dropped from the catalog and seen again can get the same id, and is then folded if its decision is recent.
- `learning` lists counters of states seen under no name: only `seen:health` is read as `checks`, the other `seen:` rows are left out.
