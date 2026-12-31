# bulk-note-edits: sources

## Code

- `packages/backend/server/src/plugins/note-edits/controller.ts`: the routes, `assertPerson` (session or JWT only for answers), `editIdsOf`.
- `packages/backend/server/src/plugins/note-edits/service.ts`: `NoteEditService`: `propose`, `list`, `get`, `approve`, `reject`, `undo`, the 20 second wait (`WAIT_MS`), the 2 minute stall (`STALE_MS`), `batchDto`.
- `packages/backend/server/src/plugins/note-edits/changes.ts`: `NoteChangeSchema` (the four edits and their limits), `MAX_EDITS`, `identityOf`, `targetOf`.
- `packages/backend/server/src/plugins/note-edits/editor.ts`: `NoteEditor`: `look`, `apply`, `landed`, `undo`, and the reasons an edit fails or is kept.
- `packages/backend/server/src/plugins/note-edits/index.ts`: the module.
- `packages/backend/server/src/app.module.ts`: loads the module on servers of the `graphql` flavor only.
- `packages/backend/server/src/core/auth/guard.ts`: sets the request's `authType` (`session`, `jwt` or `access_token`) that `assertPerson` reads.
- `packages/backend/server/src/models/note-edit-batch.ts`: `NoteEditBatchModel`: `create` (replaces the waiting batch of a key), `list`, `refused`, `answer`, `claim`, `updateEdit`.
- `packages/backend/server/schema.prisma`: the `NoteEditBatch` and `NoteEdit` tables.
- `packages/backend/server/src/core/doc/note-edits.ts`: `blockTextOf`, `pageTitleOf`, `restoreBlockText`, `linksTo`, `appendLink`, `removeLink`.
- `packages/backend/server/src/core/doc/text-edit.ts`: `replaceTextInBlock`, which a text edit shares with the `replace_text` tool.
- `packages/backend/server/src/core/doc/writer.ts`: `updateDocMeta`, `trashDoc`, `restoreDoc`, `editDoc`.
- `packages/backend/server/src/core/doc/revision.ts`: `docRevision`, compared before a trashing.
- `packages/backend/server/src/plugins/copilot/mcp/secret-guard.ts`: `guardSecrets`, `findSecret`, `secretRefusal`.
- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: the `propose_note_edits` and `note_edit_status` tools.
- `packages/frontend/core/src/modules/agents/services/note-edits.ts`: the app's `NoteEditsService`: reading, polling, approve, reject, undo.
- `packages/frontend/core/src/desktop/pages/workspace/agents/note-edits-section.tsx`: `NoteEditCard`, `NoteEditsSection`, `useNoteEditBatches`, `noteEditSummary`.
- `packages/frontend/core/src/desktop/pages/workspace/agents/index.tsx`: the desktop Agents page, which shows the card and the list.
- `packages/frontend/core/src/mobile/pages/workspace/agents.tsx`: the mobile Agents page, which shows the same.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the `enable_note_edit_proposals` flag.
- `docs/reference/note-edits.md`: the design, the routes and the log, described.

## Tests

- `packages/backend/server/src/plugins/note-edits/__tests__/service.spec.ts`: proposing, approving, failing, undoing, keys, a batch left halfway, and the access-token refusal, over real docs in memory.
- `packages/backend/server/src/__tests__/copilot/mcp-note-edits.spec.ts`: the two MCP tools.
- `packages/frontend/core/src/modules/agents/services/note-edits.spec.ts`: the app's service: answers, polling, an older server.
- `packages/frontend/core/src/desktop/pages/workspace/agents/note-edits-section.spec.tsx`: the card, the log, and the flag.

## Related specs

