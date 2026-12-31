# remote-terminal Specification

## Purpose
A live terminal on a machine, reached through the server. A viewer (the app) opens a session on a device; the device (`wf terminal serve`, or the cloud runner's terminal server) starts a harness there and sends its output; the server relays both ways over the workspace's socket and keeps the recent output, so a viewer can leave and come back. The server also passes on the handshake for a direct channel between a viewer and a device, and lists the `wf ai` sessions people started in their own terminals. Sessions are held in memory. What the device does with these events is specified in wf.

## Requirements

### Requirement: Terminal events need workspace settings access

The server MUST refuse every `terminal:*` and `ai:*` event unless the registry API is enabled ("Registry API is not enabled on this server"), the body carries a non-empty string `workspaceId` ("workspaceId is required"), and the signed-in user may update that workspace's settings (`Workspace.Settings.Update`). Viewers and devices need the same access. An accepted event is answered `{data}` and a refused one `{error}`.

#### Scenario: the registry API is off

- **WHEN** a `terminal:list` arrives on a server whose registry API is disabled
- **THEN** it is refused with "Registry API is not enabled on this server"

#### Scenario: no workspace is named

- **WHEN** a `terminal:open` arrives with no `workspaceId`
- **THEN** it is refused with "workspaceId is required"

### Requirement: A refused event says why in its error's message

The answer to a refused `terminal:*` or `ai:*` event SHALL be `{error}` alone, where `error` is an object with `status`, `code`, `type`, `name` and `message`, and `message` is the refusal's text as these requirements quote it.

#### Scenario: an unknown session

- **WHEN** `terminal:attach` names a session the workspace does not have
- **THEN** the answer is `{error}` and `error.message` is "No such terminal session"

### Requirement: A session is sent as one object

Wherever a session is sent (`terminal:list`, `terminal:sessions`, `terminal:open`, `terminal:spawn`, `terminal:attach`, `terminal:rename`, `terminal:status`, `pending`, `live`) it SHALL be one object with `id` (a UUID the server makes), `workspaceId`, `deviceKey`, `harness`, `resume`, `model`, `folderKey`, `cwd`, `conversation`, `conversationCwd`, `title`, `name`, `number`, `userId`, `cols`, `rows`, `status`, `exitCode`, `createdAt`, `updatedAt` and `length`, never its kept output.

#### Scenario: what a device is sent to start

- **WHEN** a `claude` session is opened on a connected device with no folder, conversation, model or size
- **THEN** `terminal:spawn` carries the session with `harness: "claude"`, `resume: null`, `model: null`, `cwd: null`, `cols: 120`, `rows: 32` and `status: "starting"`

### Requirement: A session is known only in its own workspace

An event that names a session MUST find it only under the workspace the session was opened in. `terminal:attach`, `terminal:input`, `terminal:resize`, `terminal:rename`, `terminal:close`, `terminal:signal`, `terminal:device:output`, `terminal:device:signal` and `terminal:device:place` MUST be refused with "No such terminal session" for a session id that is unknown or belongs to another workspace.

#### Scenario: a session id used with another workspace

- **WHEN** a session was opened in the workspace `w` and an event names it with the workspace `other`
- **THEN** the session is not found, nothing is added to its output, and it cannot be removed

### Requirement: Sessions outlive their viewers

A session and its kept output SHALL stay when a viewer's socket detaches or disconnects; only `terminal:close` on an exited session removes it. Sessions are held in the server's memory, so a server restart forgets them and their output.

#### Scenario: the only viewer closes the browser

- **WHEN** a session's only viewer disconnects and a socket later sends `terminal:attach` for the session
- **THEN** the answer holds the session and its kept output

### Requirement: terminal:list returns sessions and connected devices, and subscribes to changes

On `terminal:list {workspaceId, deviceKey?}` the server SHALL answer `{sessions, devices}`: the workspace's sessions, newest first, only those on `deviceKey` when given, and the keys of the devices connected now. From then on it SHALL send that socket `terminal:sessions {workspaceId, sessions, devices}`, with all of the workspace's sessions, whenever a session opens, starts, gets a title or a name, moves, exits or is closed, or a device connects or disconnects.

#### Scenario: a session is renamed while another socket lists

- **WHEN** a socket has listed the workspace `w` and a session there is renamed "Fixing the tests"
- **THEN** that socket gets `terminal:sessions` with the session under its new name

### Requirement: terminal:open starts a session on a connected device

On `terminal:open {workspaceId, deviceKey, harness, resume?, title?, model?, folderKey?, cwd?, cols?, rows?}` the server SHALL create a session with status `starting`, send it to the device as `terminal:spawn`, make the opening socket a viewer of it, and answer `{session}`. It MUST refuse a missing `deviceKey` ("deviceKey is required") and a device with no socket connected ("That device is not connected. Run `wf terminal serve` on it.").

#### Scenario: the device is not serving terminals

- **WHEN** a session is opened on a device that has not connected
- **THEN** it is refused with "That device is not connected. Run `wf terminal serve` on it."

#### Scenario: a session opens

- **WHEN** a session with harness `claude` is opened on a connected device
- **THEN** the device gets `terminal:spawn` with the session, and the answer's session has status `starting`

### Requirement: A session's harness, conversation id and model are checked

The server MUST refuse a `harness` other than `claude`, `codex`, `gemini` or `shell` ("harness must be one of ..."), a `resume` that is not 1 to 128 letters, digits, `.`, `_` or `-` ("resume must be a conversation id"), and a `model` that is not 1 to 64 letters, digits, `.`, `_`, `-`, `[` or `]` ("model must be a model name"). A `shell` session SHALL carry no model.

#### Scenario: a harness that is a command

- **WHEN** a session is opened with the harness `rm -rf`
- **THEN** it is refused, while `codex` is accepted

#### Scenario: a conversation id with a shell character

- **WHEN** `resume` is `a; b`
- **THEN** it is refused with "resume must be a conversation id", while `abc-123_x.y` is accepted

#### Scenario: a model with a command after it

- **WHEN** `model` is `haiku; rm`
- **THEN** it is refused with "model must be a model name", while `haiku` is accepted

### Requirement: A session's folder comes from the registry, not from the viewer

When `folderKey` is given, the server SHALL read that device from the registry and start the session in its registered `path`. It MUST refuse a key that is not a `folder` device whose `parentKey` is the session's device and that has a path ("That folder is not registered on this device."). A `cwd` from the viewer SHALL be used only for a `shell` session with no folder, and MUST be an absolute path of at most 4,096 characters with no control characters ("cwd must be an absolute path").

#### Scenario: a folder registered on the device

- **WHEN** a session is opened on `box` with the folder `repo`, registered as a folder of `box` at `/r`
- **THEN** the session's `folderKey` is `repo` and its `cwd` is `/r`

#### Scenario: a folder of another machine

- **WHEN** the folder's `parentKey` is another device
- **THEN** the open is refused with "That folder is not registered on this device."

#### Scenario: a cwd on a harness that is not a shell

- **WHEN** a `claude` session is opened with a `cwd` and no folder
- **THEN** the session's `cwd` is null

### Requirement: A device holds at most 8 live sessions

The server MUST refuse to open a session on a device that already has 8 sessions that have not exited, with "8 sessions are open on this device already".

#### Scenario: a ninth session

- **WHEN** 8 sessions are open on a device and a ninth is asked for
- **THEN** it is refused

### Requirement: A session has a size, kept in range

A session SHALL be 120 columns by 32 rows unless `cols` and `rows` from 1 to 500 are given at open. On `terminal:resize {workspaceId, sessionId, cols, rows}` the server SHALL store each value that is in range, keep the old value for one that is not, and send the device `terminal:resize {sessionId, cols, rows}` with the stored size.

#### Scenario: one value out of range

- **WHEN** a 120 by 32 session is resized to 99999 columns and 40 rows
- **THEN** it is 120 columns by 40 rows

### Requirement: A session has a number, a name and a title

A session SHALL carry `number`, the lowest number no other live session of its harness in the workspace holds, kept until it exits. Its `name` is the `title` given at open: control characters become spaces, leading characters that are not letters or digits go, runs of spaces become one, and it is cut to 80 characters; an empty name, or one that is not text, is null.

#### Scenario: a name with tabs and padding

- **WHEN** a session is opened with the title `  Release\tnotes  `
- **THEN** its `name` is "Release notes"

### Requirement: terminal:rename gives a session another name, or none

On `terminal:rename {workspaceId, sessionId, name}` the server SHALL set the session's `name`, cleaned as at open, answer `{session}`, and send `terminal:sessions` to the sockets that listed the workspace. An empty name or none SHALL set `name` to null, which leaves the naming to the title. A name over 65,536 characters MUST be refused with "name is too long".

#### Scenario: a session is renamed

- **WHEN** a session is renamed `  Fixing the tests  `
- **THEN** its `name` is "Fixing the tests"

#### Scenario: a name with control characters

- **WHEN** a session is renamed with the letters `a` and `b` around a BEL character and an ESC after them
- **THEN** its `name` is "a b"

#### Scenario: a name is taken away

- **WHEN** a session named "Fixing the tests" is renamed with an empty name
- **THEN** its `name` is null

#### Scenario: numbers are reused

- **WHEN** sessions 1, 2 and 3 of one harness are live, session 2 exits and a new one opens
- **THEN** the new session's number is 2, and a session of another harness starts at 1

### Requirement: The server reads a session's title from its output

The server SHALL set a session's `title` from the last "set window title" sequence (OSC 0 or 2, ended by BEL or by ESC and a backslash) in its output, cleaned like a name and cut to 80 characters. A sequence split across two pieces of output SHALL still be read, as long as its unfinished part is at most 1,024 characters.

#### Scenario: a harness names its window

- **WHEN** the output holds the sequence that sets the title to "✳ Fix the flaky test"
- **THEN** the session's `title` is "Fix the flaky test"

#### Scenario: a very long title

- **WHEN** the title in the output is 300 characters long
- **THEN** the session's `title` is its first 80 characters

### Requirement: A device attaches to say it serves terminals

On `terminal:device:attach {workspaceId, deviceKey}` the server SHALL mark the socket as that device, count the device as connected until the socket closes, and answer `{pending, live}`: the device's sessions still `starting`, and its sessions `running`. A missing `deviceKey` MUST be refused with "deviceKey is required".

#### Scenario: a device comes back

- **WHEN** a device attaches while one of its sessions is `starting` and another `running`
- **THEN** the first is in `pending` and the second in `live`, and listing sockets get `terminal:sessions` with the device among `devices`

#### Scenario: a device's socket closes

- **WHEN** the socket of an attached device disconnects
- **THEN** listing sockets get `terminal:sessions` without that device, and its sessions stay listed

### Requirement: Output from the device is kept and sent to the session's viewers

On `terminal:device:output {workspaceId, sessionId, data, offset?}` the server SHALL add `data` to the session's kept output and send its viewers `terminal:output {sessionId, data, offset}`, where `offset` is the count of characters output before this piece. `data` MUST be a string of at most 262,144 characters ("output must be a string under 256 KB"). The first output of a `starting` session SHALL make it `running`.

#### Scenario: the first piece of output

- **WHEN** a device sends "hello" for a session with no output yet
- **THEN** its viewers get `terminal:output` with `data: "hello"` and `offset: 0`

#### Scenario: the first output

- **WHEN** a `starting` session gets its first output
- **THEN** its status is `running`

### Requirement: A session's output is taken in the order the device sent it

The server SHALL take one piece of output at a time for each session, in the order the pieces arrived, so the kept output and what viewers get match what the device printed even when the access check of an earlier piece takes longer.

#### Scenario: the first piece's check is slow

- **WHEN** two pieces arrive and the check of the first ends after the check of the second
- **THEN** viewers still get the first piece before the second

### Requirement: The device's own offset wins when it is ahead

When `offset` in `terminal:device:output` is a whole number greater than the count the server holds, the server SHALL drop the output it kept for that session, continue counting from `offset`, and send the piece to viewers with that offset.

#### Scenario: output was lost on the way

- **WHEN** the server holds 5 characters ("hello") and a piece "later" arrives with `offset: 50`
- **THEN** viewers get it with offset 50, the kept output is "later", and the next piece "!" has offset 55

### Requirement: The server keeps the last 512 KiB of each session's output

The server SHALL keep at most the last 524,288 characters of a session's output, in memory. A session's `length` SHALL be the count of all characters it ever output, kept or not.

#### Scenario: more output than is kept

- **WHEN** a session has output more than the limit
- **THEN** only the newest part is kept and `length` still counts everything

### Requirement: Output is counted in UTF-16 code units

The server MUST count a session's output in UTF-16 code units, as the length of a JavaScript string: its `length`, the `offset` of `terminal:output` and of `terminal:device:output`, `since` and `from` of `terminal:attach`, and the limits on output, input and kept output. A character outside the basic plane counts as 2.

#### Scenario: an emoji in the output

- **WHEN** a device sends `a😀` for a session with no output yet, and then `b`
- **THEN** viewers get the second piece with `offset: 3`

### Requirement: terminal:attach returns the output a viewer is missing

On `terminal:attach {workspaceId, sessionId, since?}` the server SHALL make the socket a viewer of the session and answer `{session, data, from}`: the kept output from character `since` (0 when left out), and where `data` starts. A `since` older than what is kept SHALL start at the oldest kept character. `terminal:detach` SHALL stop the socket viewing and answer `{ok: true}`. An unknown session MUST be refused with "No such terminal session".

#### Scenario: a viewer comes back

- **WHEN** a session has output "hello world" and a viewer attaches with `since: 6`
- **THEN** the answer is `data: "world"` with `from: 6`

#### Scenario: the viewer's place is no longer kept

- **WHEN** the oldest kept character is number 3 and a viewer attaches with `since: 0`
- **THEN** the answer starts at `from: 3`

### Requirement: Input goes to the session's device

On `terminal:input {workspaceId, sessionId, data}` the server SHALL send the session's device `terminal:stdin {sessionId, data}`. `data` MUST be a string of at most 65,536 characters ("input must be a string under 64 KB"), and the session MUST NOT have exited ("Session has ended").

#### Scenario: typing into a session that ended

- **WHEN** input arrives for a session whose status is `exited`
- **THEN** it is refused with "Session has ended" and nothing is sent to the device

### Requirement: The device reports a session's start and exit

On `terminal:device:started` the server SHALL mark the session `running` and send its viewers `terminal:status {session}`. On `terminal:device:exit {workspaceId, sessionId, code?}` it SHALL mark it `exited`, free its number, and send its viewers `terminal:exit {sessionId, code}` with the stored code: the number given, 0 for null, else null. An exited session stays listed until closed; a later `started` does not revive it. Both events answer `{ok: true}`, also for an unknown session.

#### Scenario: a harness exits with code 3

- **WHEN** the device reports the exit of a session with `code: 3`
- **THEN** the session is `exited` with `exitCode: 3`, and viewers get `terminal:exit` with code 3

#### Scenario: an exit with a null code

- **WHEN** the device reports the exit of a session with `code: null`
- **THEN** the session is `exited` with `exitCode: 0`, and viewers get `terminal:exit` with code 0

#### Scenario: started after the exit

- **WHEN** `terminal:device:started` arrives for a session that has exited
- **THEN** the session stays `exited` and viewers are sent nothing

### Requirement: The device reports where a session works and its conversation

On `terminal:device:place {workspaceId, sessionId, cwd?, conversation?, conversationCwd?}` from the device the session runs on, the server SHALL store each value that is valid (an absolute path, a conversation id), leave the others as they were, and, when something changed, send viewers `terminal:status {session}`. Nothing is stored for a session that has exited. From any other socket it MUST be refused with "That session runs on another device".

#### Scenario: a harness moves to a worktree

- **WHEN** the session's device reports `cwd: "/code/app-wt"` and `conversation: "conv-1"`
- **THEN** the session carries both and its viewers get `terminal:status`

#### Scenario: values that are not a path or an id

- **WHEN** the device then reports `cwd: "relative"` and `conversation: "a; b"`
- **THEN** the session keeps `/code/app-wt` and `conv-1`, and viewers are sent nothing

#### Scenario: another device reports for the session

- **WHEN** a socket attached as a different device sends `terminal:device:place` for the session
- **THEN** it is refused with "That session runs on another device"

### Requirement: terminal:close ends a live session and forgets an exited one

On `terminal:close {workspaceId, sessionId}` for an exited session the server SHALL remove it. For a live one it SHALL send the device `terminal:kill {sessionId}`; a session still `starting` SHALL also be marked `exited` at once, with `terminal:exit {sessionId, code: null}` to its viewers, because no device started it.

#### Scenario: closing a session the device never started

- **WHEN** a `starting` session is closed
- **THEN** the device gets `terminal:kill`, the session is `exited`, and viewers get `terminal:exit` with `code: null`

#### Scenario: closing a session that has exited

- **WHEN** an exited session is closed
- **THEN** it is no longer listed

### Requirement: The server passes on the handshake for a direct channel

On `terminal:signal {workspaceId, sessionId, data}` from a socket that has attached to the session, the server SHALL send the session's device `terminal:signal {sessionId, viewer, data}` with the sender's socket id as `viewer`. It MUST refuse a socket that has not attached ("Attach to the session first"), an exited session ("Session has ended"), and `data` that is not an object of at most 65,536 characters as JSON ("signal must be an object under 64 KB").

#### Scenario: a viewer starts a channel

- **WHEN** the socket `viewer-1`, attached to a session on `box`, sends `terminal:signal` with an offer
- **THEN** the device `box` gets `terminal:signal` with `viewer: "viewer-1"` and the offer

#### Scenario: a socket that is not watching

- **WHEN** a socket that never attached to the session sends `terminal:signal`
- **THEN** it is refused with "Attach to the session first"

#### Scenario: a signal that is too large or not an object

- **WHEN** `data` is a string, or an object whose `sdp` is 70,000 characters long
- **THEN** it is refused with "signal must be an object under 64 KB"

### Requirement: A device's signal reaches only a viewer of its own session

On `terminal:device:signal {workspaceId, sessionId, viewer, data}` the server SHALL send `terminal:signal {sessionId, data}` to the socket `viewer` alone and answer `{ok: true}`. It MUST refuse a socket that is not attached as the device the session runs on ("That session runs on another device"). When `viewer` is not attached to the session, nothing is sent and the answer is `{ok: false}`.

#### Scenario: the device answers its viewer

- **WHEN** the session's device sends its answer for `viewer-1`, who is attached
- **THEN** `viewer-1` alone gets `terminal:signal`

#### Scenario: the named socket is not a viewer

- **WHEN** the device names the socket `someone-else`, which is not attached to the session
- **THEN** nothing is sent and the answer is `{ok: false}`

#### Scenario: a device signals for another device's session

- **WHEN** a socket attached as `other-box` sends `terminal:device:signal` for a session on `box`
- **THEN** it is refused with "That session runs on another device"

### Requirement: wf reports the sessions people start themselves

`POST /api/registry/workspaces/:workspaceId/ai-sessions` (needs `Workspace.Settings.Update`) SHALL record a `wf ai` session from its `id`, `deviceKey` and optional `harness`, `cwd`, `conversation`, `conversationCwd`, `task`, `taskTitle`, `title` and `startedAt`, and answer `{session}`. `id` MUST be 8 to 64 letters, digits, `-` or `_`, and `deviceKey` 1 to 128 letters, digits, `.`, `_`, `:` or `-` ("deviceKey is required"). A report with `ended` removes the session and answers `{session: null}`.

#### Scenario: a session is reported

- **WHEN** wf reports `session-one` on the device `mac` with `cwd: "/code/notes"`, `task: "P-1"` and `startedAt: 500`
- **THEN** the workspace lists `session-one` with that folder, task and start, and another workspace lists nothing

#### Scenario: an id that is too short

- **WHEN** a session is reported with the id `short`
- **THEN** it is refused with "id must be 8 to 64 letters, digits, - or _"

#### Scenario: a device key with a space

- **WHEN** a session is reported with the device key `a b`
- **THEN** it is refused with "deviceKey is required"

### Requirement: A reported session is listed until it ends or goes quiet

`GET /api/registry/workspaces/:workspaceId/ai-sessions` (needs `Workspace.Read`) SHALL answer `{sessions}`, newest start first: every reported session whose last report is at most 100 seconds old. A workspace MUST NOT hold more than 200 such sessions; a new one past that is refused with "Too many sessions are reported in this workspace". Both `ai-sessions` routes answer 404 where the registry API is not enabled.

#### Scenario: a session stops reporting

- **WHEN** a session's last report is more than 100 seconds old
- **THEN** it is no longer listed

#### Scenario: a session ends

- **WHEN** wf reports the session with `ended`
- **THEN** it is no longer listed

### Requirement: Later reports keep what a session already said

A later report of the same id SHALL keep the session's first `harness` (default `claude`), `startedAt`, number and reporting user, and SHALL keep its `title`, `conversation` and `conversationCwd` when the report carries none. `deviceKey`, `cwd`, `task` and `taskTitle` SHALL be taken from each report as sent. A reported session draws its number from the same pool as the terminal sessions of its harness.

#### Scenario: a report with no title

- **WHEN** a session reported with the title "◐ Fix the flaky test" and `startedAt: 500` is reported again with no title and `startedAt: 900`
- **THEN** its title is still "Fix the flaky test" and its start 500

#### Scenario: the agent moves to a worktree

- **WHEN** a session in `/code/app` reports `cwd: "/code/app-wt"`, `conversation: "conv-1"` and `conversationCwd: "/code/app"`, and then reports `cwd` alone
- **THEN** it is listed in `/code/app-wt` and still carries `conv-1`

### Requirement: A report's text is cleaned and cut

In a report, control characters SHALL become spaces and each text SHALL be trimmed and cut: `cwd` and `conversationCwd` to 1,024 characters, `conversation` to 128, `task` to 64, `taskTitle` to 200, and `title` to 80 after cleaning like a terminal title. A `harness` that is not 1 to 32 lower-case letters, digits, `_` or `-` SHALL be read as `claude`. A `startedAt` that is missing, not positive or later than now SHALL be read as now.

#### Scenario: a title with a status glyph

- **WHEN** a session is reported with the title "◐ Fix the flaky test"
- **THEN** its title is "Fix the flaky test"

#### Scenario: no start time

- **WHEN** a session is reported with no `startedAt`
- **THEN** its `startedAt` is the time of the report

#### Scenario: numbers are shared

- **WHEN** a terminal session and two reported sessions of the harness `claude` are live
- **THEN** they hold the numbers 1, 2 and 3, and a `codex` session starts at 1

### Requirement: A reported session carries what its agent is doing

A report MAY carry `state` (`working`, `needs-input` or `done`), `stateMessage` (cut to 300 characters) and `stateAt`. The server SHALL take a state only when it is one of the three and its `stateAt` is a positive number not older than the one it holds; a report with no state keeps the one held. When the state or its time changes, it SHALL send `ai:state {workspaceId, session}` to every socket that has listed the workspace's sessions; a report that repeats the state sends nothing.

#### Scenario: reports cross

- **WHEN** a session holds `needs-input` "may I?" from time 50 and a report arrives with `working` from time 40
- **THEN** the session still reads `needs-input`

#### Scenario: a state that is not one

- **WHEN** a report carries the state `asleep`
- **THEN** the held state is kept

#### Scenario: the agent finishes

- **WHEN** a report carries `done` "All pass." from time 60
- **THEN** the session reads `done` and listing sockets get `ai:state`

#### Scenario: the same state is reported again

- **WHEN** `needs-input` "may I?" from time 50 is reported a second time
- **THEN** no second `ai:state` is sent

### Requirement: The handshake for a reported session is passed on for two minutes

On `ai:signal {workspaceId, sessionId, data}` for a listed `wf ai` session the server SHALL send that session's device `ai:signal {sessionId, viewer, data}` and remember for 2 minutes that this socket asked. It MUST refuse an unknown session ("No such session"), `data` that is not an object of at most 65,536 characters as JSON, and a request when 2,000 handshakes are already waiting ("Too many channels are being set up").

#### Scenario: a viewer asks for a channel to a reported session

- **WHEN** a socket sends `ai:signal` for the listed session `own-12345678`
- **THEN** the session's device gets `ai:signal` with the sender as `viewer`

#### Scenario: the session is not listed

- **WHEN** `ai:signal` names a session nobody reported
- **THEN** it is refused with "No such session"

### Requirement: A device answers only a viewer that asked it

On `ai:device:signal {workspaceId, sessionId, viewer, data}` the server SHALL send `ai:signal {sessionId, data}` to `viewer` only when that socket sent `ai:signal` for that session in the last 2 minutes; otherwise it answers `{ok: false}` and sends nothing. It MUST refuse a socket not attached as a device in the workspace ("Attach as a device first") and a session listed on another device ("That session runs on another device").

#### Scenario: the device answers the viewer that asked

- **WHEN** the device of `own-12345678` sends `ai:device:signal` for the socket that asked
- **THEN** that socket alone gets `ai:signal`

#### Scenario: nobody asked

- **WHEN** the device names a socket that never sent `ai:signal` for the session
- **THEN** the answer is `{ok: false}` and nothing is sent

#### Scenario: a socket that is not a device

- **WHEN** a socket that never attached as a device sends `ai:device:signal`
- **THEN** it is refused with "Attach as a device first"

#### Scenario: another device answers for the session

- **WHEN** a socket attached as a device other than the one the session is listed on sends `ai:device:signal` for it
- **THEN** it is refused with "That session runs on another device"
