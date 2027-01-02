# blob-storage-and-quota Specification

## Purpose
How attachments (images, files, any binary a note holds, called blobs) are stored, uploaded, read and deleted, and the limits a plan puts on them: the size of one file, the storage of a workspace, and what happens when a workspace is over its limits. Inherited from the upstream project and specified coarsely. Changed here: a self-hosted server has no seat cap. Who may read or write is in `inherited/accounts-workspaces-sharing`; how a plan is bought or granted is in `inherited/admin-and-billing`.

## Requirements

### Requirement: Attachments are kept on the device and synced in the background

The app SHALL save an attachment locally first and upload it to a cloud workspace's server in the background, checking every 15 seconds for ones not yet uploaded. An attachment missing locally SHALL be downloaded when needed, trying up to 5 times with a wait that doubles from 1 second up to 10 seconds. Uploads SHALL stop while the server reports the workspace over its storage. A file over the size limit SHALL be marked over size and skipped by later checks when more than 3 attachments wait.

#### Scenario: the server reports the storage is full

- **WHEN** an upload fails with `STORAGE_QUOTA_EXCEEDED`
- **THEN** the workspace's attachment sync is marked over capacity and the upload loop skips its uploads

#### Scenario: the uploader has not finished yet

- **WHEN** a client asks for an attachment the server does not have yet
- **THEN** the client asks again, up to 5 times in all, before reporting it as not found

### Requirement: An upload starts by asking the server how to upload

The mutation `createBlobUpload(workspaceId, key, size, mime)` SHALL need `Workspace.Blobs.Write` and answer the method to use: `MULTIPART` with a part size of 5 MiB for a file of 10 MiB or more when the storage provider supports it, else `PRESIGNED` with an upload URL when the provider can sign one, else `GRAPHQL`. An unfinished multipart upload SHALL be resumed with its uploaded parts.

#### Scenario: the file system provider

- **WHEN** an upload is started on a server that stores attachments on its file system
- **THEN** the answer is the method `GRAPHQL` and a pending record of the upload is kept

#### Scenario: the client falls back

- **WHEN** a presigned or multipart upload fails on the client
- **THEN** the client uploads the file through the `setBlob` mutation instead, aborting the multipart upload first

### Requirement: A file that is already stored is not uploaded again

`createBlobUpload` SHALL answer `alreadyUploaded: true`, and start nothing, for a key whose completed blob has the same size and type and is still in storage. A key that is known with a different size or type SHALL fail with "Blob size mismatch" or "Blob mime mismatch". An empty `mime` SHALL be taken as `application/octet-stream`.

#### Scenario: the same file again

- **WHEN** an upload is started for a key, size and type that are already stored
- **THEN** the answer has `alreadyUploaded: true`

### Requirement: A finished upload is checked against its key

The mutation `completeBlobUpload` SHALL mark an upload completed only when the stored object exists, has the declared size and type, and its SHA-256 digest (base64 with `-` and `_`) equals the key. A digest that differs SHALL delete the stored object and fail with "Blob key mismatch". A multipart upload SHALL need the `uploadId` it was started with and its parts.

#### Scenario: the key is not the file's digest

- **WHEN** an upload is completed for a key that is not the digest of the uploaded bytes
- **THEN** the mutation fails with "Blob key mismatch"

#### Scenario: a multipart upload completed without parts

- **WHEN** `completeBlobUpload` is called for a multipart upload with no `uploadId` or no parts
- **THEN** it fails with "Multipart upload requires both uploadId and parts"

### Requirement: A multipart upload is sent part by part and can be aborted

For an upload started as `MULTIPART`, the GraphQL field `workspace.blobUploadPartUrl(key, uploadId, partNumber)` SHALL answer the URL, headers and expiry time for uploading one part, and the mutation `abortBlobUpload(workspaceId, key, uploadId)` SHALL abort the upload. Both SHALL need `Workspace.Blobs.Write`. On a storage provider that cannot sign part URLs the field SHALL fail with "Multipart upload is not supported".

#### Scenario: the file system provider

