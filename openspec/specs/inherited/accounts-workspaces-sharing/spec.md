# accounts-workspaces-sharing Specification

## Purpose

How a person signs in to the server, what each workspace and note role may do, how people are invited to a workspace, how a note is shared with named people or with anyone who has the link, how people comment on a note, and how a workspace's members are kept in step with a Google Workspace directory. Personal access tokens, plans and seats, and comments made by agents are specified in other capabilities.

## Requirements

### Requirement: A person signs in with a password or an emailed code

`POST /api/auth/sign-in` with `email` and `password` SHALL sign the user in and answer the user. With no `password` it SHALL send a sign-in email that holds a link and a 6-digit code, and `POST /api/auth/magic-link` with that `email` and the code as `token` SHALL sign the user in. A code SHALL work once, for 30 minutes, and SHALL stop working after 10 wrong attempts.

#### Scenario: a password

- **WHEN** a registered user posts their email and password to `/api/auth/sign-in`
- **THEN** the answer is 200 and `GET /api/auth/session` returns that user

#### Scenario: a code used twice

- **WHEN** the code from a sign-in email is posted to `/api/auth/magic-link` a second time
- **THEN** the answer is 400 with the name `INVALID_EMAIL_TOKEN` and the message "An invalid email token provided."

#### Scenario: ten wrong codes

- **WHEN** a wrong code is posted 10 times and then the right code is posted
- **THEN** the right code is refused with 400 and nobody is signed in

### Requirement: An emailed code makes a new account only when sign-up is allowed

For an email with no account the sign-in email SHALL be sent only when `auth.allowSignup` is true and, when `auth.requireEmailDomainVerification` is true, only when the email's domain passes the mail record check. The account SHALL be made when the code is used. A disabled account SHALL be refused. A `callbackUrl` outside the server's own origins, or one that carries an untrusted `redirect_uri`, SHALL be refused with 403.

#### Scenario: a callback on another site

- **WHEN** a sign-in is posted with `callbackUrl` `https://evil.example/magic-link`
- **THEN** the answer is 403 and no email is sent

#### Scenario: an untrusted redirect inside the callback

- **WHEN** a sign-in is posted with `callbackUrl` `/magic-link?redirect_uri=https://evil.example`
- **THEN** the answer is 403

### Requirement: A browser session lives in cookies and can hold several accounts

A browser sign-in SHALL set the cookies `notesgraph_session`, `notesgraph_csrf_token` and `notesgraph_user_id`. A session SHALL last `auth.session.ttl` (default 15 days) and SHALL be extended to a full period by a request that arrives with less than `auth.session.ttr` (default 7 days) left. One session SHALL hold several signed-in accounts; `notesgraph_user_id` picks the one a request acts as, and the last one signed in is the default.

#### Scenario: a second account in the same browser

- **WHEN** a second user signs in from a browser where a first user is signed in
- **THEN** `GET /api/auth/session` returns the second user, and returns the first user when the first sign-in's cookies are sent

#### Scenario: a session with one hour left

- **WHEN** a request arrives with a session cookie whose session expires in 1 hour
- **THEN** the response sets a new `notesgraph_session` cookie

### Requirement: Signing out ends the session and a cookie sign-out needs the CSRF header

`POST /api/auth/sign-out` SHALL sign out every account in the session, or only the account named by the `user_id` query. A request signed in by cookie SHALL carry the header `x-notesgraph-csrf-token` equal to the `notesgraph_csrf_token` cookie, or it is refused with 403 and the session stays. A request signed in by a session token SHALL need no CSRF header and SHALL sign out only its own account.

#### Scenario: no CSRF header

- **WHEN** a cookie session posts to `/api/auth/sign-out` without `x-notesgraph-csrf-token`
- **THEN** the answer is 403 and `GET /api/auth/session` still returns the user

#### Scenario: one account of two

- **WHEN** two accounts are signed in and `/api/auth/sign-out?user_id=<second user>` is posted
- **THEN** `GET /api/auth/session` returns the first user

