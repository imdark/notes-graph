# bulk-note-edits Specification

## Purpose
An agent or automation that wants to change many notes proposes the edits as one batch: new titles, text replaced in blocks, links between notes, moves to the trash. No note changes until the person the batch was proposed for approves it, edit by edit. Each edit is logged as made only after its write succeeded, and what was made can be undone from that log, unless the note was changed there since.

## Requirements

### Requirement: Batches are reached by people and tokens, but only a person answers

Every route under `/api/note-edits/workspaces/:workspaceId/batches` SHALL require a signed-in caller with `Workspace.Read`. `POST /:id/approve`, `POST /:id/reject` and `POST /:id/undo` SHALL also require the person's own sign-in (a session or its JWT): a caller signed in with an access token, which is what agents and automations hold, SHALL be refused with 403 "Only the person can answer or undo a proposal, signed in to the app."

#### Scenario: an access token proposes, then tries to answer

- **WHEN** a caller with an access token proposes four edits, then calls approve, reject and undo on the batch
- **THEN** the proposal is stored, the three calls are refused with "Only the person…", and the batch is still `proposed`

#### Scenario: the person approves in the app

- **WHEN** the same user, signed in with a session, approves all four edits
- **THEN** the batch becomes `applied`

### Requirement: A batch is seen only by the person it was proposed for

A batch SHALL belong to the user whose call proposed it, in its workspace. To any other user, and for an unknown id, reading, approving, rejecting and undoing SHALL answer 404 "There is no such proposal."

#### Scenario: another user asks for the batch

- **WHEN** a user other than the one a batch was proposed for reads it, or approves one of its edits
- **THEN** both calls fail and the batch is unchanged

### Requirement: A proposal is stored without changing any note

`POST /` SHALL take `{title, reason?, key?, edits, agent?}` and answer `{batch, skipped}`. It SHALL store the edits that can be made as a batch with status `proposed`, every edit `pending`, together with each edit's note title and the state the edit would change, and SHALL change no note. Each edit left out SHALL be named in `skipped` as `{index, reason}`, by its place in `edits`, in order. `batch` SHALL be null, and nothing stored, when no edit is left.

#### Scenario: four edits that can all be made

- **WHEN** a proposal titled "Tidy up" holds a title edit, a text edit, a link edit and a trash edit on four existing notes
- **THEN** `skipped` is empty, the batch is `proposed`, and the notes and the note list read exactly as before

### Requirement: A proposal's fields are bounded

The server SHALL refuse a proposal with 400 unless `title` is 1 to 200 characters after trimming, `reason` at most 2,000, `key` 1 to 100, and `edits` a list of 1 to 200 entries. It SHALL refuse with 400 a `title` or `reason` that holds what looks like a secret, naming the kind of secret and not its value. `agent` SHALL be kept trimmed and cut to 100 characters.

#### Scenario: no edits

- **WHEN** a proposal has an empty `edits` list
- **THEN** it is refused with 400 and nothing is stored

### Requirement: There are four kinds of edit

An edit SHALL be one of: `title` (`docId`, `title` of 1 to 500 characters) renames a note; `text` (`docId`, `blockId`, `find` of 1 to 10,000 characters, `replace` of at most 10,000, optional whole-number `occurrence` from 1) replaces exact text in one block; `link` (`docId`, `childDocId`) adds a link to the child note at the end of the note; `trash` (`docId`) moves the note to the trash. Ids are 1 to 256 characters. An entry of any other shape SHALL be skipped with what is wrong with it.

#### Scenario: an unknown kind

- **WHEN** a proposal holds `{kind: "paint", docId: "trip"}` among valid edits
- **THEN** that entry is in `skipped` and the valid edits are stored

### Requirement: Edits that cannot be made are skipped when proposed

An edit SHALL be skipped, with the reason, when the note is gone or in the trash; the block is gone or has no text; `find` is not in the block, is there more than once with no `occurrence`, or has fewer matches than `occurrence`; the part of the text that changes holds a mention, an embed or a link to a note; or the note already reads so (the title is already that, `find` equals `replace`, the note already links the child).

