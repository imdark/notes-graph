# local-first-sync Specification

## Purpose
How notes are kept on the device, synced live with the server and other clients, and kept as versions that can be restored. Each note is a CRDT document: the app writes to local storage first and syncs in the background over the server's socket (`space:*` events). Inherited from the upstream project and specified coarsely; the server's handling of a busy or locked document, the large-document merge and the rebuilt tables were added here. Attachments are in `inherited/blob-storage-and-quota`; the search index that is built from synced notes is in `platform/search-index-and-embeddings`.

## Requirements

### Requirement: Notes are stored on the device and work offline

The app SHALL keep every workspace's notes in local storage (IndexedDB in a browser, SQLite in the desktop and mobile apps) and SHALL read and write notes there first, so a note opens and can be edited with no connection. A local workspace SHALL stay on the device only. A cloud workspace SHALL also sync with its server in the background, pushing local changes the server lacks and pulling changes the device lacks.

#### Scenario: an edit made offline

- **WHEN** a person edits a note of a cloud workspace while the server cannot be reached
- **THEN** the edit is saved locally, and it is pushed to the server once sync is connected again

### Requirement: Sync reconnects and retries on its own

A connection that fails or drops SHALL be retried after 3 seconds, and a connect that takes longer than 15 seconds SHALL count as failed. A sync run that fails SHALL start again after 5 seconds, and SHALL fail when its storages are not connected within 30 seconds. Sync SHALL stop retrying, for a note or for the workspace, when the server answers `DOC_ACTION_DENIED` or `SPACE_ACCESS_DENIED`.

#### Scenario: the connection drops

- **WHEN** a connected connection reports an error
- **THEN** its status becomes `error`, and it connects again after the retry delay

#### Scenario: the server denies a note

- **WHEN** the server answers a note's push or pull with a permission error
- **THEN** sync stops retrying that note and reports the error for it

### Requirement: A client joins a space before it syncs

The server SHALL accept `space:join` with `spaceType` (`workspace` or `userspace`), `spaceId` and `clientVersion` only from a signed-in socket, and SHALL answer `{clientId, success}`. Joining a workspace SHALL need the `Workspace.Sync` permission; a userspace may be joined only by the user it belongs to. `space:load-doc`, `space:push-doc-update`, `space:load-doc-timestamps` and `space:delete-doc` SHALL be refused for a space the socket has not joined. `space:leave` leaves it.

#### Scenario: a socket with no valid sign-in

- **WHEN** a socket connects with a JWT whose session has been signed out
- **THEN** the connection is refused

#### Scenario: another user's userspace

- **WHEN** a user sends `space:join` for a userspace whose id is not their own user id
- **THEN** the join is refused with a space access error

### Requirement: Old clients are turned away

The server SHALL answer `space:join` and `space:join-awareness` with `success: false` and then disconnect the socket when `spaceType` is unknown or `clientVersion` is not a valid version of 0.25.0 or later.

#### Scenario: a client older than 0.25.0

- **WHEN** a client sends `space:join` with `clientVersion: "0.24.4"`
- **THEN** the answer has `success: false` and the socket is disconnected

### Requirement: Loading a document returns what the client lacks