- `mcp/mcp-server`: the MCP endpoint, its auth and the write gate the two tools sit behind.
- `mcp/mcp-write`: `replace_text`, `update_document_meta`, `link_document` and `delete_document`, the direct edits an agent can still make.
- `platform/access-tokens`: the tokens agents and automations hold.
- `platform/feature-flags`: how `enable_note_edit_proposals` is declared and stamped.
- `automations/automations`: the nightly titling template, which proposes this way.
- `agents/run-questions-and-approvals`: the rest of Needs you on the Agents page.
- `inherited/accounts-workspaces-sharing`: `Workspace.Read`, `Doc.Update`, `Doc.Trash` and `Doc.Read`.
- `inherited/doc-organization`: the trash.

## Requirements with no test

- Batches are reached by people and tokens, but only a person answers: the `Workspace.Read` check (the test stubs it).
- A proposal's fields are bounded: all of it. The limits are in the schema; no test sends a body outside them or a secret in `title` or `reason`.
- There are four kinds of edit: the length limits of each field.
- Edits that cannot be made are skipped when proposed: `find` present more than once, an `occurrence` past the last match, text that holds a mention, an embed or a note link, a block that is gone, and a link the note already has.
- The person must be allowed to make each edit: the check when an edit is made and when it is undone, and `Doc.Read` on the note to link. The skip at the proposal is tested.
- A batch reads as its log: `createdAt` and `answeredAt` in epoch seconds, and `runId` (the service test proposes with no run).
- The two tools say so on a server without note edits: `note_edit_status`. `propose_note_edits` is tested.
- The app names a server that has no note edits: the local workspace message and demo mode.
- An edit on the Agents page opens its note: in an opened row of the list. The card is tested.
- An edit that would write a secret is skipped: a secret in a text edit's `replace`. The title is tested.
- A proposal changes each thing once, and a trashing wins: the skip of other edits to a note the same proposal trashes.
- The caller's batches can be listed and read: the `limit` and `key` filters, the limits of `limit` and the order (the test keeps batches in memory, not in the database).
- An edit shows what it replaces: on the server. The app test shows `was` beside the new title.
- Approving makes the picked edits and declines the rest: the 400s for an empty list, an id not in the batch, and `editIds` that is not a list.
- An edit is made only on what the person saw: a link whose child is gone or trashed, and an edit the person may no longer make.
- Undo is refused when there is nothing to take back or the batch is busy: the busy refusal.
- Undo never overwrites a later change: a person who may no longer change the note, and a note that already reads as before the edit.
- Approve and undo answer within 20 seconds: all of it.
- A batch left halfway can be picked up: continuing an undo that stopped, on the server. Continuing an approval is tested, and the app's "Continue" is.

## Open questions

- A `kept` edit cannot be tried again: undo takes only `applied` edits, and after an undo that kept every edit the batch reads `undone`.
- Continuing an undo that stopped takes back every edit still `applied`, or the ids sent with the call. Which edits the first call named is not stored. The app offers "Continue" for an undo only when nothing is left applied.
- A stalled `applying` batch cannot be undone until it is continued with approve: undo answers "These edits are being made or undone right now."
- A link to a note that is already in the trash is accepted when proposed and fails only when approved. The trash check on the child runs at approval, not at proposal.
- When the work of an approve or undo throws, the error is logged and the batch stays `applying` or `undoing` until it reads stalled 2 minutes later. Nothing retries it.
- A proposal that is never answered waits for ever; nothing expires it. There is no push notification for a new proposal.
- `docs/reference/note-edits.md` names the list "Edits to notes"; the app's heading is "Edits to your notes".
- A proposal whose edits are all skipped stores nothing, so it does not replace the batch waiting under its key.
- Undo compares what is there with what the edit wrote. A person who typed the same thing again cannot be told from the edit.
- Tags kept in a note's properties are not covered; an inline `#tag` is text and is changed with a `text` edit.
- `docs/reference/note-edits.md` lists an edit's statuses without `unchanged`, which the server sets when the note already reads as the edit would leave it.
- `docs/reference/note-edits.md` says approve, reject and undo need a signed-in session; the server also takes the session's JWT.
- A proposal's `runId` is set only by the MCP tool. A proposal posted to the route has none, even from an automation run.
- A batch whose approved edits all failed still reads `applied`; only the edits say what happened.