#### Scenario: a mixed proposal

- **WHEN** a proposal holds: the title "Trip" for a note already titled "Trip", a text edit whose `find` "nope" is not in the block, a title for a note that does not exist, and the title "Beds" for the note "Garden"
- **THEN** only the "Beds" edit is stored, and the text edit's reason says the text "is not in" the block

### Requirement: The person must be allowed to make each edit

An edit SHALL need `Doc.Update` on its note, or `Doc.Trash` for a trashing, and a link SHALL also need `Doc.Read` on the note linked to. The check is for the person the batch belongs to. It SHALL run when the edit is proposed (the edit is skipped), again when it is made (the edit is `failed`) and again when it is undone (the edit is `kept`), with the reason "you may not change this note" or "you may not read the note to link".

#### Scenario: a trashing the person may not make

- **WHEN** a proposal holds a trashing of a note the person may not change
- **THEN** that edit is in `skipped` with a reason that says the person "may not change" the note

### Requirement: An edit that would write a secret is skipped

A `title` edit whose title holds what looks like a secret, and a `text` edit whose `replace` holds one that `find` does not already hold, SHALL be skipped with a refusal that names the kind of secret and never its value.

#### Scenario: a title that looks like an access key

- **WHEN** a proposal holds a title edit whose title has the shape of an AWS access key
- **THEN** that edit is in `skipped`

### Requirement: A proposal changes each thing once, and a trashing wins

Within one proposal a second edit of the same thing SHALL be skipped with "another edit in this proposal already changes that": a note's title, a note's trashing, a link between the same two notes, or the text of one block. When the proposal moves a note to the trash, every other edit of that note, and every link to it, SHALL be skipped with "this proposal also moves that note to the trash".

#### Scenario: two titles for one note

- **WHEN** a proposal holds the titles "Beds" and then "Beds again" for the same note
- **THEN** "Beds" is stored and "Beds again" is skipped

### Requirement: A key names a recurring pass

With a `key`, storing a new proposal SHALL set the same person's proposal still waiting under that key to `replaced`, and the proposal SHALL skip every edit the person declined or undid under that key before, with "the user turned this down or undid it before". For this a title edit, and a trashing, is the same edit whatever the new title; a link is the same by its two notes; a text edit by its block, `find`, `replace` and occurrence.

#### Scenario: asked again after a partial approval

- **WHEN** four edits are proposed under the key `nightly`, the person approves only the first, and the same four are proposed again under `nightly`
- **THEN** the second proposal's `batch` is null and all four are skipped; a trashing proposed with no key is stored

#### Scenario: a newer proposal while one waits

- **WHEN** two proposals are made under `nightly` and the first is still waiting
- **THEN** approving the first is refused as already answered, and the list holds only the second

### Requirement: The caller's batches can be listed and read

`GET /` SHALL answer `{batches}`: the caller's batches in the workspace, newest proposed first, without replaced ones, and only those with `key` when it is given. It SHALL return 30, or the number in `limit` held to between 1 and 100; a `limit` of 0 or one that is not a number SHALL count as not given. `GET /:id` SHALL answer `{batch}`.

#### Scenario: a replaced batch

- **WHEN** a batch was replaced by a newer one with its key
- **THEN** the list leaves it out

#### Scenario: a limit outside the range

- **WHEN** the list is asked with `limit=500`, with `limit=-3` and with `limit=many`
- **THEN** it returns at most 100, 1 and 30 batches

### Requirement: A batch reads as its log

A batch SHALL carry `id`, `title`, `reason`, `key`, `agent`, `runId`, `status`, `stalled`, `createdAt` and `answeredAt` (epoch seconds; `answeredAt` null until answered), and `edits` in the order proposed, each with `id`, `docId`, `docTitle`, `change` (the edit as proposed), `was`, `status` and `reason`. A batch's `status` SHALL be one of `proposed`, `applying`, `applied`, `rejected`, `undoing`, `undone`, `replaced`.