On `space:load-doc` the server SHALL check `Doc.Read` on the document (in a userspace, that the space is the user's own) and answer `{missing, state, timestamp}`, base64 encoded: the document's content the client lacks given its `stateVector` (all of it when none is sent), the server's state vector, and the document's time. A document that does not exist SHALL be answered with a `DOC_NOT_FOUND` error.

#### Scenario: a document the user may not read

- **WHEN** a workspace member without `Doc.Read` on a document sends `space:load-doc` for it
- **THEN** the request is refused

### Requirement: A client can ask which documents changed

On `space:load-doc-timestamps` the server SHALL answer a map from document id to the document's time for the space's documents, only those changed after `timestamp` when one is sent. For a workspace it SHALL leave out the documents the user may not read.

#### Scenario: a document the user may not read

- **WHEN** a workspace member sends `space:load-doc-timestamps` and has no `Doc.Read` on one of the workspace's documents
- **THEN** the answer does not list that document

### Requirement: Pushed updates are stored and sent to the other clients

On `space:push-doc-update` the server SHALL check `Doc.Update`, refuse a document that is blocked, store the update, and answer `{accepted: true, timestamp}`. It SHALL send the update to the other sockets joined to the space: as `space:broadcast-doc-updates` (a list, with `compressed: true` when several were merged into one) to clients of version 0.26.0 or later, and as one `space:broadcast-doc-update` per update to older clients. Updates the server writes itself SHALL be broadcast the same way.

#### Scenario: a 0.25.0 client and a 0.26.0 client

- **WHEN** one client pushes an update to a space joined by a client of version 0.25.0 and one of version 0.26.0
- **THEN** the first receives only `space:broadcast-doc-update` and the second only `space:broadcast-doc-updates`

#### Scenario: a user who may not edit

- **WHEN** a user without `Doc.Update` on a document sends `space:push-doc-update` for it
- **THEN** the push is refused and nothing is stored

### Requirement: The server merges pending updates into one snapshot

The server SHALL store each pushed workspace update as a pending row, retrying a failed write up to 4 tries before failing with "Failed to store doc updates.", and SHALL merge a document's pending updates into its snapshot when the document is read and by a job queued 5 seconds after a push. Every 30 seconds it SHALL queue a merge for each document with pending updates, at the highest priority for one with more than 100. An empty document SHALL NOT be saved as a snapshot.

#### Scenario: a write that fails once

- **WHEN** the first write of pushed updates fails and the second succeeds
- **THEN** the push succeeds after 2 tries

#### Scenario: a write that keeps failing

- **WHEN** every write of pushed updates fails
- **THEN** the push fails after 4 tries with "Failed to store doc updates."

### Requirement: A busy document can still be read

When another writer holds a document's lock, the server SHALL read the document with its pending updates merged in memory and save nothing. When the merged document cannot be saved, the server SHALL still return it merged and leave the updates pending for the next merge.

#### Scenario: the document is held by another writer

- **WHEN** a document with pending updates is read while its lock is held
- **THEN** the read returns the document with those updates, and the snapshot and the pending updates are unchanged

### Requirement: Large merges run off the main thread

When a document's snapshot and pending updates total at least `doc.nativeMergeMinBytes` bytes (default 256 KiB; 0 turns it off), the server SHALL merge them with the native codec on a worker thread, and SHALL fall back to the Yjs merge when the native merge throws or returns an empty document. Smaller merges SHALL use Yjs on the main thread.

#### Scenario: a merge under the limit

- **WHEN** the updates to merge total less than the limit
- **THEN** they are merged with Yjs and the native merge is not called

#### Scenario: the native merge fails

- **WHEN** the native merge throws or comes back empty
- **THEN** the document is merged with Yjs

### Requirement: Deleting a document over sync needs the delete permission

On `space:delete-doc` the server SHALL check `Doc.Delete` on the document (in a userspace, that the space is the user's own), delete the document's snapshot and pending updates, and answer `{success: true}`.

#### Scenario: a user who may not delete

- **WHEN** a user without `Doc.Delete` sends `space:delete-doc` for a workspace document
- **THEN** the request is refused and the document stays

### Requirement: Presence is relayed between the clients on a note

A client SHALL join a note's presence with `space:join-awareness` (the same checks as `space:join`) and leave it with `space:leave-awareness`. The server SHALL relay `space:update-awareness` to the other sockets on that note as `space:broadcast-awareness-update`, and SHALL turn `space:load-awarenesses` into `space:collect-awareness` for them, refusing both from a socket that has not joined. The server SHALL NOT store presence. Tabs of one browser SHALL share presence without the server.

#### Scenario: presence from a socket that did not join

- **WHEN** a socket sends `space:update-awareness` for a note whose presence it has not joined
- **THEN** the event is refused and nothing is relayed

### Requirement: The server keeps versions of a workspace note

When a workspace document's snapshot is replaced, the server SHALL save the old snapshot as a version unless the last version is newer than `doc.history.interval` (default 10 minutes) before it, has the same time, or the document is empty. A version SHALL expire after the workspace's history period (7 days on the free cloud plan, 30 days otherwise) and expired versions SHALL be deleted nightly. A workspace with a history period of 0 keeps no versions. Userspace documents have no versions.

#### Scenario: a second change within the interval

- **WHEN** a snapshot is replaced 1 second after the last version was saved
- **THEN** no new version is saved

#### Scenario: the first version

- **WHEN** a snapshot is replaced and the document has no version yet
- **THEN** a version is saved with the old snapshot's time

### Requirement: Versions can be listed, read and restored

The GraphQL field `workspace.histories(guid, before, take)` SHALL list a document's versions newest first, with time and editor. `GET /api/workspaces/:id/docs/:guid/histories/:timestamp` SHALL return a version's binary to a user with `Doc.Read`, or a history-not-found error. The app restores a version by writing the reverting change to the note itself; the mutation `recoverDoc`, which needs `Doc.Update`, SHALL save the current snapshot as a version whatever the interval and change nothing else.

#### Scenario: restoring a version

- **WHEN** a person picks a version in the note's history and confirms the restore
- **THEN** the note's content becomes that version's through an ordinary synced edit, and the content from before the restore is kept as a new version

#### Scenario: a version that does not exist

- **WHEN** `recoverDoc` names a time with no version
- **THEN** it fails with a history-not-found error

### Requirement: A rebuilt table is filled from the table it replaces

For a workspace table that was moved to a new document (`docProperties2`, from `docProperties`), the server SHALL copy the old table's live rows into the new document once per workspace, before the new document is first read or listed for sync. The copy SHALL leave out deleted rows and history, and a field a client has already written to the new document SHALL keep the client's value. A copy that fails SHALL be tried again on the next read.

#### Scenario: the first read

- **WHEN** a rebuilt table is read for the first time in a workspace that has the old table
- **THEN** the old table's live rows are in it, and a second read copies nothing

#### Scenario: a client wrote first

- **WHEN** a client pushed a row's field to the new table before the copy
- **THEN** after the copy that field has the client's value