### Requirement: A native app trades its sign-in for a short-lived session token

A sign-in sent with the header `x-notesgraph-client-kind: native`, and with no `origin` header or an app's own local origin, SHALL set no cookies and SHALL answer an `exchangeCode` that works once for 60 seconds. `POST /api/auth/native/exchange` SHALL trade it for a session token valid for 15 minutes. `POST /api/auth/native/refresh` with a token as `Authorization: Bearer`, expired or not, SHALL answer a new token while the session is alive and SHALL extend that session as a cookie request does.

#### Scenario: a native sign-in

- **WHEN** a password sign-in is sent with `x-notesgraph-client-kind: native`
- **THEN** the answer has an `exchangeCode`, clears the auth cookies, and the exchange answers a `token` and an `expiresAt`

#### Scenario: the same header from a browser origin

- **WHEN** the sign-in also carries a browser `origin` header
- **THEN** the answer has no `exchangeCode`

#### Scenario: an app used for longer than one session period

- **WHEN** a token is refreshed while its session has 2 days left of 15
- **THEN** the session's expiry moves to more than 14 days from now

#### Scenario: a token whose session was signed out

- **WHEN** a token is refreshed after its session was deleted
- **THEN** the refresh is refused

### Requirement: A client and a proxy can ask whether a request is signed in

`GET /api/auth/session` SHALL answer 200 with `{ user }` for anyone, with `Cache-Control: no-store`, and `user` is absent when nobody is signed in. It SHALL answer 401 when the request carries a session token of this server whose only fault is that it has expired, so that the app refreshes it. `GET /api/auth/check` SHALL answer 204 with no body to a signed-in request and 401 otherwise.

#### Scenario: an expired token

- **WHEN** `GET /api/auth/session` is sent with an expired session token
- **THEN** the answer is 401

#### Scenario: a forged token

- **WHEN** `GET /api/auth/session` is sent with a token signed by another key
- **THEN** the answer is 200 with no user

### Requirement: Every endpoint needs a signed-in user unless it is public

A request to an endpoint that is not public SHALL be refused with 401, name `AUTHENTICATION_REQUIRED` and the message "You must sign in first to access this resource." unless it carries a session cookie, a session token, a session id as a bearer token, or a personal access token. When a request carries both a bearer session token and a session cookie the bearer token SHALL win. A session token SHALL stop working when its session is signed out.

#### Scenario: nobody signed in

- **WHEN** a private endpoint is requested with no credentials
- **THEN** the answer is 401 with the type `AUTHENTICATION_REQUIRED`

#### Scenario: a token and a cookie of two users

- **WHEN** a request carries one user's session cookie and another user's bearer session token
- **THEN** it acts as the user of the bearer token

### Requirement: A workspace role decides what a member may do in the workspace

A workspace member SHALL hold one role. A collaborator SHALL be allowed to read and sync the workspace, create notes, see the members, read the settings, and read, list and write blobs. An admin SHALL also be allowed to manage members, change settings and manage properties. The owner SHALL also be allowed to delete the workspace, manage admins, transfer ownership and manage payment. An invitation that is not yet accepted SHALL give no role.

#### Scenario: an action above the role

- **WHEN** a user with no role in a workspace calls `publishDoc` for a note `doc2` in it
- **THEN** the call fails with "You do not have permission to perform Doc.Publish action on doc doc2."

### Requirement: A note role decides what a person may do with a note

Each note SHALL give a person the highest of: owner for the workspace owner, manager for a workspace admin, the role granted to them on the note, and, for a member with no grant, the note's default role for members. A reader SHALL read and duplicate; a commenter SHALL also comment; an editor SHALL also edit, trash, restore and delete; a manager SHALL also publish and manage the note's people; the owner SHALL also transfer ownership. A person who is not a member SHALL get at most editor.

#### Scenario: a reader comments

- **WHEN** a user whose role on a note is reader calls `createComment` on it
- **THEN** the call fails for lack of `Doc.Comments.Create`