#### Scenario: a batch just proposed

- **WHEN** a proposal of four edits is stored
- **THEN** the batch reads `status: proposed`, `stalled: false`, `answeredAt: null`, and its four edits read `pending` with `reason: null`, in the order they were sent

### Requirement: An edit shows what it replaces

In a batch, `was` SHALL be the note's title before a `title` edit (the title written in the note, else the one in the workspace's note list), the whole text of the block as it was for a `text` edit, and null for a `link` or `trash` edit. `docTitle` SHALL be the note's title when the edit was proposed: the one in the note list, else the one written in the note, else empty.

#### Scenario: a text edit

- **WHEN** a batch holds a text edit that replaces "the big hotel #travl" in a block reading "Book the big hotel #travl"
- **THEN** that edit's `was` is the whole block text

### Requirement: Approving makes the picked edits and declines the rest

`POST /:id/approve` with `{editIds}` on a `proposed` batch SHALL set the batch to `applying` and every edit not picked to `declined` in one step, then make the picked edits in their order. It SHALL refuse with 400 `editIds` that is not a list of strings ("editIds must be a list of edit ids."), an empty list ("Pick at least one edit, or reject the proposal.") and an id that is not in the batch ("An edit you picked is not in this proposal.").

#### Scenario: one edit of four is picked

- **WHEN** the person approves only the first of four edits
- **THEN** the edits read `applied`, `declined`, `declined`, `declined`, and the note the fourth would have trashed is not in the trash

#### Scenario: all four are picked

- **WHEN** the person approves all four edits
- **THEN** the batch is `applied`, every edit is `applied`, the untitled note is titled "Tomatoes" and the note to trash is in the trash

### Requirement: Rejecting makes none of the edits

`POST /:id/reject` SHALL set a `proposed` batch to `rejected` and every edit to `declined`, and SHALL change no note.

#### Scenario: reject all

- **WHEN** the person rejects a waiting batch of four edits
- **THEN** the batch is `rejected`, and a later undo of it is refused because nothing was made

### Requirement: A batch is answered once

`approve` and `reject` on a batch that is no longer `proposed` (answered before, or replaced by a newer one with its key) SHALL be refused with 400 "This proposal was already answered, or a newer one took its place." and SHALL change nothing. The one exception is `approve` on a batch left halfway, which picks it up.

#### Scenario: approving after a rejection

- **WHEN** a batch is rejected and then approved with all its edits
- **THEN** the approval is refused as already answered

### Requirement: An edit is made only on what the person saw

When it makes an edit the server SHALL compare the note with the state stored at the proposal: the title, the block's text with its formatting, or for a trashing the note's revision, which any insert or delete in the note changes. When they differ it SHALL write nothing and mark the edit `failed` with "the note was changed after this was proposed". It SHALL also fail an edit whose note is gone or in the trash, whose note to link is gone or in the trash, or that the person may no longer make.

#### Scenario: the notes changed between proposal and approval

- **WHEN** after the proposal a person adds words to the block of the text edit, adds words to the note to be trashed and retitles the note to be titled, and then all four edits are approved
- **THEN** the title, text and trash edits are `failed`, the link edit is `applied`, the person's title stands and the note is not in the trash

### Requirement: Each edit is logged for what really happened

An edit's `status` SHALL be one of `pending`, `applying`, `applied`, `unchanged`, `failed`, `declined`, `undone`, `kept`. An edit SHALL be marked `applied` only after its write succeeded, `unchanged` when the note already read so, or `failed` with the reason; a failure SHALL NOT stop the edits after it. A write that landed although a later step failed SHALL count as `applied`. When every picked edit has been tried the batch SHALL be `applied`.

#### Scenario: one note cannot be written

- **WHEN** storage refuses writes to the note of the text edit while all four edits are approved
- **THEN** the edits read `applied`, `failed`, `applied`, `applied`, and the failed edit's reason holds the storage error

