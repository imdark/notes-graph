# device-registry Specification

## Purpose
The list of devices a workspace can run work on. A device is a machine, or a folder on a machine. `wf` and the cloud runner register devices over HTTP; the app lists them, checks their health and sets how many agent runs each takes at once. This spec covers a device's record, who may read and change it, its reported status, the health check of a machine, the jobs-at-once setting and the admin-only flag. Queueing a run on a device and what the jobs-at-once number does at a claim are in `agents/agent-run-lifecycle`; how a runner claims and reports, and the runner's own status, are in `runners/runner-protocol`.

## Requirements

### Requirement: The registry API answers only where it is enabled

The server SHALL answer every route in this spec with 404 and the server's general message "Resource not found." unless the config key `registry.enabled` is true. The key is false by default and can be set with the environment variable `NOTESGRAPH_REGISTRY_ENABLED`.

#### Scenario: the registry is off

- **WHEN** a signed-in client calls `GET /api/registry/session` on a server where `registry.enabled` is false
- **THEN** the answer is 404 with "Resource not found."

#### Scenario: the app meets a server without the registry

- **WHEN** the app asks for a workspace's devices and the server answers 404 with a web page (`<!doctype html>`) in place of JSON
- **THEN** the app's error is "This server has no machine registry."

### Requirement: The old inventory names still work

The server SHALL serve every route in this spec under both `/api/registry` and `/api/inventory`. It SHALL read `NOTESGRAPH_INVENTORY_ENABLED` when `NOTESGRAPH_REGISTRY_ENABLED` is not set, and `NOTESGRAPH_INVENTORY_MAX_DEVICES` when `NOTESGRAPH_REGISTRY_MAX_DEVICES` is not set.

#### Scenario: an older client uses the inventory path

- **WHEN** a client calls `GET /api/inventory/workspaces/:workspaceId/devices`
- **THEN** it gets the same answer as from `GET /api/registry/workspaces/:workspaceId/devices`

### Requirement: A client can check its sign-in

`GET /api/registry/session` SHALL answer `{user: {id, email, name}, workspaceIds}` for the signed-in user, where `workspaceIds` are the workspaces the user belongs to.

#### Scenario: a command-line client checks its token

- **WHEN** a client with a valid access token calls `GET /api/registry/session`
- **THEN** the answer names the token's user and lists that user's workspace ids

### Requirement: Reading devices needs read access and changing them needs settings access

The server SHALL require `Workspace.Read` on the workspace to list devices or read one device. It SHALL require `Workspace.Settings.Update` to register or remove a device, report its status, set its jobs at once, set its admin-only flag, or start a health check of one machine or of all.

#### Scenario: a member without settings access registers a device

- **WHEN** a user who has `Workspace.Read` but not `Workspace.Settings.Update` calls `POST /api/registry/workspaces/:workspaceId/devices`
- **THEN** the request is refused and no device is stored

### Requirement: Registering a device creates it or updates it by key

`POST /api/registry/workspaces/:workspaceId/devices` SHALL store the device under the workspace and its `key` and answer `{device}`. A second registration with the same key SHALL update that device and SHALL NOT create another.

#### Scenario: a machine registers twice

- **WHEN** the device `a` exists and is registered again with `host: "moved"`
- **THEN** the answer's device has the host `moved` and the workspace still holds one device `a`

### Requirement: A device key is 1 to 128 safe characters

The server MUST refuse, with status 400, a registration whose `key`, after trimming, is empty ("key is required") or is not 1 to 128 characters out of letters, digits, dot, dash, underscore and colon ("key must be 1-128 chars of letters, digits, dot, dash, underscore or colon"). The same check SHALL apply to the `:key` of the routes that read, remove or change one device.

#### Scenario: no key

- **WHEN** a device is registered with no `key`
- **THEN** it is refused with "key is required"

#### Scenario: a key that would not survive a URL path

- **WHEN** a device is registered with the key `bad key/../etc`
- **THEN** it is refused with a message starting "key must be"

#### Scenario: a colon names a folder under its machine

- **WHEN** a device is registered with the key `gem5:robots_realtime`, kind `folder`, a `path` and `parentKey: "gem5"`
- **THEN** it is stored as a folder with that key and parent

### Requirement: A device is a machine or a folder, and a folder has a path

The server MUST refuse a registration whose `kind` is neither `machine` nor `folder` ("kind must be one of machine, folder"), and a `folder` with no `path` ("folder targets require a path"). A registration with no `kind` SHALL be a `machine`.

