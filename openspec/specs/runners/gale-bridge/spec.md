# gale-bridge Specification

## Purpose
How an agent reaches a Gale editor that is open in a workspace. Gale editors announce themselves on the workspace's live socket; a caller lists them and calls one; the server passes the call to that Gale and the Gale's answer back to the caller. The server only relays: what each operation does is specified in Gale (`gale: platform/remote-control`), and the caller's side in wf (`workflow: tools/gale-control`).

## Requirements

### Requirement: Gale events need workspace settings access

The server SHALL refuse `gale:hello`, `gale:list`, `gale:call` and `gale:reply` unless the registry API is enabled, the body carries a non-empty string `workspaceId`, and the signed-in user may update that workspace's settings (`Workspace.Settings.Update`), the same access the remote terminals need.

#### Scenario: the registry API is off

- **WHEN** any `gale:` event arrives on a server whose registry API is disabled
- **THEN** it is refused with "Registry API is not enabled on this server"

#### Scenario: no workspace is named

- **WHEN** a `gale:` event arrives with no `workspaceId`, or one that is not a string
- **THEN** it is refused with "workspaceId is required"

#### Scenario: the user may not change the workspace's settings

- **WHEN** a `gale:` event arrives from a user without `Workspace.Settings.Update` on the workspace
- **THEN** it is refused and nothing is sent to any socket

### Requirement: An accepted event is answered in data, a refused one in error

The server SHALL acknowledge every `gale:` event to the socket that sent it. An accepted event SHALL be acknowledged `{data}`, where `data` is the answer this spec gives for that event. A refused event SHALL be acknowledged `{error}`, an object whose `message` is the reason as text, with `status`, `code`, `type` and `name` beside it.

#### Scenario: a list is accepted

- **WHEN** a caller sends `gale:list` for a workspace where `laptop` is open
- **THEN** the acknowledgement is `{data: {gales}}` with `laptop` in `gales`

#### Scenario: a call is refused

- **WHEN** a caller sends `gale:call` with no `gale` for a workspace with no open Gale
- **THEN** the acknowledgement is `{error}` whose `message` is "No Gale is open in this workspace"

### Requirement: A Gale announces itself with gale:hello

On `gale:hello` the server SHALL record on the sending socket the workspace, a `name` and a `platform` (each trimmed and cut to 120 characters; `gale` and `unknown` when missing or blank) and the time, SHALL add the socket to the workspace's open Gales, and SHALL answer `{ok: true, id}` with the socket's id. A later hello from the same socket SHALL replace what was recorded, so the time marks when that Gale was last in front.

#### Scenario: a Gale says hello

- **WHEN** a socket sends `gale:hello` with `workspaceId`, `name: "laptop"` and `platform: "mac"`
- **THEN** the answer is `{ok: true, id}` with that socket's id, and the Gale is listed for the workspace as `laptop` on `mac`

#### Scenario: a hello with no name

- **WHEN** a socket sends `gale:hello` with only a `workspaceId`
- **THEN** it is recorded with the name `gale` and the platform `unknown`

### Requirement: gale:list returns the workspace's open Gales, last used first

On `gale:list` the server SHALL answer `{gales}`: every socket that said hello for that workspace and is still connected, each as `id`, `workspaceId`, `name`, `platform` and `active` (the time of its last hello), sorted by `active` with the newest first. Gales of other workspaces SHALL NOT be listed.

#### Scenario: two Gales are open

- **WHEN** `laptop` says hello, then `phone` says hello, and a caller sends `gale:list`
- **THEN** the answer lists `phone` first and `laptop` second

#### Scenario: the only Gale is in another workspace

- **WHEN** a Gale said hello for workspace `v` and a caller lists workspace `w`
- **THEN** the answer is an empty list

### Requirement: gale:call picks one Gale and passes the call on

On `gale:call` the server SHALL pick the Gale named by `gale`, matching first a socket id, then a name, then a platform (names and platforms without regard to case), or the last-used Gale when `gale` is absent. It SHALL send that socket `gale:call` with `{callId, from, op, args}`, where `callId` is a new UUID and `from` is the caller's socket id, and SHALL answer the caller at once with `{callId, gale: {id, name, platform}}`. It SHALL NOT wait for the Gale's answer.

#### Scenario: no Gale is named

- **WHEN** `laptop` and then `phone` have said hello and a caller sends `gale:call` with `op: "show"` and `args: {path: "/a"}`
- **THEN** `phone` receives `gale:call` with the new `callId`, the caller's socket id as `from`, `op: "show"` and the same `args`, and the caller is told the call went to `phone`

#### Scenario: a Gale is named by name or by platform

