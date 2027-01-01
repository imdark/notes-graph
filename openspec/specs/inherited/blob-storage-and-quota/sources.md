# blob-storage-and-quota: sources

## Code

- `packages/backend/server/src/core/storage/wrappers/blob.ts`: `WorkspaceBlobStorage`: put, get, the upload check (`complete`), list, delete, release, deletion with the workspace.
- `packages/backend/server/src/core/storage/wrappers/avatar.ts`: `AvatarStorage`.
- `packages/backend/server/src/core/storage/config.ts`: `storages.blob.storage`, `storages.avatar.storage`, `storages.avatar.publicPath`.
- `packages/backend/server/src/core/storage/constants.ts`: `MULTIPART_PART_SIZE` (5 MiB), `MULTIPART_THRESHOLD` (10 MiB).
- `packages/backend/server/src/core/storage/job.ts`: `nightly.cleanExpiredPendingBlobs`.
- `packages/backend/server/src/core/storage/r2-proxy.ts`: `R2UploadController`: `/api/storage/upload` and `/api/storage/multipart`.
- `packages/backend/server/src/core/workspaces/resolvers/blob.ts`: `setBlob`, `createBlobUpload`, `completeBlobUpload`, `abortBlobUpload`, `deleteBlob`, `releaseDeletedBlobs`, `blobs`, `blobsSize`, `blobUploadPartUrl`.
- `packages/backend/server/src/core/workspaces/controller.ts`: `GET /api/workspaces/:id/blobs/:name`.
- `packages/backend/server/src/core/workspaces/resolvers/workspace.ts`: the `workspace.quota` field.
- `packages/backend/server/src/core/quota/service.ts`: `QuotaService`: quotas with usage, the size and storage check (`generateQuotaCalculator`), the seat check.
- `packages/backend/server/src/core/quota/state.ts`: `QuotaStateService`: the stored quota state, owner quota, read-only reasons, the self-hosted seat exemption.
- `packages/backend/server/src/core/quota/resolver.ts`: the `quota` and `quotaUsage` fields of the user.
- `packages/backend/server/src/core/quota/types.ts`: the GraphQL quota types.
- `packages/backend/server/src/core/quota/utils.ts`: `formatSize`, `formatDate`.
- `packages/backend/server/src/core/quota/realtime.ts`: the quota state as a live query (`user.quota-state.get`, `workspace.quota-state.get` and their `changed` topics).
- `packages/backend/native/src/entitlement.rs`: `plan_catalog`: the limits of each plan.
- `packages/backend/server/src/core/entitlement/service.ts`: `resolveBestEntitlement`, `builtinFree`: which plan a user or workspace has.
- `packages/backend/server/src/models/blob.ts`: the blob records, `totalSize`, `listPendingExpired`.
- `packages/backend/server/src/base/storage/providers/index.ts`: the `fs`, `aws-s3` and `cloudflare-r2` providers.
- `packages/backend/server/src/base/storage/providers/range.ts`: reading a `Range` header and fitting it to a blob's size; `fs.ts` beside it sends the bytes.
- `packages/backend/server/src/base/utils/stream.ts`: `readBuffer`, the check while bytes arrive.
- `packages/backend/server/src/server.ts`: the 100 MiB and 32 files limits on uploads.
- `packages/common/nbstore/src/impls/cloud/blob.ts`: `CloudBlobStorage`: the client's upload methods, fallback and size check.
- `packages/common/nbstore/src/sync/blob/peer.ts`: `BlobSyncPeer`: the 15 second upload loop, download retries, over-capacity and over-size states.

## Tests

- `packages/backend/server/src/__tests__/workspace/blobs.e2e.ts`: `setBlob`, listing, the pending upload and its completion, the key mismatch, sizes, the two limits.
- `packages/backend/server/src/__tests__/workspace/controller.spec.ts`: reading blobs of public, shared-page and private workspaces, the 404, a range and one past the end.
- `packages/backend/server/src/base/storage/__tests__/fs.spec.ts`: part of a file, and the headers that are ignored.
- `packages/backend/server/src/__tests__/storage/blob-upload-cleanup.spec.ts`: cleaning expired pending uploads.
- `packages/backend/server/src/__tests__/e2e/storage/r2-proxy.spec.ts`: the R2 proxy: signatures, expiry, multipart, resume.
- `packages/backend/server/src/core/quota/__tests__/state.spec.ts`: the quota state, owner storage, the self-hosted plan, the seat cap on cloud and its absence when self-hosted.
- `packages/backend/server/src/__tests__/native-entitlement.spec.ts`: the native plan resolution.
- `packages/common/nbstore/src/__tests__/cloud-blob.spec.ts`: the client's choice of upload method and its fallbacks.
- `packages/common/nbstore/src/__tests__/sync.spec.ts`: blob sync between two storages (the `blob` test).

## Related specs

- `inherited/accounts-workspaces-sharing`: `Workspace.Blobs.Write`, `Workspace.Blobs.List`, what a read-only workspace still allows, shared pages, seats and invitations.
- `inherited/admin-and-billing`: how a plan is bought and kept in step with the payment providers.
- `inherited/local-first-sync`: note sync, and the history period's use for versions.
- `inherited/block-editor`: the image and attachment blocks that hold blobs.
- `mcp/mcp-create-content`: the MCP attachment tools, which store blobs.

## Requirements with no test

- Attachments are kept on the device and synced in the background: the 15 second loop, the download retries and the over-capacity stop.
- An upload starts by asking the server how to upload: `alreadyUploaded` and the size and type mismatches.
- A finished upload is checked against its key: the multipart input checks.
- A multipart upload is sent part by part and can be aborted: `abortBlobUpload` and the permission check. The refusal on the file system provider is tested.
- A file can be uploaded in one request: the 32 files limit. The per-file limit is tested with the test server's 10 MiB.
- Each plan has fixed limits: the file size and history values. Storage and seats are tested in the native code's own tests.
- A workspace over its limits becomes read-only: `storage_overflow`.
- Quotas and usage can be read: the `humanReadable` text.
- Deleted blobs are kept until released: `deleteBlob` and `releaseDeletedBlobs`. Deletion with the workspace is tested.
- Where blobs are stored is configured per server.

## Open questions

- The storage check takes an `unlimited` argument that no caller passes, so nothing skips the storage quota any more. A test still named for the unlimited feature passes.
- Used storage counts pending uploads as well as completed ones, at their declared size, until the nightly clean-up removes them.
- A storage-quota failure is checked before the file size limit, so a file over both reports the storage error.
- `packages/backend/server/src/models/common/feature.ts` still lists plan limits with the history period in milliseconds. The live values come from the native plan catalog, in seconds.
- The upload loop skips a file marked over size only when more than 3 attachments wait. With 3 or fewer it tries the file again every 15 seconds, and the client's size check refuses it each time. Whether the small case should skip it too is undecided.
- Marking a workspace read-only is decided here; what a read-only workspace refuses is in the permission code and is not tested from this side.