#### Scenario: an unknown kind

- **WHEN** a device is registered with kind `toaster`
- **THEN** it is refused with a message starting "kind must be one of"

#### Scenario: a folder with no path

- **WHEN** the device `gem5:x` is registered with kind `folder` and no `path`
- **THEN** it is refused with "folder targets require a path"

### Requirement: A device's port is between 1 and 65535

The server MUST refuse a registration whose `port` is not a whole number from 1 to 65535, with "port must be between 1 and 65535". A registration with no `port` SHALL get 22.

#### Scenario: a port out of range

- **WHEN** a device is registered with port 99999
- **THEN** it is refused with "port must be between 1 and 65535"

### Requirement: A registration fills in defaults

A registration SHALL take these values for fields it leaves out: `name` the key (a name is cut to 200 characters), `host` and `user` empty, `parentKey`, `path`, `repo` and `pin` null, `recipe` `generic`, `branch` `main`, `channel` `stable`, `agentTarget` false and `labels` an empty object. A new device SHALL start with the state `unknown`, no checks, no jobs-at-once number and the admin-only flag off.

#### Scenario: a machine registered with only a key, host and user

- **WHEN** a device is registered with the key `gem5`, a host and a user
- **THEN** it is stored as kind `machine`, port 22, branch `main`, name `gem5`, with `agentTarget` false

### Requirement: A workspace holds a limited number of devices

The server MUST refuse to register a new device when the workspace already holds `registry.maxDevicesPerWorkspace` devices or more (500 by default; environment variable `NOTESGRAPH_REGISTRY_MAX_DEVICES`), with "Workspace already holds N registry devices (max M)". Registering a key that already exists SHALL NOT be refused by the limit.

#### Scenario: the limit blocks a new device

- **WHEN** the limit is 2, devices `a` and `b` exist, and device `c` is registered
- **THEN** it is refused with a message that holds "max 2"

#### Scenario: the limit does not block a device that exists

- **WHEN** the limit is 2, devices `a` and `b` exist, and device `a` is registered again
- **THEN** it is accepted

### Requirement: Registering again keeps what was reported and set

A registration of an existing key SHALL replace every registration field, with the defaults for those it leaves out. It SHALL NOT change the device's reported `state`, `statusDetail`, `checks`, `checkedAt` and `version`, its jobs at once, its admin-only flag, or who first registered it.

#### Scenario: a machine with a set limit registers again

- **WHEN** a device whose jobs at once is 4 and whose state is `online` is registered again by `wf`
- **THEN** its jobs at once is still 4 and its state still `online`

#### Scenario: a field left out the second time

- **WHEN** a device registered with `agentTarget: true` is registered again with no `agentTarget`
- **THEN** its `agentTarget` is false

### Requirement: Devices are listed by key, with two filters

`GET /api/registry/workspaces/:workspaceId/devices` SHALL answer `{devices}` sorted by key. The query `kind` SHALL keep only devices of that kind. The query `agentTarget=true` SHALL keep only devices registered to take agent runs, and `agentTarget` with any other value only those that are not. `GET .../devices/:key` SHALL answer `{device}`, or 404 with "Resource not found." for a key no device has.

#### Scenario: the app lists a workspace's devices

- **WHEN** the app calls `GET /api/registry/workspaces/:workspaceId/devices`
- **THEN** it gets every machine and folder of the workspace in key order

#### Scenario: a device that does not exist

- **WHEN** a client calls `GET .../devices/ghost` and no device has that key
- **THEN** the answer is 404 with "Resource not found."

### Requirement: Times in a device record are epoch seconds

The server SHALL give `checkedAt`, `createdAt` and `updatedAt` in a device record as seconds since the epoch, with the milliseconds as a fraction, and `checkedAt` as null for a device that never reported.

#### Scenario: a device checked at a known time

- **WHEN** a device was last checked at 1700000000000 milliseconds since the epoch
- **THEN** the device record reads `checkedAt: 1700000000`

### Requirement: Removing a machine removes its folders

`DELETE /api/registry/workspaces/:workspaceId/devices/:key` SHALL delete the device and every device whose `parentKey` is that key, and answer `{ok, removed}` where `removed` is the number deleted and `ok` is true when it is more than 0.

#### Scenario: a machine with two folders is removed

- **WHEN** a machine that is the parent of two folder devices is removed
- **THEN** the answer is `{ok: true, removed: 3}` and none of the three is listed