#### Scenario: a commenter comments

- **WHEN** a user whose role on a note is commenter calls `createComment` on it
- **THEN** the comment is created

### Requirement: A read-only workspace refuses new content but allows clean-up

While a workspace is read-only, the server SHALL refuse creating notes, editing, duplicating and publishing notes, creating, editing and resolving comments, writing blobs, and changing workspace settings and properties, whatever the person's role. It SHALL still allow reading, trashing and deleting notes and transferring ownership. It SHALL also refuse accepting an invitation, with a space access denied error.

#### Scenario: the owner in a read-only workspace

- **WHEN** a workspace is read-only and its owner's permissions on a note are read
- **THEN** `Doc.Update`, `Doc.Publish`, `Doc.Duplicate`, `Doc.Comments.Create`, `Doc.Comments.Update` and `Doc.Comments.Resolve` are false, and `Doc.Read`, `Doc.Delete`, `Doc.Trash` and `Doc.TransferOwner` are true

#### Scenario: an invitation waits until the workspace recovers

- **WHEN** a pending invitation is accepted while the workspace is read-only, and again after blobs are deleted
- **THEN** the first try fails and the invitation stays pending, and the second makes the member accepted

### Requirement: Members are invited by email

`inviteMembers` SHALL need `Workspace.Users.Manage`, take at most 512 emails, and answer an `inviteId` or an `error` for each. It SHALL make an unregistered account for an unknown email, add the person as pending, and queue a `notification.sendInvitation` job. `acceptInviteById` SHALL make the member accepted. On a cloud deployment an invitation past the seat limit SHALL fail for that email; a team workspace SHALL put invitees in a waiting-for-seat state instead.

#### Scenario: an invitation and its acceptance

- **WHEN** an owner invites an email and the invitee accepts by the invite id
- **THEN** `getInviteInfo` shows the status pending before and accepted after, and the queued job names the owner as inviter

#### Scenario: a person who is already a member

- **WHEN** an email of a person already in the workspace is invited
- **THEN** that email's result holds an error and the other emails are still invited

### Requirement: An invite link lets people ask to join, and a manager approves them

`createInviteLink` SHALL need `Workspace.Users.Manage` and SHALL answer a link of the form `/invite/<id>` that expires after 1 day, 3 days, 1 week or 1 month; a workspace has one link at a time and `revokeInviteLink` ends it. A signed-in person who accepts by the link SHALL be added as a collaborator under review, and the owner and admins SHALL be sent a review request. `approveMember` SHALL accept the person and `revokeMember` SHALL decline them; each notifies the person.

#### Scenario: joining by link

- **WHEN** a new user accepts an invite link made with the one-day expiry
- **THEN** a `notification.sendInvitationReviewRequest` job is queued with the owner as reviewer

#### Scenario: a link used without signing in

- **WHEN** `acceptInviteById` is called with a link's id and nobody is signed in
- **THEN** the call fails with the authentication required error

### Requirement: New accounts and workspaces named like links cannot invite or share

When `auth.newAccountShareActionDelay` is above 0, a user whose account is younger than that many seconds SHALL be refused `inviteMembers`, `createInviteLink` and `publishDoc` with "This feature is temporarily unavailable for you."; the default 0 turns this off. A workspace whose name holds a link or a bare domain SHALL be refused `inviteMembers` and `createInviteLink` with "Workspace names containing links or domains cannot be used to invite members."

#### Scenario: a workspace name with a domain

- **WHEN** a workspace is named `Join spam.example now`
- **THEN** its name counts as holding a domain, while `Contact user@spam.example` does not

#### Scenario: the delay is off

- **WHEN** the delay is 0 and the account was made a moment ago
- **THEN** the account may invite and share

### Requirement: Members leave, are removed and change role