- **WHEN** `blobUploadPartUrl` is read with the key `blob-key`, the upload id `upload` and part 1 on a server that stores attachments on its file system
- **THEN** it fails with "Multipart upload is not supported"

### Requirement: A file can be uploaded in one request

The mutation `setBlob(workspaceId, blob)` SHALL need `Workspace.Blobs.Write`, store the uploaded file under its file name as the key, and return the key. The server SHALL accept at most 100 MiB per uploaded file and 32 files per request.

#### Scenario: a small file

- **WHEN** a member with write access uploads a file with `setBlob`
- **THEN** the key is returned and the file is listed among the workspace's blobs

### Requirement: Uploads are held to the plan's file size and storage limits

`setBlob` and `createBlobUpload` SHALL refuse a file that would take the workspace's used storage over its storage quota with "You have exceeded your storage quota.", and otherwise a file larger than the plan's file size limit with "You have exceeded your blob size quota.". `setBlob` SHALL apply both checks to the bytes as they arrive. The client SHALL check the file size limit before it starts an upload.

#### Scenario: a file over the size limit

- **WHEN** a file one byte larger than the workspace's file size limit is uploaded
- **THEN** the upload fails with "You have exceeded your blob size quota."

#### Scenario: the storage is used up

- **WHEN** a second 1 MiB file is uploaded to a workspace whose storage quota the first one filled
- **THEN** the upload fails with "You have exceeded your storage quota."

### Requirement: Each plan has fixed limits

The limits SHALL be: free, 10 MiB per file, 10 GiB storage, 7 days of history, 3 members; pro, 100 MiB, 100 GiB, 30 days, 10 members; lifetime pro, 100 MiB, 1024 GiB, 30 days, 10 members; team, 500 MiB, 100 GiB plus 20 GiB per seat, 30 days, one member per seat. A self-hosted server with no team activation key SHALL give every user and workspace 100 MiB per file, 100 GiB storage, 30 days of history and 10 members, shown as `Pro`. An AI plan SHALL change none of these limits.

#### Scenario: a self-hosted server

- **WHEN** a user creates a workspace on a self-hosted server with no team activation key
- **THEN** the user's plan is `selfhost_free` with 100 GiB of storage, and the user and workspace quotas are named `Pro` with a member limit of 10

#### Scenario: an AI plan on a free account

- **WHEN** a user with no other plan gets an active monthly AI subscription
- **THEN** the user's plan is still `free` and the quota is named `Free`

### Requirement: A workspace without a team plan uses its owner's quota

A workspace on a team plan SHALL have its own storage quota and usage. Any other workspace SHALL use its owner's plan limits, and its used storage SHALL be the total of all workspaces that owner owns that are not on a team plan. Used storage SHALL count the blobs not marked deleted. The quota state SHALL be recomputed when a plan, the members, the owner or the blobs of a workspace change.

#### Scenario: an owner with two workspaces

- **WHEN** an owner has two workspaces without a team plan
- **THEN** the storage used in either counts against the same quota

### Requirement: A workspace over its limits becomes read-only

The server SHALL mark a workspace read-only with the reason `storage_overflow` when its used storage is over its storage quota, and with `member_overflow` when its members and outstanding invitations exceed its seat limit. A self-hosted server SHALL NOT apply the seat limit: it never marks `member_overflow` and never refuses an invitation for seats.

#### Scenario: a self-hosted workspace with more members than seats

- **WHEN** a workspace on a self-hosted server has more members than its plan's member limit
- **THEN** it is not read-only and has 0 members over capacity

#### Scenario: a cloud workspace with more members than seats

- **WHEN** a workspace on a cloud deployment has more members than its seat limit
- **THEN** it is read-only with the reason `member_overflow`

### Requirement: Quotas and usage can be read

The GraphQL fields `currentUser.quota` and `workspace.quota` SHALL return the plan name, the file size limit, the storage quota, the used storage, the history period in seconds and the member limit, and a `humanReadable` copy with sizes as text (for example `10 GB`) and the history period in days. `workspace.quota` SHALL also return the member count and the members over capacity. `workspace.blobs` SHALL list the completed blobs to a user with `Workspace.Blobs.List`.

