# platform/access-tokens: sources

## Code

- `packages/backend/server/src/core/access-token/resolver.ts`: the GraphQL operations: create, revoke, the deprecated revealed list, and the two token fields on a user.
- `packages/backend/server/src/core/access-token/types.ts`: the GraphQL shapes of a listed token and of one with a `token` field.
- `packages/backend/server/src/core/access-token/index.ts`: the module that registers the resolvers.
- `packages/backend/server/src/models/access-token.ts`: making the value, hashing it, the lists, revoke by id and by name, the lookup with the expiry rule and the hash-on-first-use of old plain rows.
- `packages/backend/server/schema.prisma`: the `access_tokens` table, its unique `token` column and the delete-with-user rule.
- `packages/backend/server/src/core/auth/guard.ts`: the sign-in check: bearer value before cookie, session id before access token, the cookie fallback on a public endpoint, no client version check for a token, the websocket upgrade check, and the check of a run's token against the action of the route.
- `packages/backend/server/src/core/auth/run-permissions.ts`: the table of actions and what a run is granted, the names of run tokens, and the `@RunPermission` mark a route or mutation carries.
- `packages/backend/server/src/base/websocket/adapter.ts`: refuses a socket whose upgrade check fails.
- `packages/backend/server/src/core/auth/service.ts`: turning a bearer value into a token and its owner.
- `packages/backend/server/src/core/auth/input.ts`: reading the bearer value out of the `Authorization` header.
- `packages/backend/server/src/core/auth/jwt-session.ts`: telling a signed session token from other bearer values.
- `packages/backend/server/src/core/auth/session.ts`: the current user of a request: the session's user, else the token's owner.
- `packages/backend/server/src/core/common/admin-guard.ts`: the admin-only guard, which reads the session and never the token.
- `packages/backend/server/src/base/throttler/index.ts`: the rate limit bypass for signed-in and token requests on routes with no limit named.
- `packages/backend/server/src/core/user/realtime.ts`: the `user.access-tokens.get` request and the `user.access-tokens.changed` topic.
- `packages/backend/server/src/core/realtime/gateway.ts`: the `realtime:request` event and the check of a request's input against its declared shape.
- `packages/backend/server/src/core/realtime/publisher.ts`: the `{changed, reason}` shape of a published change.
- `packages/common/realtime/src/index.ts`: the shared types of that request and topic.
- `packages/common/graphql/src/graphql/access-token/create.gql`: the create mutation the app sends.
- `packages/common/graphql/src/graphql/access-token/revoke.gql`: the revoke mutation the app sends.
- `packages/frontend/core/src/modules/cloud/stores/access-token.ts`: the app's calls: realtime list with its 10 second limit, subscribe, create, revoke.
- `packages/frontend/core/src/modules/cloud/services/access-token.ts`: the app's kept token list, which drops the value of a new token.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/integration/mcp-server/setting-panel.tsx`: the MCP server settings panel, the only screen that makes and deletes a token.
- `packages/frontend/i18n/src/resources/en.json`: the hint on the disabled "Copy json" button.
- `scripts/debug-local-server.sh`: the `token` command, which makes a token named `local-<time>` on the local debug server.

## Tests

- `packages/backend/server/src/models/__tests__/access-token.spec.ts`: create with and without expiry, the stored hash, the two lists, revoke, lookup, an expired token.
- `packages/backend/server/src/__tests__/auth/guard.spec.ts`: `GET /private` with a token, with a session id, with signed session tokens, and with nothing; the cookie fallback on `GET /public`; the client version check of a session id and a signed session token.
- `packages/backend/server/src/__tests__/auth/run-permissions.spec.ts`: a run's token on its own and another run, a claim, an approval, a new token, a session and a socket; a person's token on the same; the kept names.
- `packages/backend/server/src/plugins/registry/__tests__/run-permissions.spec.ts`: the table, and that every registry route that changes something carries an action or is listed as open.
- `packages/backend/server/src/__tests__/nestjs/throttler.spec.ts`: no rate limit header for a token on an unprotected route.
- `packages/backend/server/src/core/realtime/__tests__/registry.spec.ts`: the `user.access-tokens.get` answer, the room of `user.access-tokens.changed`, and its publish when a token is created.
- `packages/frontend/core/src/modules/cloud/services/access-token.spec.ts`: the app's kept list holds no value for a new token.
- `packages/backend/server/src/core/queue-dashboard/__tests__/security.spec.ts`: tokens of an admin and of a plain user on `/api/queue`.
- `packages/backend/server/src/__tests__/mocks/access-token.mock.ts`: the test helper that makes token rows.