#### Scenario: nothing to remove

- **WHEN** a key no device has is removed
- **THEN** the answer is `{ok: false, removed: 0}`

### Requirement: A device's status is reported with a state from a fixed list

`POST /api/registry/workspaces/:workspaceId/devices/:key/status` SHALL store `state`, `statusDetail`, `version`, `checkedAt` (epoch seconds) and `checks` and answer `{device}`. `state` MUST be one of `online`, `degraded`, `offline`, `unknown` ("state must be one of online, degraded, offline, unknown") and is `unknown` when left out. A report with no `checkedAt` is timed now, one with no `version` keeps the old version, and one with no `statusDetail` or no list of `checks` clears them.

#### Scenario: a state outside the list

- **WHEN** a status report carries the state `on fire`
- **THEN** it is refused with a message starting "state must be one of"

#### Scenario: a report that carries only a state

- **WHEN** a device with a version, a status detail and checks gets the report `{state: "online"}`
- **THEN** it is `online`, checked now, with the same version, no status detail and no checks

### Requirement: A change to a device that does not exist answers 404

A status report, a jobs-at-once setting and an admin-only setting for a key that names no device of the workspace SHALL answer 404 with "Resource not found." and store nothing.

#### Scenario: a report for a device that does not exist

- **WHEN** a status report with the state `online` is sent for the key `ghost`
- **THEN** the answer is 404 and nothing is stored

#### Scenario: jobs at once for a device that is gone

- **WHEN** `maxJobs: 2` is posted for the key `gone`
- **THEN** the answer is 404

### Requirement: The app sets how many agent runs a device takes at once

`POST /api/registry/workspaces/:workspaceId/devices/:key/max-jobs` with `{maxJobs}` SHALL store a whole number from 1 to 16, or null to leave the number to each runner's own setting, and answer `{device}`. A body with no `maxJobs` SHALL count as null. Any other value MUST be refused with "maxJobs must be a whole number from 1 to 16, or null for the runner's own setting".

#### Scenario: a number in range, and back to the runner's own

- **WHEN** `maxJobs` is set to 4 on the device `cloud` and later to null
- **THEN** the device reads `maxJobs: 4`, and then `maxJobs: null`

#### Scenario: values out of range

- **WHEN** `maxJobs` is set to 0, 17, 2.5, the string `"3"` or -1
- **THEN** each is refused

### Requirement: An admin-only device is shown as no agent target and changed by server admins only

A device flagged admin-only SHALL be given, in the device list and in the read of one device, with `agentTarget: false` to a user who is not a server admin; `adminOnly` stays true. For such a user the server MUST refuse, with status 403 and "Only a server admin can change '<name>'.", to register that key again or to remove it.

#### Scenario: a member lists an admin-only device

- **WHEN** the device `prod` is admin-only and registered to take agent runs, and `laptop` is not admin-only
- **THEN** a member sees `prod` with `agentTarget: false` and `adminOnly: true` and `laptop` with `agentTarget: true`, and a server admin sees `prod` with `agentTarget: true`

#### Scenario: a member registers it again

- **WHEN** a member registers the key `prod` of the admin-only device named `prod host`
- **THEN** it is refused with "Only a server admin can change 'prod host'."

#### Scenario: an admin removes it

- **WHEN** a server admin removes `prod`
- **THEN** it is removed

### Requirement: Only a server admin sets the admin-only flag

`POST /api/registry/workspaces/:workspaceId/devices/:key/admin-only` with `{adminOnly}` SHALL set the flag and answer `{device}` for a server admin. A value that is not true or false MUST be refused with "adminOnly must be true or false", whoever sends it. A true or false from anyone else MUST be refused with status 403 and "Only a server admin can set this.".

#### Scenario: a member tries to clear the flag

- **WHEN** a user with settings access who is not a server admin posts `{adminOnly: false}` for `prod`
- **THEN** it is refused with "Only a server admin can set this."

#### Scenario: a value that is not a boolean

- **WHEN** a server admin posts `{adminOnly: "yes"}`
- **THEN** it is refused with "adminOnly must be true or false"

### Requirement: A health check is a command job on the machine

`POST /api/registry/workspaces/:workspaceId/devices/:key/check` SHALL queue on the machine a job with model `command`, agent id `health:<key>`, agent name `Health check` and title `Health check: <name>`, whose instructions are the health script, and answer `{job}`. It MUST refuse, with status 400, a key with no device ("No device '<key>' in this workspace") and a device that is not a machine ("Only a machine can be health-checked"). The rules for queueing any job on the device apply.

