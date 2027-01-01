# machine-health-monitoring Specification

## Purpose
The monitoring agent watches the machines a workspace has registered. It learns what each machine's readings and log lines normally look like, with no thresholds to write, and records a decision when a reading is far from normal, a check is in a state never seen, a log line is new or a known line is logged far more than usual. It earns trust in three modes: it only learns, then records what it would have done, then escalates with a phone push and, if asked, a read-only agent run on the machine. Health checks themselves, and the fixed limits that grade them, are in `runners/device-registry`.

## Requirements

### Requirement: Reading the agent needs workspace read and changing it needs settings access

The routes under `/api/registry/workspaces/:workspaceId/monitoring-agent` and `POST /api/registry/workspaces/:workspaceId/devices/:key/logs` SHALL answer only where the registry API is enabled. The `GET` routes SHALL need `Workspace.Read`. Configuring, resetting, triaging, giving feedback, labelling a log pattern and sending log lines SHALL need `Workspace.Settings.Update`.

#### Scenario: a member without settings access

- **WHEN** a collaborator posts to `/monitoring-agent`
- **THEN** the request is refused and the agent is unchanged

#### Scenario: a server without the registry API

- **WHEN** the agent is read on a server where the registry API is off
- **THEN** the answer is 404 "Registry API is not enabled on this server"

### Requirement: The agent is off until someone configures it

`GET /monitoring-agent` SHALL answer `{agent}` with `enabled`, `mode`, `sensitivity`, `intervalMinutes`, `autoTriage`, `alerts`, `lastRunAt`, `nextRunAt` and `learning`. Before the first configuration `enabled` SHALL be false and the rest the defaults: mode `training`, sensitivity 3, interval 60 minutes, no triage, no push. While it is off, status reports and log lines SHALL teach it nothing. `learning` lists each machine's count of status reports and each reading's `mean`, `std` and `samples`.

#### Scenario: a workspace that never turned it on

- **WHEN** the agent is read in a workspace with no configuration
- **THEN** `enabled` is false, `mode` is `training`, `sensitivity` is 3 and `nextRunAt` is null

### Requirement: Configuring turns the agent on and checks each setting

`POST /monitoring-agent` SHALL turn the agent on at its first call, change only the settings given and answer `{agent}`. It SHALL refuse with 400 a `mode` other than `training`, `shadow` or `detect`, a `sensitivity` outside 1.5 to 10 ("sensitivity must be between 1.5 and 10"), and an `intervalMinutes` that is not 0 or a whole number of at least 15 ("intervalMinutes must be 0 (never) or at least 15"). From then on the agent SHALL act as the person who last changed it.

#### Scenario: a sensitivity that is too low

- **WHEN** the agent is configured with `sensitivity: 1`
- **THEN** the answer is 400 "sensitivity must be between 1.5 and 10"

#### Scenario: an interval of five minutes

- **WHEN** the agent is configured with `intervalMinutes: 5`
- **THEN** the answer is 400 "intervalMinutes must be 0 (never) or at least 15"

#### Scenario: an unknown mode

- **WHEN** the agent is configured with `mode: "alert"`
- **THEN** the answer is 400 "mode must be one of training, shadow, detect"

#### Scenario: turned on with a mode only

- **WHEN** an agent that was off is configured with `{mode: "training"}`
- **THEN** it is on with an interval of 60 minutes, and its first check of the machines starts at the next minute's poll

### Requirement: Alert settings are merged and cleaned

`alerts` SHALL hold `push` (phone pushes on or off) and `mutedDevices` (device keys whose escalations stay off the phone). A configuration that gives one of them SHALL keep the other as stored. `mutedDevices` SHALL be stored as distinct non-empty text keys, at most 200.

#### Scenario: stored alerts are read safely

- **WHEN** the stored alerts are nothing; `{push: true}`; `{push: true, mutedDevices: ["laptop", "laptop", 3, ""]}`
- **THEN** they read as `{push: false, mutedDevices: []}`; `{push: true, mutedDevices: []}`; `{push: true, mutedDevices: ["laptop"]}`

### Requirement: Every numeric reading a machine reports gets a baseline

Each time a machine's status is recorded, by a health check or a status report, the agent SHALL take every check with a name (`name`, else `check`, else `id`) and a numeric `value` as a reading whose metric is the name in lower case with each run of other characters as one `-`, and update the machine's baseline for it: a moving mean and variance in which a new reading counts for 0.2. The first reading SHALL start the baseline at its value with no spread. Baselines SHALL be learned in every mode.