#### Scenario: the history period

- **WHEN** a quota with a history period of 30 days is read
- **THEN** `historyPeriod` is the number of seconds in 30 days and `humanReadable.historyPeriod` is `30 days`

### Requirement: Blobs are served over HTTP to those who may read the workspace

`GET /api/workspaces/:id/blobs/:name` SHALL serve a blob to a user who may read the workspace, and to anyone when the workspace allows sharing and has a publicly shared page. Otherwise it SHALL refuse with a space access error. It SHALL answer a missing blob with a blob-not-found error (404), a blob the provider serves by signed URL with a redirect (or `{url}` with `?redirect=manual`), and a served blob with its content type, length and `cache-control: public, max-age=2592000, immutable`.

#### Scenario: a private workspace with no shared page

- **WHEN** a person who is not a member asks for a blob of a workspace with no publicly shared page
- **THEN** the request is refused

#### Scenario: a blob that does not exist

- **WHEN** a member asks for a blob name the workspace does not have
- **THEN** the answer is 404

### Requirement: Part of a stored blob can be asked for

From file system storage, a `GET` whose `Range` header asks for one range of bytes SHALL be answered 206 with only those bytes and a `content-range`, or 416 when the blob has none of them. Any other `Range` header SHALL be ignored and the whole blob sent.

#### Scenario: a player seeks in a video

- **WHEN** a member asks for bytes 2 to 5 of a 10 byte blob
- **THEN** the answer is 206 with those 4 bytes and `content-range: bytes 2-5/10`

### Requirement: Deleted blobs are kept until released

The mutation `deleteBlob(workspaceId, key)` SHALL mark a blob deleted, which removes it from the list and from used storage, or SHALL remove it from storage at once with `permanently: true`. `releaseDeletedBlobs(workspaceId)` SHALL remove every blob marked deleted from storage. Both need `Workspace.Blobs.Write`. Deleting a workspace SHALL remove all of its blobs from storage.

#### Scenario: a workspace is deleted

- **WHEN** a workspace that holds blobs is deleted
- **THEN** its blobs are removed from storage

### Requirement: Unfinished uploads are cleaned up nightly

Every night the server SHALL find the uploads still pending more than 1 day after they were started, abort their multipart uploads, and remove their records and any stored bytes.

#### Scenario: an upload abandoned yesterday

- **WHEN** the nightly job runs and a pending upload is older than 1 day
- **THEN** its multipart upload is aborted and its record is removed

### Requirement: Uploads to R2 can pass through the server with a signed URL

When the blob storage is `cloudflare-r2` with presigned URLs enabled, `PUT /api/storage/upload` and `PUT /api/storage/multipart` SHALL accept an upload without sign-in when the URL's `token` is the server's signature of the request's fields and `exp` has not passed, and the upload was started and is not completed. They SHALL refuse a wrong token with "Invalid upload token", an expired URL with "Upload URL expired", and a length or type that differs from the started upload.

#### Scenario: a wrong token

- **WHEN** an upload arrives at `/api/storage/upload` with a token that is not the server's signature
- **THEN** it is refused with "Invalid upload token"

#### Scenario: another storage provider

- **WHEN** either endpoint is called on a server whose blob storage is not R2 with presigned URLs
- **THEN** it is refused with "Invalid endpoint"

### Requirement: Where blobs are stored is configured per server

The config key `storages.blob.storage` SHALL choose the provider for blobs (`fs`, `aws-s3` or `cloudflare-r2`), by default `fs` with the bucket `blobs` under `~/.notesgraph/storage`. `storages.avatar.storage` SHALL do the same for avatars (default bucket `avatars`), served under `storages.avatar.publicPath` (default `/api/avatars/`). A blob SHALL be stored under `<workspace id>/<key>`. A change to either key SHALL take effect without a restart.

#### Scenario: the defaults

- **WHEN** a server starts with no storage configuration
- **THEN** blobs are written to the file system under `~/.notesgraph/storage` in the bucket `blobs`