#### Scenario: a step after the write fails

- **WHEN** every write lands but the bookkeeping that follows each write fails
- **THEN** all four edits are `applied` and can be undone

### Requirement: A text edit keeps the block's formatting

A `text` edit SHALL change only the part of `find` that differs from `replace`, and the text that goes in SHALL take the formatting of the text it replaces. Characters outside the changed part, their formatting, and characters made of two code units (such as emoji) SHALL come through whole, when the edit is made and when it is undone.

#### Scenario: bold words inside the text replaced

- **WHEN** a block reads "Book the big hotel #travl" with "the big" in bold, and the edit replaces "the big hotel #travl" with "the bigger hotel #travel"
- **THEN** "the big" is still bold after the edit

#### Scenario: one emoji for another

- **WHEN** a block reads "Pack 😀 bags" and the edit replaces "😀" with "😁"
- **THEN** the block reads "Pack 😁 bags", and "Pack 😀 bags" again after undo

### Requirement: Undo takes back the edits that were made

`POST /:id/undo` with optional `{editIds}` SHALL take back the `applied` edits named, or all of them, newest first, marking each `undone`: the old title is set again, the block's text is put back where it differs, the link line is removed, the note is taken out of the trash. The batch SHALL become `undone` when no edit is left `applied`, and `applied` again otherwise.

#### Scenario: undo everything

- **WHEN** all four edits were made and the person undoes the batch
- **THEN** the batch and every edit are `undone`, and the notes and the note list read exactly as before the proposal

#### Scenario: one edit, then the rest

- **WHEN** the person undoes only the trash edit, then undoes the batch
- **THEN** after the first call the batch is `applied` with that edit `undone` and the note out of the trash; after the second the batch is `undone`

#### Scenario: edits that were never made

- **WHEN** three edits `failed` and one was `applied`, and the batch is undone
- **THEN** the applied edit becomes `undone` and the failed ones stay `failed`

### Requirement: Undo is refused when there is nothing to take back or the batch is busy

`undo` SHALL be refused with 400 "There is nothing left to undo here." when none of the edits it names (or none at all) is `applied` and the batch is not `undoing`, and with 400 "These edits are being made or undone right now." when the batch is not `applied` and is not an `undoing` batch that has stalled.

#### Scenario: a rejected batch

- **WHEN** the person undoes a batch that was rejected
- **THEN** the call is refused and no note changes

### Requirement: Undo never overwrites a later change

Undo SHALL change a note only while it still holds what the edit left: the same title, the same block text, a link line that holds only that link with nothing nested under it, the note in the trash from that very trashing. Otherwise the edit SHALL be marked `kept` with the reason and the note left as it is, as it SHALL when the person may no longer change the note. When the note already reads as it did before the edit, the edit SHALL be marked `undone` and nothing written.

#### Scenario: a person worked on every edited place

- **WHEN** after the edits were made a person adds words to the edited block, types on the link line, retitles the note, and restores the trashed note and trashes it again, and then the batch is undone
- **THEN** all four edits are `kept`, each with a reason, and no note is changed

### Requirement: Approve and undo answer within 20 seconds

`approve` and `undo` SHALL answer with the batch as soon as the work is done or after 20 seconds, whichever comes first. The work SHALL go on after the answer, and the batch read later SHALL show how far it got.

#### Scenario: a long batch

- **WHEN** making a batch's edits takes longer than 20 seconds
- **THEN** the call answers after 20 seconds with the batch still `applying`

### Requirement: A batch left halfway can be picked up

A batch that is `applying` or `undoing` and has shown no sign of life for 2 minutes SHALL read `stalled: true`. Then `approve` SHALL make the approved edits not yet made, whatever `editIds` it carries, and `undo` on a batch left `undoing` SHALL go on; before the 2 minutes are up both SHALL be refused. The result an edit will leave SHALL be stored before its write, so that an edit written but not logged is found in the note and marked `applied` instead of being made a second time.

#### Scenario: the server stopped after writing a link