#### Scenario: health checks and loose checks

- **WHEN** a status holds disk 41, memory 60, load 0.5 and `{check: "Backup age", ok: false, value: 30}`
- **THEN** the readings are `disk=41`, `memory=60`, `load=0.5` and `backup-age=30`, and `Backup age` is read as failing

#### Scenario: a steady reading

- **WHEN** a reading alternates between 40 and 41 for 20 reports
- **THEN** its baseline's mean is about 40.5, its spread under 1, and it has 20 samples

### Requirement: A reading far from a machine's normal is an anomaly

Once a baseline has 10 readings, a reading at least `sensitivity` standard deviations from its mean SHALL be a finding of kind `anomaly`, `critical` at twice the sensitivity and `warn` below. `disk`, `memory` and `load` SHALL alarm only when they rise; other metrics in both directions. The standard deviation SHALL count as at least 2 for `disk`, 5 for `memory`, 0.25 for `load`, and for others the larger of 5% of the mean and 0.1. The summary SHALL say the reading and the usual value.

#### Scenario: a disk that jumps

- **WHEN** a disk baseline is flat at 40 after 30 readings, sensitivity is 3, and the disk reads 44, then 48, then 70
- **THEN** 44 is no finding, 48 is a `warn` anomaly whose summary is "Disk is 48%; normal here is about 40% (4σ above)", and 70 is `critical`

#### Scenario: still warming up

- **WHEN** a disk baseline has 9 readings of 40 and the disk reads 99
- **THEN** there is no finding

#### Scenario: a drop, and an unknown metric

- **WHEN** baselines are flat at 60 and `memory` reads 5, and `queue-depth` reads 5
- **THEN** the memory reading is no finding and the queue depth is an anomaly

### Requirement: An anomalous reading is learned slowly

A reading that is an anomaly SHALL count for 0.05 in its baseline, a quarter of the usual weight, so one bad hour does not become normal while a lasting shift still does in time.

#### Scenario: one spike

- **WHEN** a disk baseline is flat at 40 after 30 readings and the disk reads 60
- **THEN** the reading is a finding and the baseline's mean stays under 43

### Requirement: A warn or fail state a machine was never in is new

For each check that is not ok the agent SHALL count how often that machine has been in that state. Once the machine has had 10 status reports, a state with no count SHALL be a finding of kind `new` with metric `seen:<check name>:<status>`, `critical` for a failing check and `warn` for a warning one. A state seen before SHALL be no finding. A check's status SHALL be read loosely: `fail`, `failed` and `error` fail, `warn`, `warning` and `degraded` warn, and `ok: false` fails.

#### Scenario: a disk that fails for the first time

- **WHEN** a machine has had 10 reports with the disk ok and then reports the disk failing
- **THEN** a `critical` finding `seen:Disk:fail` is made with the summary "Disk is failing, which this machine has not done before", and the same report next time makes none

#### Scenario: a machine's first reports

- **WHEN** a machine's first report has a failing disk
- **THEN** there is no finding

### Requirement: The mode decides what is done with a finding

In `training` the agent SHALL record nothing. In `shadow` it SHALL record each finding as a decision with action `shadow` and tell nobody. In `detect` it SHALL record it with action `escalated` and escalate it. A decision SHALL hold the machine, `metric`, `kind`, `severity`, `value`, `baseline`, `score` and `summary`.

#### Scenario: shadow mode

- **WHEN** the agent is in `shadow` and a finding is made
- **THEN** a decision with action `shadow` is recorded, and no push or triage run is started

### Requirement: A repeat of a finding within six hours is folded

The agent SHALL NOT record a finding when the newest decision for the same machine and metric is less than 6 hours old, unless the finding is more severe than that decision, or the decision was marked `resolved` or `expected`.

#### Scenario: repeats and what breaks the fold

- **WHEN** a `warn` decision was recorded one minute ago and the same finding comes again as `warn`; as `critical`; as `warn` after the decision was marked resolved; as `warn` more than 6 hours later
- **THEN** the first is folded and the other three are recorded

### Requirement: An escalation is pushed to the phone unless the machine is muted

In `detect`, when `alerts.push` is on and the machine is not in `mutedDevices`, the agent SHALL send a phone push to the person who last changed its settings, named "<machine name>: <severity>" with the decision's summary as the reason, at severity `critical` for a critical decision and `high` otherwise, and one story per machine and metric. A muted machine's escalation SHALL still be recorded and triaged.

