# Bulk edits to notes: propose, approve, undo

An agent or automation that wants to change many notes proposes the edits as
one batch. Nothing changes until the person it works for approves, and the
edits that were made can be undone from the batch's log. The server half is
`packages/backend/server/src/plugins/note-edits`.

An agent can still edit a note directly with its other tools
(`update_document`, `replace_text`, ...). `propose_note_edits` tells it to
propose when a pass touches several notes; nothing forces it to.

## The four edits

| `kind`  | Fields                                              | What it does                                    |
| ------- | --------------------------------------------------- | ----------------------------------------------- |
| `title` | `docId`, `title`                                    | Renames the note                                |
| `text`  | `docId`, `blockId`, `find`, `replace`, `occurrence` | Replaces exact text in one block, marks kept    |
| `link`  | `docId`, `childDocId`                               | Adds a link to a note at the end of another one |
| `trash` | `docId`                                             | Moves the note to the trash                     |

An inline `#tag` is text, so retagging is `text` edits. The tags in a note's
properties are not covered.

## Proposing

- Agents: the MCP tools `propose_note_edits` and `note_edit_status`.
- Automations and scripts: `POST .../batches` with
  `{title, reason?, key?, edits, agent?}`, at most 200 edits.

The answer is `{batch, skipped: [{index, reason}]}`. An edit that can't be
made is skipped and named: the note is gone, the text isn't in the block, the
title is already that, the person may not change the note, a secret would be
written. `batch` is null when nothing is left.

`key` names a pass that comes back (`title-untitled-notes`). A new proposal
replaces an unanswered one with the same key, and an edit the person turned
down or undid under that key is skipped from then on. A title or a trashing
counts as the same edit whatever the new wording.

## Routes

All under `/api/note-edits/workspaces/:workspaceId/batches`. A person sees
only the batches proposed on their behalf.

| Route               | What                                                               |
| ------------------- | ------------------------------------------------------------------ |
| `POST /`            | Propose                                                            |
| `GET /?key=&limit=` | The batches, newest first, without replaced ones (30, at most 100) |
| `GET /:id`          | One batch                                                          |
| `POST /:id/approve` | `{editIds}`: make these edits; the others are declined             |
| `POST /:id/reject`  | Make none                                                          |
| `POST /:id/undo`    | `{editIds?}`: take back these edits, or all that were made         |

Approve, reject and undo need a signed-in session. An access token, which is
what agents and automations hold, gets a 403, so an agent can't approve its
own proposal.

Approve and undo answer once the work is done or after 20 seconds, whichever
is first. The work goes on after the reply; read the batch again to follow it.

## The log

A batch is `proposed`, `applying`, `applied`, `undoing`, `undone`, `rejected`
or `replaced`. Each edit has a status of its own:

- `pending`, then `applying` while it is written.
- `applied`: written. It is set only after its write succeeded.
- `failed`: not written, with the reason. A note that changed since the
  proposal fails, rather than being changed on top of.
- `declined`: the person left it out.
- `undone`: taken back.
- `kept`: not taken back, with the reason: someone changed the same title,
  block or link since. Undo never overwrites a later edit.

Undo compares what is there with what the edit wrote. A person who typed
exactly the same thing again can't be told apart from the edit.

The intended result is stored before each write. When a server stops halfway,
that is how it knows whether the last edit landed. A batch silent for two
minutes reads `stalled: true`: `approve` with `[]` makes the approved rest,
and `undo` takes back what is left. Which edits an undo was asked for isn't
stored, so continuing one needs the ids again, or takes all.

## In the app

Behind the `enable_note_edit_proposals` flag, on the Agents page of the
desktop and mobile apps:

- A proposal is a card under Needs you: each edit with the old and new value
  and a checkbox, all ticked. "Make N edits" makes the ticked ones; "Reject
  all" makes none.
- "Edits to notes" lists the answered batches, with what was made, failed,
  not approved and undone, Undo per edit, and "Undo all", which asks first.

There is no push to the phone for a new proposal.

The nightly titling automation proposes this way
([automations.md](automations.md#templates)).