- **WHEN** the server stops after the link edit's write and before it is logged, leaving the edits `applied`, `applied`, `applying`, `pending`, and approve is called again at once, and again after the batch reads `stalled`
- **THEN** the first call is refused; the second makes the batch `applied` with every edit `applied`, and the note holds one link line, not two

### Requirement: Agents propose through the propose_note_edits MCP tool

The MCP tool `propose_note_edits` SHALL take `{title, reason?, key?, edits, agent?}` with the same limits, propose as the caller's user, record the calling agent run as the batch's `runId` when it is a run of that workspace, and return `{batch: {id, title, status, edits}, skipped}`, where `edits` is a count and `batch` is null when no edit was left. A refused proposal SHALL be the tool error "Failed to propose edits: <why>". There is no tool that approves.

#### Scenario: a refused proposal

- **WHEN** the proposal is refused with "That holds a password."
- **THEN** the tool returns an error whose text holds that reason

#### Scenario: a proposal from an agent run

- **WHEN** `propose_note_edits` is called from run `run-1` with the title "Tag recipes", the key `recipes`, two edits and `agent: "test-agent"`, and one edit is skipped
- **THEN** the proposal is stored for the user with that agent name and run, and the tool returns `{batch: {id, title: "Tag recipes", status: "proposed", edits: 1}, skipped: [{index: 1, …}]}`

#### Scenario: a run id that is not a run of the workspace

- **WHEN** the tool is called with a run id the workspace does not have
- **THEN** the proposal is stored with no run

### Requirement: Agents follow up through the note_edit_status MCP tool

The MCP tool `note_edit_status` SHALL take `{batchId}` and return `{id, title, status, edits}` for a batch of the caller's user, each edit as the fields of its change with its `status` and, when there is one, its `reason`. For any other batch id it SHALL return the tool error "There is no such proposal."

#### Scenario: a batch with one applied edit

- **WHEN** `note_edit_status` is called for a batch titled "Tag recipes" whose one edit sets the title of `d1` to "Soup"
- **THEN** the result holds the batch's id, title and status, and the edit as `{kind: "title", docId: "d1", title: "Soup", status: …}`

#### Scenario: an unknown batch

- **WHEN** `note_edit_status` is called with a batch id that is not the user's
- **THEN** the result is a tool error saying there is no such proposal

### Requirement: The two tools say so on a server without note edits

On a server where the note edits service is not loaded, `propose_note_edits` and `note_edit_status` SHALL return the tool error "Note edits are not available on this server." and do nothing else.

#### Scenario: the service is absent

- **WHEN** `propose_note_edits` is called with a title and one trash edit on a server without the note edits service
- **THEN** the result is a tool error holding "not available"

### Requirement: A proposal waits on the Agents page with every edit ticked

The Agents page, on desktop and mobile, SHALL show each `proposed` batch under Needs you as a card: its title, agent and reason, and each edit with its note's title, the old value beside the new, and a ticked checkbox. With more than one edit a "N of M picked" checkbox SHALL tick or untick all. "Make N edits" SHALL approve the ticked edits and be disabled with none ticked; "Reject all" SHALL reject the batch. A refusal from the server SHALL be shown on the card.

#### Scenario: one edit of three unticked

- **WHEN** the person unticks the second of a card's three edits
- **THEN** the card reads "2 of 3 picked", and "Make 2 edits" approves the first and third

#### Scenario: none ticked

- **WHEN** every edit is unticked
- **THEN** the approve button is disabled, and "Reject all" rejects the batch

### Requirement: Answered batches are listed with their undo

The Agents page SHALL list answered batches under "Edits to your notes", last answered first, three before a "Show N more" button, each with counts of the edits made, undone, not undone, failed, already so, still to make and not approved. An opened row SHALL show each edit's outcome with its reason and an "Undo" button on each made edit. "Undo all" SHALL ask "Undo N edits?" first. A stalled batch that is being made, or has no made edit left, SHALL offer "Continue" in its place.