#### Scenario: a muted machine

- **WHEN** pushes are on, `laptop` is muted, and findings escalate on `laptop` and on `server`
- **THEN** only the one on `server` is pushed

#### Scenario: pushes are off

- **WHEN** pushes are off and a finding escalates on `server`
- **THEN** nothing is pushed

### Requirement: A decision can be triaged by a read-only agent run on the machine

`POST /monitoring-agent/decisions/:decisionId/triage`, for any decision, and every escalation while `autoTriage` is on, SHALL queue a `claude-code` job on the decision's machine with agent id `triage:<decision id>`, named "Monitoring triage". Its instructions SHALL give the alert, allow read-only commands only and forbid changing anything. The route SHALL answer `{decision}`. While a triage run is out with no result, a second request SHALL queue nothing.

#### Scenario: who the run is queued for

- **WHEN** a person asks for a triage; and an escalation starts one by itself
- **THEN** the first job is queued as that person, the second as the person who last changed the agent, and each is titled "Triage: <machine name>: <summary>", cut to 200 characters

#### Scenario: a decision made in shadow mode

- **WHEN** a decision with action `shadow` is triaged
- **THEN** a triage job is queued for it

#### Scenario: the machine is gone

- **WHEN** a decision whose machine `box-1` was removed is triaged
- **THEN** the answer is 400 "No device 'box-1' in this workspace"

#### Scenario: the triage instructions

- **WHEN** a critical anomaly "Disk is 96%" on machine `Box 1` is triaged
- **THEN** the instructions say "read-only commands only", "Do not change, delete, restart or install", and ask for "Likely cause:", "Evidence:", "Suggested fix:" and "Urgency: now / today / can wait" in under 120 words

#### Scenario: an unknown decision

- **WHEN** a decision id that is not in the workspace is triaged
- **THEN** the answer is 404 "No such decision"

### Requirement: A triage run's answer is kept on its decision

When a triage job ends `done`, the decision's `triage` SHALL be its answer, or "(the triage run said nothing)"; otherwise "Triage run <status>: <error>", with "no detail" for a job that gave no error. The text SHALL be cut to 4000 characters. When an automatic triage cannot be queued, `triage` SHALL say "Couldn't start a triage run: <reason>" and the escalation SHALL stand.

#### Scenario: the machine takes no jobs

- **WHEN** an escalation's automatic triage is refused because the device is not an agent target
- **THEN** the decision is kept and its `triage` starts "Couldn't start a triage run:"

### Requirement: A person's verdict teaches the agent

`POST /monitoring-agent/decisions/:decisionId/feedback` SHALL take `verdict` `expected` or `resolved` (else 400 "verdict must be 'expected' or 'resolved'"), store it and answer `{decision}`. `expected` on a reading's anomaly SHALL move its baseline half way to that value and widen its spread to at least half the remaining distance. `expected` on a log decision SHALL label its pattern known, and for a spike move its rate the same way. Either verdict lets the finding be recorded again at once.

#### Scenario: expected on a log pattern

- **WHEN** a pattern seen 10 times is accepted at 40 lines an hour
- **THEN** it is labelled known and its usual rate rises

#### Scenario: an unknown verdict

- **WHEN** feedback is posted with `verdict: "ignore"`
- **THEN** the answer is 400

#### Scenario: an unknown decision

- **WHEN** `resolved` is posted for a decision id that is not in the workspace
- **THEN** the answer is 404 "No such decision"

#### Scenario: expected on a pattern the catalog dropped

- **WHEN** `expected` is posted for a log decision whose pattern is no longer in the machine's catalog
- **THEN** the answer is 404 "That log pattern is no longer in the catalog" and the verdict is not stored

### Requirement: Decisions are listed newest first and the newest 500 are kept

`GET /monitoring-agent/decisions` SHALL answer `{decisions}`, newest first, 100 by default and at most 500 with `?limit=`, each with `id`, `deviceKey`, `metric`, `kind`, `severity`, `value`, `baseline`, `score`, `summary`, `action`, `verdict`, `triageJobId`, `triage` and `createdAt` in epoch seconds. The server SHALL keep the 500 newest decisions of a workspace.

#### Scenario: a large limit

- **WHEN** decisions are read with `?limit=9000`
- **THEN** at most 500 are returned

### Requirement: What was learned can be forgotten