#### Scenario: a folder is checked

- **WHEN** a health check is asked for a device of kind `folder`
- **THEN** it is refused with "Only a machine can be health-checked"

#### Scenario: a machine that takes no jobs

- **WHEN** a health check is asked for a machine registered with `agentTarget: false`
- **THEN** it is refused with the message that the device is not an agent target

### Requirement: A machine has one health check waiting or running at a time

When a job with agent id `health:<key>` is queued or running among the machine's 50 newest jobs, a new health check request SHALL answer that job and SHALL NOT queue another.

#### Scenario: the check is asked for twice

- **WHEN** a machine's health check is asked for while its last one is still queued
- **THEN** the answer is the queued job, and the machine still has one health check job

### Requirement: The health script prints readings as key=value lines

The health script SHALL be plain `sh` for Linux and macOS that prints `host=` and `os=` lines and, for each value it can read, one line each of `cpus=`, `load=` (the one-minute load average), `disk=` (percent of `/` in use), `mem=` (percent of memory in use) and `uptime=`, and exits 0. The server SHALL read from the job's result only trimmed lines of the form `key=value` whose key is lower-case letters and whose value is not empty, and ignore the rest.

#### Scenario: readings among noise

- **WHEN** the result is the lines `host=a`, `noise here`, `load=` and ` disk=7 `
- **THEN** the readings are `host` `a` and `disk` `7`

### Requirement: Readings stop where the log lines begin

When the workspace has a monitoring agent, the health script SHALL go on, on a machine that has `journalctl`, to print a line `---logs--- <epoch seconds>` and log lines after it; what those lines are and what is done with them is in `automations/machine-health-monitoring`. The server SHALL take a machine's readings only from the text before `---logs---`.

#### Scenario: a log line that looks like a reading

- **WHEN** a result holds `disk=41`, then `---logs--- 1`, then a log line `mem=99`
- **THEN** the machine gets a `Disk` check and no `Memory` check

### Requirement: A finished health check sets the machine's state and checks

When a health check job ends `done`, the server SHALL make a check for each reading it has: `Disk`, `Memory`, `Load` (each `ok`, `warn` or `fail`), `Uptime` and `System` (the `os` line; both always `ok`), and store them, timed now. The state SHALL be `online` when every check is ok, `degraded` otherwise with a detail of the form "<Name>: <detail>; ...", and `unknown` with "The health check printed nothing it could read" when there is no check. The device's version is left as it was.

#### Scenario: a healthy machine

- **WHEN** the result reads `os=Linux 6.8.0-1012-aws`, `cpus=4`, `load=0.52`, `disk=41`, `mem=63` and `uptime=12 days,  3:04`
- **THEN** the machine is `online` with no detail and the checks `Disk`, `Memory`, `Load`, `Uptime` and `System`, all ok, and `Disk` has the value 41

#### Scenario: nothing readable

- **WHEN** the result is "command not found"
- **THEN** the machine's state is `unknown` and it has no checks

### Requirement: Disk, memory and load are graded against fixed limits

The server SHALL grade disk use as `warn` from 85 percent and `fail` from 95 percent, memory use as `warn` from 90 percent and `fail` from 97 percent, and load divided by the number of CPUs as `warn` from 1.5 and `fail` from 3. A result with no CPU count SHALL be graded as 1 CPU. The details SHALL read "<n>% of / used", "<n>% used" and "<load> over <n> CPUs" ("CPU" for one).

#### Scenario: a full disk and busy CPUs

- **WHEN** the result reads disk 96 and load 7 on 4 CPUs
- **THEN** the machine is `degraded`, `Disk` fails, `Load` warns, and the detail is "Disk: 96% of / used; Load: 7 over 4 CPUs"

### Requirement: A health check that failed to run marks the machine degraded

When a health check job ends with an error, the server SHALL set the machine `degraded` with the detail "Health check failed: <error>" (the error cut to 500 characters, or "no output") and one failing check named `Health check`. A cancelled health check SHALL change nothing, and neither SHALL a check whose machine was removed before it ended.

#### Scenario: the machine does not allow commands

- **WHEN** the health check job fails with an error that starts "This device doesn't run commands for NotesGraph monitors."
- **THEN** the machine is `degraded`, its detail carries that error, and its one check fails

#### Scenario: the check is cancelled

- **WHEN** a health check job is cancelled
- **THEN** the machine's state and checks stay as they were

