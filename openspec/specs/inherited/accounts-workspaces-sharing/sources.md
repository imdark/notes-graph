# accounts-workspaces-sharing: sources

## Code

- `packages/backend/server/src/core/auth/controller.ts`: the `/api/auth` endpoints: sign-in, emailed code, sign-out, native exchange and refresh, `session` and `check`.
- `packages/backend/server/src/core/auth/magic-link.ts`: `MagicLinkAuthService`: sends and checks the emailed code, the sign-up rules and the callback URL checks.
- `packages/backend/server/src/models/magic-link-otp.ts`: `MAX_OTP_ATTEMPTS` and `OTP_TTL_IN_SEC`: 10 attempts and 30 minutes.
- `packages/backend/server/src/core/auth/session-issuer.ts`: `SessionIssuer.issue`: cookies for a browser, an exchange code for a native app.
- `packages/backend/server/src/core/auth/native-exchange.ts`: `SessionExchangeService`: the 60 second exchange code and the refresh.
- `packages/backend/server/src/core/auth/jwt-session.ts`: `JwtSessionService`: the 15 minute session token, `isExpired` and `refresh`.
- `packages/backend/server/src/core/auth/input.ts`: the cookie names, the `x-notesgraph-client-kind` header and the origins a native client may send.
- `packages/backend/server/src/core/auth/guard.ts`: `AuthGuard`: which credentials a request may carry and their order.
- `packages/backend/server/src/core/auth/service.ts`: `AuthService`: sessions, cookies, sign-out.
- `packages/backend/server/src/models/session.ts`: `refreshUserSessionIfNeeded`: when a session is extended.
- `packages/backend/server/src/core/auth/config.ts`: the `auth.*` config keys and their defaults.
- `packages/backend/server/src/core/permission/types.ts`: `RoleActionsMap`: the actions of each workspace and note role.
- `packages/backend/native/src/permission/actions.rs`: the same role tables as evaluated, and `is_readonly_restricted_action`.
- `packages/backend/native/src/permission/candidates.rs`: `doc_candidates` and `active_workspace_role`: where a person's role on a note comes from, the editor cap for non-members, sharing off.
- `packages/backend/server/src/core/permission/policy.ts`: `WorkspacePolicyService.getWorkspaceState`: the read-only state used by the member resolver.
- `packages/backend/server/src/core/workspaces/resolvers/member.ts`: `WorkspaceMemberResolver`: invitations, invite links, approval, removal, leaving, role changes.
- `packages/backend/server/src/core/workspaces/abuse.ts`: `canUserExecuteLimitedActions` and `containsUrlOrDomain`.
- `packages/backend/server/src/core/workspaces/service.ts`: `WorkspaceService`: the invitation and review notifications.
- `packages/backend/server/src/core/workspaces/resolvers/doc.ts`: `publishDoc`, `revokePublicDoc` and the note grant mutations.
- `packages/backend/server/src/core/workspaces/controller.ts`: the public note endpoints and the comment attachment endpoint.
- `packages/backend/server/src/core/workspaces/types.ts`: `WorkspaceInviteLinkExpireTime` and `UpdateWorkspaceInput` (`enableSharing`).
- `packages/backend/server/src/core/comment/resolver.ts`: `CommentResolver`: comments, replies, anonymous comments, attachments and notifications.
- `packages/backend/server/src/core/comment/realtime.ts`: the `comment.changed` topic and the `comment.changes.get` request.
- `packages/backend/server/src/core/storage/wrappers/comment-attachment.ts`: `CommentAttachmentStorage`: where an attachment is stored and its URL.
- `packages/backend/server/src/plugins/directory/controller.ts`: the `/api/directory/oauth` endpoints.
- `packages/backend/server/src/plugins/directory/resolver.ts`: the directory GraphQL fields and mutations and their permission checks.
- `packages/backend/server/src/plugins/directory/service.ts`: `DirectoryService.syncScope`: the sync and the 2 missed syncs rule.
- `packages/backend/server/src/plugins/directory/cron.ts`: the 30 minute poll.
- `packages/backend/server/src/plugins/directory/oauth.ts`: the 3 hour sign-in state.
- `packages/backend/server/src/plugins/directory/config.ts`: the `directory.google` config key.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/integration/google-workspace/setting-panel.tsx`: the settings panel that calls the directory mutations.

## Tests

- `packages/backend/server/src/__tests__/auth/controller.spec.ts`: sign-in, emailed code, sign-out, several accounts, native exchange, the expired token answer.
- `packages/backend/server/src/__tests__/auth/guard.spec.ts`: the credentials a request may carry, session refresh.
- `packages/backend/server/src/__tests__/auth/jwt-session.spec.ts`: session token signing, refresh and the sliding session.
- `packages/backend/server/src/core/permission/__tests__/doc.spec.ts`: note permissions, sharing off, read-only.
- `packages/backend/server/src/core/permission/__tests__/workspace.spec.ts`: workspace permissions, sharing off, read-only.
- `packages/backend/server/src/core/permission/__tests__/actions.spec.ts`: the role tables in the server and the native code agree.
- `packages/backend/server/src/core/permission/__tests__/policy.spec.ts`: the read-only state.
- `packages/backend/server/src/__tests__/e2e/workspace/member.spec.ts`: invitations, links, approval, leaving, read-only.
- `packages/backend/server/src/__tests__/e2e/workspace/team.spec.ts`: seats in a team workspace.
- `packages/backend/server/src/core/workspaces/__tests__/abuse.spec.ts`: account age and workspace names.
- `packages/backend/server/src/__tests__/workspace.e2e.ts`: publishing, the public root document.
- `packages/backend/server/src/__tests__/e2e/comment/resolver.spec.ts`: comments, replies, notifications, attachments.
- `packages/backend/server/src/core/comment/__tests__/service.spec.ts`: comment storage and the change list.
- `packages/backend/server/src/__tests__/e2e/workspace/controller.spec.ts`: serving a comment attachment.
- `packages/backend/server/src/core/storage/__tests__/comment-attachment.spec.ts`: comment attachment storage.

## Related specs

- `platform/access-tokens`: personal access tokens, one of the credentials a request may carry.
- `inherited/blob-storage-and-quota`: plans, seats, and when a workspace becomes read-only.
- `inherited/admin-and-billing`: the emails that sign-in and invitations send, team plans, the admin panel's user management.
- `inherited/local-first-sync`: the document endpoints and the sync permissions.
- `notes/projects-and-boards`: projects, whose members the directory sync adds and removes.
- `mcp/mcp-comments`: comments made through MCP tools.
- `apps/android-app`: the app that uses the native sign-in exchange.
- `apps/desktop-app`: the app that signs in with a one-time open-app code.

## Requirements with no test

- An emailed code makes a new account only when sign-up is allowed: the disabled account and the domain record check at send time (the preflight answer for both is tested).
- A browser session lives in cookies and can hold several accounts: the 15 day and 7 day defaults.
- A native app trades its sign-in for a short-lived session token: the 60 second life of the exchange code.
- A client and a proxy can ask whether a request is signed in: `GET /api/auth/check`.
- Members are invited by email: the 512 email limit, and the per-email error for a person who is already a member.
- An invite link lets people ask to join, and a manager approves them: the expiries other than one day, one link at a time, `revokeInviteLink`, and a link used without signing in.
- New accounts and workspaces named like links cannot invite or share: the refusals themselves (only the two checks are tested).
- Members leave, are removed and change role: the owner leaving, revoking yourself, the admin rule, `grantMember`.
- A note is shared with anyone who has the link: the commenter public role and the refusal of other roles.
- A public note is read without signing in: the `HEAD` request and the response headers.
- A note is shared with named people.
- People are told about comments on their notes and threads: the mentioned user who cannot read the note.
- A visitor comments on a public note without an account.
- Comment changes reach open clients: the realtime topic and request (the GraphQL `commentChanges` list is tested).
- A workspace is connected to a Google Workspace directory.
- A Google group or org unit is synced into a project's members.

## Open questions

- When a person with a pending email invitation accepts by invite link, the server accepts the invitation and then also runs the link path, which sends a review request for a member who is already accepted.
- The directory sync has no tests, and nothing marks a scope or account as failed after repeated errors: a failing scope is retried every 30 minutes with its last error stored.
- A user who misses 2 syncs of one scope is removed from the whole workspace, also when the person was a member before the directory was connected or is still in another synced scope. Whether removal should be limited to members the sync itself added is undecided.
- The config key `auth.requireEmailVerification` says "not implemented" in its own description; no behaviour is specified for it.
- An anonymous comment is stored under one shared user made on first use, and anonymous comments have no attachment or mention path. Whether a visitor should be told apart from another is undecided.
- Sign-in through an OAuth provider (`/api/oauth`), the desktop open-app code, `POST /api/auth/preflight`, `GET /api/auth/methods`, the `client_nonce` that ties an emailed code to the client that asked for it, and the password and email change mutations exist and are not specified at this depth.
- `workspace.public` is still a field that `updateWorkspace` can set; a public workspace gives outsiders the external workspace role when sharing is on. Whether whole-workspace publishing is still a feature is unclear.
