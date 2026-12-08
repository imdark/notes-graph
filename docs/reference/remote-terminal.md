# Remote terminal

Open Claude Code (or Codex, Gemini CLI, a shell) on a registered machine from
the Deployments and Agents views, and drive it in the browser live. The
harness runs under `wf` on the machine, so it has the workspace's MCP tools.

## Pieces

- **Browser** (`components/remote-terminal`, `modules/agents/services/terminal*.ts`):
  a socket.io connection to the server, a small VT screen (`TerminalScreen`)
  and key/paste forwarding.
- **Server** (`plugins/registry/terminal-gateway.ts`, `terminal-sessions.ts`):
  relays between viewers and devices and keeps 512 KB of recent output per
  session in memory. Both sides need `Workspace.Settings.Update`, since this
  is a shell on the machine.
- **Device** (`wf terminal serve`, in the wf repo's
  `workflow/deploy/terminal_serve.py`): connects as a device with its PAT,
  starts each requested harness in a pty, streams output, applies input.
  `wf terminal install` keeps it running as a service beside `wf agent`.
  Claude starts with the project's Claude account and NotesGraph's MCP tools.
  A plain shell is refused unless the device's `~/.wf/config.yaml` sets
  `terminal.allow_shell: true`.

Leaving the page only detaches. Reattaching replays the buffered output from
the viewer's last offset. If the server restarts the buffer is lost; the
device can offer the harness's own conversation again with `resume`.

## Socket events

Acks are `{ data }` or `{ error: { message } }`.

Viewer → server: `terminal:list {workspaceId, deviceKey?}`,
`terminal:open {workspaceId, deviceKey, harness, folderKey?, resume?, cols?, rows?}`,
`terminal:attach {workspaceId, sessionId, since?}` (returns
`{session, data, from}`), `terminal:detach`, `terminal:input {…, data}`,
`terminal:resize {…, cols, rows}`, `terminal:close`.

`folderKey` names a folder device registered on `deviceKey`: the session
carries that folder's registered path as `cwd` and the harness starts there
(`wf` refuses a path that isn't on the machine). Without it the harness
starts in the folder `wf terminal serve --cwd` was given. The sidebar's
Sessions section opens sessions this way, one project folder per machine.

Server → viewer: `terminal:output {sessionId, data, offset}`,
`terminal:status {session}`, `terminal:exit {sessionId, code}`, and, to
every socket that has sent `terminal:list`, `terminal:sessions
{workspaceId, sessions, devices}` whenever a session opens, starts, ends or
is removed, or a device connects or leaves. A viewer applies output by
`offset`, skipping what it already has, and attaches again on a gap.

Device → server: `terminal:device:attach {workspaceId, deviceKey}` (returns
`{pending, live}`), `terminal:device:started {workspaceId, sessionId}`,
`terminal:device:output {…, data}`, `terminal:device:exit {…, code}`.

Server → device: `terminal:spawn {session}` (harness, resume, cols, rows),
`terminal:stdin {sessionId, data}`, `terminal:resize`, `terminal:kill`.

Harness values: `claude`, `codex`, `gemini`, `shell`.
