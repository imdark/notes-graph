# Bulk note edits: propose, approve, undo

Route: `@/agents`. A proposal waits under Needs you; answered ones are listed
under "Edits to your notes" (three, then "Show N more"). Same sections on the
phone app. Behind the flag `enable_note_edit_proposals`. How it works:
`docs/reference/note-edits.md`.

Needs a cloud workspace and a backend (checked 2026-12-30):

1. `scripts/debug-local-server.sh up`, launch, sign in and make a cloud
   workspace as in [agents.md](agents.md). For a backend on another port, start
   with `DEV_API_TARGET=http://localhost:<port> scripts/verify-app.sh launch`.
2. Propose as an agent: the MCP tool `propose_note_edits` with an access token
   (`title`, `reason`, `agent`, `edits`). Kinds of edit: `title`, `text`,
   `link`, `trash`. An access token can't approve, reject or undo (403); the
   signed-in page can.
3. `open /workspace/<id>/agents`. The page asks again every 15 s
   (every 2 s while edits are being made).

Test ids:

- Proposal: `note-edit-proposal`, `note-edit-tick-all`, `note-edit-proposed`
  (one row; its checkbox is labelled "Make this edit to <note>"),
  `note-edit-approve`, `note-edit-reject`.
- Log: `agents-page-note-edits`, `note-edit-batch`, `note-edit-summary`,
  `note-edit-undo-all` (asks first; press "Undo"), `note-edit-continue`. The
  button titled "Show the edits" opens the rows: `note-edit-result`,
  `note-edit-undo`.

To change a note by hand between approving and undoing, click into the block
with a real mouse event; a selection set from `eval` doesn't take:
`CDP_WS="$(cat .verify/chrome.ws)" CDP_MATCH=localhost:<port> node scripts/lib/cdp-click.mjs "<selector> rich-text"`,
then `type`. `{Backspace}` doesn't delete inside the editor. Read the note
back from the server before you go on.

`launch mobile` opens a window 1200 px wide with a mouse. For a phone, hold a
CDP session with `Emulation.setDeviceMetricsOverride` (390x844) and
`Emulation.setTouchEmulationEnabled`; without the second, the finger-size
rules (`pointer: coarse`) don't apply.