### Requirement: All machines can be checked in one call

`POST /api/registry/workspaces/:workspaceId/check` SHALL start a health check on every machine of the workspace that is an agent target and answer `{queued, skipped}`: `queued` the keys checked, `skipped` a list of `{key, reason}`. A machine that is not an agent target is skipped with the reason "not an agent target"; one whose check could not be queued is skipped with the error's message. Folders are left out of both lists.

#### Scenario: one machine takes no jobs

- **WHEN** the workspace has a machine that is an agent target and one that is not
- **THEN** the first is in `queued` and the second in `skipped` with "not an agent target"

### Requirement: The app shows an old or missing reading as unknown

The app SHALL show a device as `unknown` when it was never checked, when its last check is more than 24 hours old, or when its state is not one of the four known states. Its count of machines by state SHALL use the state as shown.

#### Scenario: a reading that is too old

- **WHEN** a machine's last check is 24 hours and 1 second old
- **THEN** the app shows it as `unknown`

#### Scenario: a state the app does not know

- **WHEN** a freshly checked machine reports the state `weird`
- **THEN** the app shows it as `unknown`

#### Scenario: machines counted by state

- **WHEN** two fresh machines are `online`, one is `degraded`, one is `offline` and one was never checked
- **THEN** the count is 2 online, 1 degraded, 1 offline and 1 unknown

### Requirement: The app reads checks in the server's shape and in wf's

The app SHALL show each entry of a device's `checks` that is an object with a `name`, `check` or `id`. It SHALL read the entry's `status` or `state` as `fail` for `fail`, `failed` or `error`, as `warn` for `warn`, `warning` or `degraded`, and as `ok` otherwise; an entry with neither is `fail` when its `ok` is false and `ok` otherwise. The detail SHALL be the entry's `detail`, or else its `message`.

#### Scenario: a server check, two wf checks and two entries with no name

- **WHEN** the checks are `{name: "Disk", status: "warn", value: 88, unit: "%", detail: "88% used"}`, `{name: "http", ok: false, detail: "refused"}`, `{name: "ssh", ok: true, detail: ""}`, `{nothing: "here"}` and null
- **THEN** the app shows `Disk` as warn with 88 %, `http` as fail with "refused" and `ssh` as ok, and leaves the other two out

### Requirement: The app counts a folder as down with its machine

The app SHALL count a device as down when it shows as `offline`, and a folder as down when the machine named by its `parentKey` is down. It SHALL list agents that run on a down device after the others, keeping the order inside each part. A machine whose `offline` reading is too old to show SHALL NOT count as down.

#### Scenario: a folder on an offline machine

- **WHEN** the machine `down` is `offline`, the folder `down/repo` has it as parent, and the machine `stale` reported `offline` long ago
- **THEN** `down` and `down/repo` count as down and `stale` does not

#### Scenario: agents on down devices go last

- **WHEN** agents `a` (on `down`), `b` (no device), `c` (on `down/repo`), `d` (on `up`) and `e` (on `stale`) are listed
- **THEN** the order is `b`, `d`, `e`, `a`, `c`

### Requirement: The app keeps its device list current

While a screen shows the device list the app SHALL read it again every 30 seconds. A reader that does not keep it shown SHALL get the list fetched once, and fetched again in the background when the last fetch was asked for more than 30 seconds ago.

#### Scenario: a list read three times

- **WHEN** the list is asked for, asked for again 10 seconds later, and again 31 seconds after the first
- **THEN** the server is asked for the devices twice: at the first and at the third

### Requirement: The app waits for the machine's report after asking for a check

After the app asks for a health check it SHALL mark the machine as being checked and re-read the device list every 5 seconds. A re-read SHALL clear the mark when the device's `checkedAt` is no earlier than 1 second before the check was asked for, when the device is gone, or when more than 3 minutes have passed. After a check of all machines, the app SHALL mark the machines the server answered as `queued`.

#### Scenario: the machine has not reported yet

- **WHEN** a check of `box` was asked for and the list shows its `checkedAt` 600 seconds before the request
- **THEN** `box` stays marked as being checked

#### Scenario: the machine reports

- **WHEN** the device list then shows `box` with a `checkedAt` 5 seconds after the request
- **THEN** `box` is no longer marked as being checked

#### Scenario: all machines are checked

- **WHEN** the server answers a check of all machines with `queued: ["a", "b"]` and one skipped machine
- **THEN** `a` and `b` are marked as being checked