- **WHEN** a Gale said hello as `laptop` on `mac` and a caller sends `gale:call` with `gale: "LAPTOP"`, or with `gale: "mac"`
- **THEN** the call goes to that Gale

### Requirement: A call that cannot be delivered is refused and nothing is sent

The server SHALL refuse a `gale:call`, sending nothing to any Gale, when no open Gale of the workspace fits it. With no `gale` named the reason SHALL be "No Gale is open in this workspace". With one named it SHALL be "No Gale called <name> is open (<names>)", where `<names>` is the names of the open Gales joined by ", ", or `none is` when none is open.

#### Scenario: no Gale is open

- **WHEN** a caller sends `gale:call` with no `gale` for a workspace with no open Gale
- **THEN** the call is refused with "No Gale is open in this workspace" and nothing is sent

#### Scenario: a Gale is named and none is open

- **WHEN** a caller sends `gale:call` with `gale: "tablet"` for a workspace with no open Gale
- **THEN** the call is refused with "No Gale called tablet is open (none is)"

#### Scenario: an unknown Gale is named

- **WHEN** only `laptop` is open and a caller sends `gale:call` with `gale: "tablet"`
- **THEN** the call is refused with "No Gale called tablet is open (laptop)", and nothing is sent

#### Scenario: the Gale is open in another workspace

- **WHEN** a Gale said hello for workspace `v` and a caller sends `gale:call` for workspace `w`
- **THEN** the call is refused

### Requirement: A call's operation name and arguments are bounded

The server SHALL refuse a `gale:call` whose `op` is not a string of 1 to 32 characters, a lower-case letter followed by lower-case letters or underscores ("op must be a short lower-case name"). It SHALL treat missing `args` as `{}` and SHALL refuse `args` that are not an object or whose JSON text is longer than 8 MiB (8 × 1024 × 1024 characters) ("args must be an object under 8 MB"). The server SHALL NOT check `op` against the operations Gale knows.

#### Scenario: a bad operation name

- **WHEN** a caller sends `gale:call` with `op: "Rm -rf"`
- **THEN** the call is refused and nothing is sent to the Gale

#### Scenario: arguments over the limit

- **WHEN** a caller sends `gale:call` whose `args` serialise to more than 8 MiB
- **THEN** the call is refused with "args must be an object under 8 MB"

### Requirement: gale:reply is taken only from a Gale and given only to a caller

On `gale:reply` the server SHALL refuse a socket that has not said hello for that workspace ("Say gale:hello first"), a body without string `callId` and `to`, and `data` whose JSON text is longer than 8 MiB. Otherwise, when `to` is the id of a socket that has sent a `gale:call` in that workspace, it SHALL send that socket `gale:reply` with `{callId, gale, ok, data, error}` and answer `{ok: true}`; when it is not, it SHALL send nothing and answer `{ok: false}`.

#### Scenario: a Gale answers a call

- **WHEN** `phone` sends `gale:reply` with the call's `callId`, `to` set to the caller's socket id, `ok: true` and `data: {shown: true}`
- **THEN** the caller receives `gale:reply` with that `callId`, `gale` set to the phone's socket id, `ok: true` and `data: {shown: true}`

#### Scenario: a socket that is not a Gale answers

- **WHEN** a socket that never said hello sends `gale:reply`
- **THEN** it is refused with "Say gale:hello first" and nothing is sent

#### Scenario: an answer with no call or no caller named

- **WHEN** a Gale sends `gale:reply` whose `callId` or `to` is missing or not a string
- **THEN** it is refused with "callId and to are required" and nothing is sent

#### Scenario: an answer over the limit

- **WHEN** a Gale sends `gale:reply` whose `data` serialises to more than 8 MiB
- **THEN** it is refused with "An answer must be under 8 MB" and the caller is sent nothing

#### Scenario: the answer is for a socket that never called

- **WHEN** a Gale sends `gale:reply` with `to` naming a socket that sent no `gale:call` in the workspace
- **THEN** the answer is `{ok: false}` and nothing is sent

### Requirement: A relayed reply carries a normalised result

In the `gale:reply` it passes on, the server SHALL set `ok` to true only when the Gale sent the boolean `true`, `data` to what the Gale sent or `null`, `error` to the Gale's `error` only when it is a string, and `gale` to the answering socket's id. The server SHALL NOT check that `callId` belongs to a call it issued.

#### Scenario: a Gale reports a failure

- **WHEN** a Gale sends `gale:reply` with `ok: false` and `error: "no tab has that number"` to a socket that called
- **THEN** that socket receives `ok: false`, `data: null` and the same `error`