`POST /monitoring-agent/reset` SHALL delete the baselines and log catalogs of the machine named by `deviceKey`, or of every machine without one, and answer `{cleared, agent}` with how many were deleted. A reset of every machine SHALL also put the agent back in `training`, make it act as the person who reset it, and turn on an agent that was off.

#### Scenario: everything is reset

- **WHEN** an agent in `detect` is reset with no `deviceKey`
- **THEN** its mode is `training` and its `learning` is empty

#### Scenario: one machine is reset

- **WHEN** an agent in `detect` is reset with `deviceKey: "laptop"`
- **THEN** only `laptop`'s baselines and catalog are deleted and the mode stays `detect`

#### Scenario: a reset where the agent was never turned on

- **WHEN** the reset is posted with no `deviceKey` in a workspace whose agent is off
- **THEN** the answer's agent has `enabled: true` and mode `training`

### Requirement: The agent checks every machine itself on its interval

Every minute the server SHALL take up to 50 agents whose `nextRunAt` has passed and whose interval is not 0, set each one's `lastRunAt` to now and its next run to now plus its interval, and start a health check of all its workspace's machines that take agent jobs, as the person who last changed the agent. An interval of 0 SHALL mean the agent never checks by itself. Changing the interval SHALL set the next run to now plus the new interval.

#### Scenario: an interval of zero

- **WHEN** the agent's interval is 0
- **THEN** `nextRunAt` reads null and no check is started by the agent

### Requirement: With the agent on, a health check also reads the machine's journal

When the workspace has an agent, the health check's script SHALL, on a machine with `journalctl`, print `---logs--- <epoch seconds now>` and then the journal's lines of priority warning and worse since the machine's last log scan (one hour back the first time), the last 1000 at most. `sed` SHALL first replace the same secrets the server does (below), email addresses apart, and in a private key that spans lines each line of its body. Without an agent the script SHALL read no logs.

#### Scenario: the script with and without an agent

- **WHEN** the script is built with no log start; and with the start 1700000000
- **THEN** the first has no `journalctl`; the second has `--since "@1700000000"` and the marker, and still ends with `exit 0`

#### Scenario: lines come back apart from readings

- **WHEN** a result holds `cpus=4`, `disk=41`, `---logs--- 1700003600`, then two log lines with an empty line between
- **THEN** the log lines are those two and they go up to 1700003600

### Requirement: A machine can send its own log lines

`POST /devices/:key/logs` with `{lines, until?}` SHALL fold the lines into that machine's catalog and answer `{decisions}`, the number of decisions recorded. `lines` that is not a list SHALL answer 400 "lines must be an array of strings" and an unknown device 404 "No device '<key>' in this workspace". `until`, in epoch seconds, SHALL be used when it is positive and at most 60 seconds ahead of now; else now is used. With the agent off the answer SHALL be `{decisions: 0}` and nothing is kept.

#### Scenario: lines that are not a list

- **WHEN** the body's `lines` is a single string
- **THEN** the answer is 400 "lines must be an array of strings"

### Requirement: Every log line is redacted before anything else reads or keeps it

The server SHALL replace in each line, first of all: PEM private keys with `<private-key>`; JWTs with `<jwt>`; bearer and basic credentials, GitHub, Slack, Google and `sk-` keys with `<token>`; AWS access key ids with `<aws-key>`; a URL's user and password, and values assigned to a password, secret, token, API, access or private key, authorization, session or cookie, with `<redacted>`; and email addresses with `<email>`. Raw lines SHALL NOT be stored: only patterns and one redacted example each.

#### Scenario: a longer name that ends in password

- **WHEN** a line holds `DB_PASSWORD=hunter2xx`
- **THEN** the result holds `DB_PASSWORD=<redacted>`

#### Scenario: a line full of secrets

- **WHEN** a line holds an email address, `password=hunter2`, a bearer token, an AWS key id, a JWT and a URL with `me:pw@`
- **THEN** none of them is in the result, which holds `password=<redacted>` and `<email>`

### Requirement: Lines that differ only in values become one pattern

The server SHALL read at most 1000 lines a scan, the first 500 characters and 40 words of each, with times, UUIDs, IP addresses, hex ids and numbers replaced by `<*>`. A line SHALL join the existing pattern it is most like among those with the same number of words, the same first word and at least half their words equal in place; the words that differ SHALL become `<*>` in the pattern. A line like none SHALL start a new pattern.

#### Scenario: values are masked

