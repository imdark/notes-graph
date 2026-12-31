# local-first-sync: sources

## Code

- `packages/backend/server/src/core/sync/gateway.ts`: `SpaceSyncGateway`, every `space:*` event, the version gate, the 0.25 and 0.26 rooms, presence relay, the active-users count.
- `packages/backend/server/src/core/auth/guard.ts`: the socket sign-in check (`canActivate` for sockets).
- `packages/backend/server/src/core/doc/storage/doc.ts`: `DocStorageAdapter`: `getDoc`, `readDocUnlocked`, `getDocDiff`, `squash`, the merge into a snapshot.
- `packages/backend/server/src/core/doc/adapters/workspace.ts`: `PgWorkspaceDocStorageAdapter`: `pushDocUpdates`, `createDocHistory`, `rollbackDoc`, the rebuilt-table seeding.
- `packages/backend/server/src/core/doc/adapters/userspace.ts`: `PgUserspaceDocStorageAdapter`: per-user documents, no versions.
- `packages/backend/server/src/core/doc/options.ts`: `DocStorageOptions`: `mergeUpdates`, `historyMaxAge`, `historyMinInterval`.
- `packages/backend/server/src/core/doc/merge-updates.ts`: the Yjs and native merges and their fallback.
- `packages/backend/server/src/core/doc/config.ts`: `doc.history.interval`, `doc.nativeMergeMinBytes`, `doc.experimental.yocto`.
- `packages/backend/server/src/core/doc/job.ts`: the nightly `nightly.cleanExpiredHistories` job.
- `packages/backend/server/src/core/doc-service/job.ts`: `doc.mergePendingDocUpdates` and its 30 second schedule.
- `packages/backend/server/src/core/doc/rebuilt-tables.ts`: `RebuiltTableSeeder`, `buildSeed`, `REBUILT_FROM`.
- `packages/backend/server/src/core/workspaces/resolvers/history.ts`: `histories` and `recoverDoc`.
- `packages/backend/server/src/core/workspaces/controller.ts`: `GET /api/workspaces/:id/docs/:guid/histories/:timestamp` and `GET /api/workspaces/:id/docs/:guid`.
- `packages/backend/server/src/models/history.ts`: version rows, expiry, `cleanExpired`.
- `packages/backend/native/src/entitlement.rs`: `plan_catalog`: the history period of each plan, in seconds.
- `packages/common/nbstore/src/connection/connection.ts`: `AutoReconnectConnection`: `retryDelay` 3000, `connectingTimeout` 15000.
- `packages/common/nbstore/src/sync/doc/peer.ts`: `DocSyncPeer`: push and pull jobs, the 5 second retry, the 30 second connect wait, the permission stop.
- `packages/common/nbstore/src/frontend/doc.ts`: `DocFrontend`: local-first reads and writes of a note.
- `packages/common/nbstore/src/impls/cloud/doc.ts`: `CloudDocStorage`: the client side of `space:join`, `space:load-doc`, `space:push-doc-update`.
- `packages/common/nbstore/src/impls/cloud/socket.ts`: the socket, its event types and its shared connection.
- `packages/common/nbstore/src/impls/cloud/awareness.ts`: presence over the socket.
- `packages/common/nbstore/src/impls/broadcast-channel/awareness.ts`: presence between tabs.
- `packages/common/nbstore/src/impls/cloud/doc-static.ts`: read-only document loading over HTTP, used for shared pages.
- `packages/common/nbstore/src/impls/idb/doc.ts`: IndexedDB document storage.
- `packages/common/nbstore/src/impls/sqlite/doc.ts`: SQLite document storage.
- `packages/frontend/core/src/modules/workspace-engine/impls/cloud.ts`: which storages a cloud workspace uses on each platform.
- `packages/frontend/core/src/modules/workspace-engine/impls/local.ts`: which storages a local workspace uses.
- `packages/frontend/core/src/components/notesgraph/page-history-modal/data.ts`: the history list, the version fetch, `revertUpdate`, `useRestorePage`.
- `packages/frontend/core/src/components/notesgraph/page-history-modal/history-modal.tsx`: the version history dialog.