## Related specs

- `mcp/mcp-server`: the MCP endpoint a token signs in to, and its permission check.
- `runners/runner-protocol`: the tokens a runner signs in with, and the short-lived token a claimed automation job carries (`NOTESGRAPH_TOKEN`) with its expiry.
- `automations/automations`: the token made for one automation run and revoked by name when the run ends.
- `agents/agent-run-lifecycle`: what a token named `automation:<automation id>:<run id>` means when it queues a run.
- `notes/bulk-note-edits`: answering or undoing a proposal is refused for a token sign-in.
- `inherited/accounts-workspaces-sharing`: sessions, signed session tokens and the workspace permissions a token's owner has.
- `inherited/admin-and-billing`: the server admin, the admin-only operations and the queue dashboard at `/api/queue`, which checks admin rights on its own and accepts an admin's token.
- `platform/notes-api`: the REST API scripts call with a token.

## Requirements with no test

- Making a token: the GraphQL mutation is not tested; the tests call the storage layer under it.
- Lists never hold the token value: the GraphQL fields and the deprecated query are not tested; the lists under them are.
- Only the owner lists a user's tokens.
- Revoking a token: the mutation, and the case of an id the caller does not own, are not tested.
- A bearer value replaces the session cookie: the case of a bad access token beside a good cookie is not tested. The cookie fallback on a public endpoint is.
- A socket takes a token only from the Authorization header.
- Some actions are never a run's: the marks on the secrets, automations, library and plan routes are not tested.
- A run's token gets no wider sign-in: revoking a token, the sign-in code, and the email and password mutations are not tested.
- A token of a deleted user stops working.
- Token requests skip the client version check: the check of a session id and a signed session token is tested; a token with version control on is not.
- Admin-only GraphQL operations refuse a token.
- Old plain tokens are hashed on first use.
- The token list over the realtime channel: the refusals (not signed in, input with fields) are not tested.
- A change to the token list is announced: the room and the publish after a create are tested; the publish after a revoke, and the reasons, are not.
- The app does not keep a new token's value: the 10 second limit and the re-read on a change are not tested.
- The MCP settings panel manages one token named mcp.
- The MCP panel shows a client config for a new token.
- The MCP panel cannot show an older token again.
- The local debug server prints a new token.

## Open questions

- A person's token has no scope: it acts with all of its owner's permissions in every workspace. "Scoping" today is the name, the expiry, what a run's token is granted, and a few checks other features make on the sign-in type or the token's name. Is a real scope (workspace, read-only) wanted?
- `generateUserAccessToken` accepts any name (empty, or one already used) and an `expiresAt` in the past, which makes a token that never works. Intended?
- `revokeUserAccessToken` answers `true` and announces a change when no token matched. Should it say that nothing was revoked?
- Expired tokens are never deleted and stay in the list with nothing marking them expired.
- Tokens the server makes for automation runs are created and revoked without the `user.access-tokens.changed` announcement, so an open token list does not refresh for them.
- The MCP panel says "No access token found, please generate one first." when a token exists but its value can no longer be shown. Is that the wanted wording?
- The admin-only guard refuses an admin's token while the queue dashboard accepts one. Which is the rule?
- A personal token works on a socket only in the upgrade request's `Authorization` header, which a browser cannot set. Should the handshake's `auth` object take one too?
- The MCP panel's "Create New" handler revokes a listed `mcp` token before creating one, but the button is shown only when none is listed, so that step runs only when the list is stale. Is a one-press "regenerate" wanted?
- Routes with their own version check (the sign-in routes under `/api/auth`) read the client version header whatever the sign-in type. Should a token request to them be exempt as well?