`leaveWorkspace` SHALL remove the caller from the workspace and SHALL refuse the owner. `revokeMember` SHALL remove another member, SHALL refuse the caller's own id, and SHALL need `Workspace.Administrators.Manage` when the member is an admin and `Workspace.Users.Manage` otherwise. `grantMember` SHALL transfer ownership when the new role is owner, which needs `Workspace.TransferOwner`; any other role change SHALL work only in a team workspace.

#### Scenario: the owner leaves

- **WHEN** the owner calls `leaveWorkspace`
- **THEN** the call fails and the owner stays

#### Scenario: a member leaves

- **WHEN** a collaborator calls `leaveWorkspace`
- **THEN** the collaborator is no longer in the workspace's members

### Requirement: A note is shared with anyone who has the link

`publishDoc` SHALL need `Doc.Publish` and SHALL make a note public in the mode `Page` or `Edgeless`, with the `publicRole` reader (the default) or commenter; any other role SHALL be refused. `revokePublicDoc` SHALL make it private again and fails with "Doc is not public." for a note that is not public. A workspace with `enableSharing` off SHALL allow neither publishing nor reading by people outside it.

#### Scenario: publish and revoke

- **WHEN** an owner publishes the note `doc1` and later revokes it
- **THEN** `publicDocs` lists `{ id: 'doc1', mode: 'Page' }` after publishing and nothing after revoking

#### Scenario: sharing is off

- **WHEN** a workspace has sharing disabled and a note in it is public
- **THEN** a person outside the workspace is denied `Doc.Read` on it, and its members are denied `Doc.Publish`

### Requirement: A public note is read without signing in

`GET /api/workspaces/<id>/public-docs/<docId>` SHALL answer a public note's content to anyone, with the headers `publish-mode` (`page` or `edgeless`), `etag` and `cache-control: private, no-cache, must-revalidate`; a `HEAD` on it SHALL answer `publish-mode` and `public-role` (`commenter` or `external`). `GET` on that path plus `/root-doc` SHALL answer a copy of the workspace's root document that lists only that note. The root document itself SHALL NOT be readable without membership.

#### Scenario: a signed-out visitor

- **WHEN** a signed-out visitor requests the root document of a workspace with the public note `doc1`
- **THEN** `/api/workspaces/<id>/docs/<id>` answers 403 and `/api/workspaces/<id>/public-docs/doc1/root-doc` answers 200 with a document that lists only `doc1`

### Requirement: A note is shared with named people

`grantDocUserRoles` SHALL give a list of users one role on a note, `updateDocUserRole` SHALL change one user's role, `revokeDocUserRoles` SHALL remove it, and `updateDocDefaultRole` SHALL set the role that workspace members get by default; each SHALL need `Doc.Users.Manage`. Setting a user's role to owner SHALL transfer the note's ownership and need `Doc.TransferOwner`. The default role SHALL NOT be owner. `grantedUsersList` SHALL list the grants to a person with `Doc.Users.Read`.

#### Scenario: owner as the default role

- **WHEN** `updateDocDefaultRole` is called with the role owner
- **THEN** the call fails and the default role is unchanged

### Requirement: Members comment on a note

`createComment` and `createReply` SHALL need `Doc.Comments.Create`; updating, resolving and deleting SHALL need the matching `Doc.Comments` action, except that the author of a comment or reply may always do them to their own. `workspace.comments` SHALL list a note's comments with their replies to a person with `Doc.Comments.Read`.

#### Scenario: a commenter resolves their own comment

- **WHEN** a commenter resolves a comment they wrote
- **THEN** the comment is resolved, while a reader who tries is refused

#### Scenario: a comment that does not exist

- **WHEN** `updateComment` is called with an unknown id
- **THEN** the call fails with the comment not found error

### Requirement: People are told about comments on their notes and threads

A signed-in person's comment or reply SHALL queue a `notification.sendComment` job, marked as a mention, for each mentioned user who may read the note's comments. It SHALL queue one, not marked as a mention, for the note's owner and, on a reply, for the comment's author and everyone who replied to it. The sender SHALL get none, and a mentioned user SHALL get only the mention.

#### Scenario: a mention of a person who cannot read the note