#### Scenario: a batch with two made edits, one failed and one not approved

- **WHEN** the row is shown and then opened
- **THEN** it reads "2 made · 1 failed · 1 not approved", the failed edit reads "Failed: The note is gone.", only the two made edits have "Undo", and "Undo all" asks "Undo 2 edits?" before anything is sent

#### Scenario: a batch that stopped halfway

- **WHEN** a stalled `applying` batch has one edit made and one pending
- **THEN** the row reads "Stopped halfway: 1 made · 1 still to make", and "Continue" sends an approve with no edit ids

#### Scenario: an undo of one edit that stopped

- **WHEN** a stalled `undoing` batch still has a made edit
- **THEN** the row offers "Undo all", not "Continue"

#### Scenario: the order of answered batches

- **WHEN** three batches were proposed at 300, 400 and 100 and answered at 310, 405 and 500
- **THEN** they are listed in the order: the one answered at 500, then 405, then 310

#### Scenario: a replaced batch

- **WHEN** the batches are one `proposed`, one `replaced` and one `applied`
- **THEN** the first is under Needs you, the third is in the list, and the replaced one is shown nowhere

### Requirement: The app's note edit proposals sit behind a feature flag

The card and the list SHALL be shown only while the feature flag `enable_note_edit_proposals` is on, which is its default. With the flag off the app SHALL NOT request the batches and SHALL show none.

#### Scenario: the flag is off

- **WHEN** `enable_note_edit_proposals` is off and the server holds batches
- **THEN** no batch is requested and none is shown

### Requirement: The app reads the batches again while they are shown

While the Agents page shows them, the app SHALL read the caller's batches again every 15 seconds, and every 2 seconds while a batch is `applying` or `undoing` and not stalled. It SHALL stop when nothing shows them. After an answer the server refuses, it SHALL read them again at once, so that a batch answered elsewhere shows as it is.

#### Scenario: a batch being made

- **WHEN** a shown batch is `applying` and not stalled
- **THEN** the next read comes after 2 seconds, not 15

#### Scenario: a refused answer

- **WHEN** rejecting a batch is refused with 400 "It was answered already." and the server now reads it `applied`
- **THEN** the app reports that message and shows the batch as `applied`

### Requirement: An answer shows at once and an older read does not undo it

After an approve, reject or undo the server accepts, the app SHALL show the batch the server answered with in place of the one it held, without waiting for the next read. A read of the list that began before that answer SHALL be dropped when it arrives.

#### Scenario: a slow read crosses a rejection

- **WHEN** a list read is still under way, the person rejects batch `b1`, and the read then arrives with `b1` as `proposed`
- **THEN** the app still shows `b1` as `rejected`

### Requirement: The app names a server that has no note edits

When the batches route answers with a body that is not JSON and a success status or 404, as an older server answers with its app page, the app SHALL report "This server has no note edit proposals yet." In a workspace with no server it SHALL report "Note edits are kept on a server, and this workspace is local." In demo mode it SHALL NOT request the batches.

#### Scenario: an older server

- **WHEN** the batches route answers `<!doctype html>`
- **THEN** reading the batches fails with "This server has no note edit proposals yet."

### Requirement: An edit on the Agents page opens its note

On a card and in an opened row, each edit SHALL name its note by the title it had when proposed ("Untitled" when empty), and a click on that name SHALL open the note. A title edit SHALL read "Title:" with the old title ("Untitled" when empty) beside the new; a text edit "Text:" with `find` beside `replace`, or "(removed)" for an empty `replace`; a link edit "Add a link to" the child note's title; a trashing "Move this note to the trash".

#### Scenario: one edit of each kind

- **WHEN** a card holds a title edit of a note with no old title to "New a", a text edit of "#travl" to "#travel", a link to the note `kid`, and a trashing
- **THEN** the rows read "Title: Untitled New a", "Text: #travl #travel", "Add a link to Note kid" and "Move this note to the trash", and a click on the last one's note name opens that note