- **WHEN** the line is "took 12.5ms id 3f9a2c1e9b"
- **THEN** it is mined as "took <*>ms id <*>"

#### Scenario: lines that differ in a word

- **WHEN** the lines are "sshd[1]: Invalid user alice from 192.0.2.4 port 22", "sshd[2]: Invalid user bob from 192.0.2.5 port 22" and "kernel: usb 1-1: new high-speed USB device"
- **THEN** there are two patterns, one of them "sshd[<*>]: Invalid user <*> from <*> port <*>" with a count of 2

### Requirement: A machine's catalog holds at most 300 patterns

The server SHALL keep one catalog a machine, with for each pattern its `id`, `template`, one `example`, `count`, `firstSeen`, `lastSeen`, `label` and its usual rate in lines an hour. Past 300 patterns the least recently seen SHALL be dropped. Each scan SHALL be counted and its end kept, so the next scan starts there. A stored pattern without an id or a template SHALL be left out when the catalog is read.

#### Scenario: more patterns than fit

- **WHEN** 350 lines that each make a pattern of their own are read into an empty catalog
- **THEN** the catalog holds 300 patterns

### Requirement: A log line never seen before is new once the catalog has had ten scans

A pattern first made in a scan SHALL be a finding of kind `new` with metric `log:<pattern id>` and the summary `New in the logs (<count>×): "<template>"`, unless fewer than 10 scans came before. It SHALL be `critical` when its example says fatal, panic, critical, emergency, segfault, out of memory, OOM kill, kernel bug or corruption, and `warn` otherwise.

#### Scenario: an out-of-memory line after ten scans

- **WHEN** a catalog with 10 scans of one known line reads that line and "kernel: Out of memory: Killed process 4242 (node)"
- **THEN** there is one finding: `new`, `critical`, with a metric starting `log:`, and none for the known line

#### Scenario: a catalog still learning

- **WHEN** a catalog with 9 scans reads "something odd happened"
- **THEN** the pattern is added and there is no finding

### Requirement: A pattern logged far above its usual rate is a spike

Each scan SHALL update every pattern's rate in lines an hour, a scan counting as 1 minute to 24 hours long. A pattern whose rate has 10 samples and that has at least 5 lines in the scan SHALL be an `anomaly` finding when its rate is at least `sensitivity` deviations above its mean, a deviation counting as at least the square root of the mean, and at least 1. It SHALL be `critical` at twice the sensitivity or when its example has a critical word. A spike SHALL NOT be learned into the rate.

#### Scenario: sixty lines where two are usual

- **WHEN** a pattern usually logged 2 times an hour is logged 60 times in an hour, at sensitivity 3
- **THEN** there is one `critical` anomaly whose summary says "is logged 60/h; normal here is about 2/h", and the pattern's usual rate is unchanged

#### Scenario: a small rise on a quiet pattern

- **WHEN** a pattern logged once every other hour is logged 3 times in an hour
- **THEN** there is no finding

#### Scenario: a scan that covers two hours

- **WHEN** a pattern usually logged 10 times an hour is logged 20 times in a scan that covers two hours
- **THEN** there is no finding

### Requirement: The catalogs can be read and a pattern labelled

`GET /monitoring-agent/logs` SHALL answer `{catalogs}`, one a machine with `deviceKey`, `scans`, `scannedAt` and its patterns, most seen first, each with its usual rate as `perHour` and `std`, and `known`: true when it is labelled known or was seen 20 times. `POST /monitoring-agent/logs/:key/:patternId/label` SHALL take `label` `known` or null (else 400 "label must be 'known' or null") and answer `{pattern}`, or 404 "That log pattern is no longer in the catalog".

#### Scenario: a pattern seen twenty times

- **WHEN** an unlabelled pattern has a count of 20
- **THEN** it reads as known

### Requirement: The Monitoring page has a panel for the agent

The app's Monitoring page SHALL show a panel that offers "Turn on the agent" while it is off, and once on: the three modes, "Check machines", "Sensitivity", "Phone alerts", "Triage with Claude", "Relearn", and, while phone alerts are on, a switch for each machine that adds it to or takes it from `mutedDevices`. It SHALL list the log patterns and the decisions, each decision marked "Escalated" or "Shadow" with "Triage with Claude" (or "Triage again"), "Expected" and "Resolved".

#### Scenario: a machine's alerts are switched off

- **WHEN** the phone alert switch of machine `laptop` is turned off
- **THEN** the app configures the agent with `mutedDevices` that include `laptop`