## Tests

- `packages/backend/server/src/__tests__/sync/gateway.spec.ts`: socket sign-in, the version gate, the two broadcast events, permissions on load, push, delete and timestamps.
- `packages/backend/server/src/__tests__/doc/workspace.spec.ts`: storing updates with retries, merging into a snapshot.
- `packages/backend/server/src/__tests__/doc/history.spec.ts`: when a version is saved, listing, reading, recovering.
- `packages/backend/server/src/__tests__/doc/cron.spec.ts`: deleting expired versions.
- `packages/backend/server/src/models/__tests__/history.spec.ts`: the version rows.
- `packages/backend/server/src/core/doc/__tests__/read-while-locked.spec.ts`: reading a document another writer holds, and one whose merge cannot be saved.
- `packages/backend/server/src/core/doc/__tests__/native-merge.spec.ts`: the native merge, its size limit and its fallback.
- `packages/backend/server/src/core/doc/__tests__/rebuilt-tables.spec.ts`: the seed and when it is copied.
- `packages/common/nbstore/src/__tests__/sync.spec.ts`: document sync between a local and a remote storage, the permission stop.
- `packages/common/nbstore/src/__tests__/frontend.spec.ts`: a note and presence through the frontend.
- `packages/common/nbstore/src/__tests__/cloud-doc-updates.spec.ts`: the client reading `space:broadcast-doc-updates`.
- `packages/common/nbstore/src/connection/__tests__/auto-reconnection.spec.ts`: reconnecting, the connect timeout.

## Related specs

- `inherited/blob-storage-and-quota`: attachments, and the history period as part of a workspace's quota.
- `inherited/accounts-workspaces-sharing`: `Workspace.Sync`, `Doc.Read`, `Doc.Update`, `Doc.Delete` and who has them; shared pages.
- `platform/search-index-and-embeddings`: the index built from synced notes (`nbstore`'s indexer).
- `mcp/mcp-write`: server-side writes to notes, which are broadcast as synced updates.
- `inherited/doc-organization`: the workspace tables (`docProperties`) the rebuilt table belongs to.
- `runners/remote-terminal`: other events on the same socket.

## Requirements with no test

- Notes are stored on the device and work offline (the sync test uses in-memory storages; no test goes offline).
- Sync reconnects and retries on its own: the 5 second restart of a failed sync run and the 30 second connect wait.
- A client joins a space before it syncs: the `Workspace.Sync` check, the refusal of events from a socket that has not joined, and `space:leave`.
- Pushed updates are stored and sent to the other clients: the refusal of a blocked document, and the merged (`compressed`) broadcast.
- The server merges pending updates into one snapshot: the 5 second job and the 30 second schedule.
- Presence is relayed between the clients on a note: the server relay. The join's version gate is tested.
- The server keeps versions of a workspace note: the history period of 0.
- Versions can be listed, read and restored: the HTTP endpoint and the app's revert.

## Open questions

- `recoverDoc` does not change the document on the server: it only saves the current snapshot as a version. The restore is the client's own edit, so a client that calls the mutation alone restores nothing. The base adapter's `rollbackDoc`, which does write the change, is overridden for workspaces.
- In the history endpoint the `try` around `new Date(timestamp)` can never catch, so the invalid-timestamp error is never sent; a bad timestamp reaches the lookup as an invalid date.
- A client reads only `error` from the `space:join` answer and not `success`. A client the server turns away for its version is disconnected and reconnects every 3 seconds with no message to the person.
- `doc.experimental.yocto` makes the server also merge with the native codec and compare; in the canary namespace the native result is the one used. Whether this is still wanted next to `doc.nativeMergeMinBytes` is undecided.
- `space:delete-doc` does not convert the document id the way `space:load-doc` does, so an old-style id (`workspace:doc`) is checked and deleted as written.
- `nbstore` also carries `realtime:*` and `telemetry:batch` events on the same socket; they are not specified here.
