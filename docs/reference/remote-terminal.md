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
`terminal:device:output {…, data, offset?}`, `terminal:device:exit {…, code}`.

Server → device: `terminal:spawn {session}` (harness, resume, cols, rows),
`terminal:stdin {sessionId, data}`, `terminal:resize`, `terminal:kill`.

Harness values: `claude`, `codex`, `gemini`, `shell`.

## Direct channel

Through the server a keystroke and its echo each cross the internet twice.
A viewer and the device can instead open a WebRTC data channel between
themselves; on the same machine or network that is about a millisecond. The
socket above stays as it is: it carries the handshake, still receives all
output (for the replay on attach and for viewers without a channel), and is
what a viewer uses whenever no channel is open. Nothing changes for a device
or a viewer that doesn't take part.

Handshake, relayed here: viewer → server `terminal:signal {workspaceId,
sessionId, data}`, which the device gets as `terminal:signal {sessionId,
viewer, data}`; device → server `terminal:device:signal {workspaceId,
sessionId, viewer, data}`, which that viewer gets as `terminal:signal
{sessionId, data}`. A viewer must have attached to the session; a device
may only signal for sessions it runs, to sockets watching them. `data` is:

- viewer: `{type: "want"}`, then `{type: "answer", sdp}`; `{type: "bye"}`
  when it is done with the channel.
- device: `{type: "offer", sdp, iceServers}`. The device creates the
  connection and the channel, and names the STUN/TURN servers both ends use
  (`terminal.ice_servers` in its `~/.wf/config.yaml`; by default Google's
  public STUN server, which sees each end's address and nothing of the
  session; an empty list keeps it to the same machine or network). Offer and answer
  carry all their candidates: nothing trickles.

On the channel, text messages whose first character says what they are:
viewer → device `s<since>` (I have output up to `since`; send what follows)
and `i<data>` (keystrokes); device → viewer `o<offset>\n<data>` and `r`
(caught up to `since`: keystrokes are taken from now on).

A viewer on the device itself needs neither the handshake nor WebRTC: `wf
terminal serve` takes it at a Unix socket only its owner can open
(`~/.wf/terminal.sock`). The same messages go over it as frames, each a
length in bytes (four, big-endian) then the message in UTF-8. The viewer's
first frame names the session, `a<session id>`; a session that isn't
running there is answered `x` and the connection closed, as it is when the
session ends. The desktop editor tries this for every session it attaches
to, and uses it when the session turns out to be on its own machine.

Offsets are the same on both paths, so a viewer applies whichever copy of a
piece of output arrives first and skips the other. For that the device
numbers its own output (`offset` in `terminal:device:output`, in UTF-16
units like `string.length`) and the server follows it: an offset ahead of
what the server holds means output was lost on the way, and the server
drops its scrollback and continues from there.

Access is checked when the channel is set up, not for each keystroke on it:
a viewer who loses access keeps an open channel until it closes.

## What a session is called, and its model

`terminal:open` also takes `title` (a name for the session) and `model` (an
alias such as `haiku` or a full model id; ignored for a shell). The device
adds `--model <model>` to wf's own command for the harness; a harness the
device owner overrode runs as written.

A session's label is, in order: the name it was opened with, what its
harness calls its window once it is on a task (`title`, read from the OSC
0/2 sequences in its output), and until then a numbered placeholder such as
"Claude Session (2)". The server gives each live session of a harness the
lowest number no other holds (`session-numbers.ts`) and frees it when the
session ends.

## `wf ai` sessions

A session started in someone's own terminal with `wf ai` is listed too. `wf`
posts to `/api/registry/workspaces/:id/ai-sessions` when the session starts,
every 30 seconds while it runs (with the window title read from its
transcript) and, with `ended`, when it is over; one that stops reporting
drops off after 100 seconds. `GET` on the same path lists them. They are kept
in memory, hold numbers from the same pool as terminal sessions, and have no
screen to attach to. `ai.report_sessions: false` in the wf config turns the
reporting off; a `claude` inside a terminal session started from the app
(`WF_TERMINAL_SESSION` is set) does not report itself a second time.

The sidebar's Sessions section groups its rows by the machine each runs on;
a run or terminal on a folder device is under the folder's machine.
