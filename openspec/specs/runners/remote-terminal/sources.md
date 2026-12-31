# remote-terminal: sources

## Code

- `packages/backend/server/src/plugins/registry/terminal-gateway.ts`: every `terminal:*` and `ai:*` socket event, the access check, the size limits and the relays.
- `packages/backend/server/src/plugins/registry/terminal-sessions.ts`: a session's fields and checks, the kept output and its offsets, titles, names, sizes, the limit of 8.
- `packages/backend/server/src/plugins/registry/ai-sessions.ts`: the `wf ai` sessions a workspace has been told about, their states and the 100 second limit.
- `packages/backend/server/src/plugins/registry/session-numbers.ts`: the numbers live sessions of a harness share.
- `packages/backend/server/src/plugins/registry/controller.ts`: the `ai-sessions` HTTP routes and their permissions.
- `tools/agent-runner/terminal-serve.py`: the cloud runner's device side of these events.
- `docs/reference/remote-terminal.md`: the written reference; read as a doc, not as evidence.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/terminal-gateway.spec.ts`: the signalling relays for terminal and `wf ai` sessions, output offsets and order, rename, place.
- `packages/backend/server/src/plugins/registry/__tests__/terminal-sessions.spec.ts`: harness, resume, model, folder and cwd checks, titles, names, output and snapshots, sizes, exit, the limit of 8.
- `packages/backend/server/src/plugins/registry/__tests__/ai-sessions.spec.ts`: reported sessions: listing, the quiet limit, kept fields, shared numbers, states.

## Related specs

- `runners/gale-bridge`: the other gateway on the same socket, with the same access rule.
- `runners/device-registry`: the devices and folder devices a session opens on.
- `runners/cloud-agent-runner`: the image whose terminal server serves the cloud device.
- `apps/agent-push-notifications`: the phone push sent when a reported session's agent waits or is done.
- `workflow: terminals/remote-terminal`: the device side: `wf terminal serve` and the agent runner, which attach, start each harness and send its output, exit and place.
- `workflow: terminals/direct-terminal-channel`: what the device does with `terminal:signal` and `ai:signal`: the data channels, their messages and the offer's `iceServers`.
- `workflow: sessions/ai-session-sharing`: `wf ai`, which reports the sessions and their states, and the socket each shares its terminal at.
- `gale: terminals/remote-sessions`: an editor that is a viewer: it lists, opens, attaches, types, resizes, renames and closes, and asks for channels with `ai:signal`.
- `gale: terminals/terminal-peek`: the editor's `terminal:attach` and `terminal:signal` for a `watch` channel to a session's machine.

## Requirements with no test

- Terminal events need workspace settings access: the tests stub the permission check and enable the registry.
- A session is known only in its own workspace: the "No such terminal session" refusal of each event. That a session is not found under another workspace is tested.
- Sessions outlive their viewers.
- terminal:rename gives a session another name, or none: the "name is too long" refusal.
- The server reads a session's title from its output: the 1,024 character limit on an unfinished sequence.
- A report's text is cleaned and cut: the cuts, the harness read as `claude` and a `startedAt` in the future. The cleaned title is tested.
- terminal:list returns sessions and connected devices, and subscribes to changes: the answer and the device list. The announcement after a rename is tested.
- terminal:open starts a session on a connected device: the event itself, both refusals and `terminal:spawn`. Creating the session is tested.
- A session has a size, kept in range: the `terminal:resize` sent to the device.
- A device attaches to say it serves terminals.
- Output from the device is kept and sent to the session's viewers: the 262,144 character limit.
- terminal:attach returns the output a viewer is missing: the event, `terminal:detach` and the unknown session. The snapshot is tested.
- Input goes to the session's device.
- The device reports a session's start and exit: the events and what viewers are sent. Storing the exit code is tested.
- terminal:close ends a live session and forgets an exited one.
- wf reports the sessions people start themselves: the route and its permission. The checks of `id` and `deviceKey` are tested.
- A reported session is listed until it ends or goes quiet: the route, its permission and the limit of 200.
- A reported session carries what its agent is doing: the `ai:state` event and the 300 character cut.
- The handshake for a reported session is passed on for two minutes: the limit of 2,000 and the expiry.
- A refused event says why in its error's message.
- A session is sent as one object: the list of fields, and that the id is a UUID.
- Output is counted in UTF-16 code units.
- The device reports a session's start and exit: a `code` of null stored as 0.

## Open questions

- `docs/reference/remote-terminal.md` lists the socket events without `terminal:rename`, `terminal:device:place`, `ai:signal`, `ai:device:signal` and `ai:state`, and its `terminal:open` line leaves out `title`, `model` and `cwd` (two of them are described further down). The code has all of them.
- Closing a `starting` session sends viewers `code: null`, but the stored `exitCode` becomes 0, because a null code is read as the number 0.
- Closing a `running` session only sends `terminal:kill`. When its device is not connected the session stays `running` and keeps one of the device's 8 places until the device reports an exit.
- An exited session stays in memory until someone closes it; nothing expires it.
- Output for an exited session is still added to its kept output and sent to viewers.
- A socket that attaches as two devices is counted as connected only for the last one, though it gets the events of both.
- `terminal:rename` refuses a name over 65,536 characters with "name is too long", though any name is cut to 80.
- A later report of a `wf ai` session with no `cwd`, `task` or `taskTitle` clears that field, while a missing `title` or `conversation` is kept from before.
- The `deviceKey` of `terminal:list` filters the answer only. The `terminal:sessions` pushes that follow carry every session of the workspace.
- `terminal:detach` is answered `{ok: true}` for any session id, known or not.
- `docs/reference/remote-terminal.md` says 512 KB of output is kept; the code keeps 524,288 characters.
- Limits are counted in UTF-16 code units of the text, not bytes; where a requirement says "characters" it means those.
- Mismatch with `workflow: terminals/remote-terminal`: after a server restart the sessions are forgotten, but the device keeps their harnesses running and keeps sending their output, each piece refused with "No such terminal session". `terminal:device:attach` answers only with sessions the server knows, so nothing lists, ends or re-registers the ones the device still runs.
- Mismatch with `workflow: terminals/remote-terminal`: the device reports a session it lost track of with `code: null`, meaning no code is known; the server stores and sends that as exit code 0.
- Mismatch with `gale: terminals/remote-sessions`: the editor sends a paste as one `terminal:input` and asks for no answer, so a paste over 65,536 code units is refused with "input must be a string under 64 KB" and nothing tells the person.