- **WHEN** a comment mentions a user who has no access to the note
- **THEN** no notification is queued for that user

#### Scenario: a reply in a thread

- **WHEN** a member replies to another member's comment on a note owned by a third
- **THEN** a notification is queued for the comment's author and for the note's owner, and none for the replier

### Requirement: A visitor comments on a public note without an account

When a note is shared with the public role commenter, `createAnonymousComment` SHALL add a comment without a sign-in, shown as written by the shared user named "Anonymous", and SHALL refuse content over 100,000 characters of JSON. `publicDocComments` SHALL list a public note's comments without a sign-in. Both SHALL be refused for a note whose link does not give that right. No notification is sent for an anonymous comment.

#### Scenario: a link that only allows reading

- **WHEN** `createAnonymousComment` is called for a note published with the public role reader
- **THEN** the call fails for lack of `Doc.Comments.Create`

### Requirement: A file can be attached to a comment

`uploadCommentAttachment` SHALL need `Doc.Comments.Create` on the note, SHALL refuse a file over 10 MiB with "You have exceeded the comment attachment size quota.", and SHALL answer a URL of the form `/api/workspaces/<workspaceId>/docs/<docId>/comment-attachments/<key>`. A `GET` on that URL SHALL serve the file, or redirect to it, to a person with `Doc.Read` on the note.

#### Scenario: a file of 10 MiB and one byte

- **WHEN** a file of 10 * 1024 * 1024 + 1 bytes is uploaded
- **THEN** the upload fails with "You have exceeded the comment attachment size quota."

#### Scenario: a person without access

- **WHEN** a user with no role in the workspace uploads an attachment
- **THEN** the upload fails with "You do not have permission to perform Doc.Comments.Create action on doc"

### Requirement: Comment changes reach open clients

Every create, update, resolve and delete of a comment or reply SHALL publish the realtime topic `comment.changed` for that workspace and note. A client SHALL be allowed to subscribe to the topic, and to ask for the changes since a cursor with the realtime request `comment.changes.get`, only with `Doc.Comments.Read` on the note.

#### Scenario: changes since a cursor

- **WHEN** a client asks for `comment.changes.get` with the cursor of its last read
- **THEN** it gets the comments and replies created, updated or deleted since then, each with its action, and a new cursor

### Requirement: A workspace is connected to a Google Workspace directory

When `directory.google.enabled` is true with a client id and secret, a person with `Workspace.Users.Manage` SHALL start a Google sign-in with `connectDirectoryAccount` or `POST /api/directory/oauth/preflight`, which answer the URL to open. `GET /api/directory/oauth/callback` SHALL store the account and its domain for the workspace, and SHALL fail when Google reports no domain. The sign-in state SHALL last 3 hours. `disconnectDirectoryAccount` SHALL remove the account and its sync scopes.

#### Scenario: a provider that is not configured

- **WHEN** `connectDirectoryAccount` is called while Google directory sync is not enabled
- **THEN** the call fails with the unknown provider error

#### Scenario: a callback after the state has gone

- **WHEN** the callback arrives with a `state` that is no longer stored
- **THEN** it fails with the state expired error

### Requirement: A Google group or org unit is synced into a project's members

`createDirectorySyncScope` SHALL tie a Google group or org unit to a project and sync it at once; every active scope SHALL be synced every 30 minutes, and on `syncDirectoryScopeNow`. A sync SHALL add each directory user as an accepted collaborator of the workspace, making an unregistered account when needed, and as a member of the project. A user missing in 2 syncs in a row SHALL be removed from the project and the workspace, except the workspace owner and the person who connected the account.

#### Scenario: a user leaves the group

- **WHEN** a synced user is missing from the group in one sync and still missing in the next
- **THEN** the user stays after the first sync and is removed from the project and the workspace after the second

#### Scenario: a scope is deleted

- **WHEN** `deleteDirectorySyncScope` is called
- **THEN** the scope's synced users are removed from the project and stay members of the workspace
