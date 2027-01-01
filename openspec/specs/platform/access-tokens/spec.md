# access-tokens Specification

## Purpose

A personal access token lets a program act as one user without that user's browser session: an MCP client, an agent runner, a script. This spec covers how a token is made, stored, listed and revoked, how the server recognises one on a request, and what a token sign-in may and may not do compared with a session. A token carries a name, an owner and an optional expiry, and it acts with its owner's permissions. Only a token the server made for a run is held to less: its name says which run, and what it may do to runs, secrets and credentials is granted one action at a time.

## Requirements

### Requirement: Making a token

The GraphQL mutation `generateUserAccessToken` SHALL take `input` with a `name` (required string) and an optional `expiresAt` date, create a token owned by the signed-in user, and return `id`, `name`, `createdAt`, `expiresAt` and `token`. The `token` value SHALL be `ut_` followed by 32 random bytes written in URL-safe base64. This answer is the only place the server gives the value.

#### Scenario: a token with no expiry

- **WHEN** a token named `test` is created for a user with no expiry
- **THEN** the answer holds a `token` that starts with `ut_` and an `expiresAt` of null

#### Scenario: a token with an expiry

- **WHEN** a token named `test` is created with an expiry 30 days ahead
- **THEN** the answer's `expiresAt` is that date

### Requirement: Only a hash is stored

The server MUST store the SHA-256 hash of a token, written as 64 hex digits, in the `access_tokens` table, and MUST NOT store the value itself.

#### Scenario: the stored row

- **WHEN** a token is created and its row is read from the `access_tokens` table
- **THEN** the row's `token` column differs from the value returned to the caller and matches 64 lowercase hex digits

### Requirement: Lists never hold the token value

A user's `accessTokens` field SHALL list their tokens as `id`, `name`, `createdAt` and `expiresAt` only. The `revealedAccessTokens` field, and the deprecated top-level query of the same name, SHALL list the same tokens with a `token` field that is always the text `[REDACTED]`.

#### Scenario: three tokens listed

- **WHEN** a user with three tokens lists them
- **THEN** the list has three entries and none has a `token` field

#### Scenario: the revealed list

- **WHEN** the same user lists their tokens through the revealed list
- **THEN** every entry's `token` is `[REDACTED]`

### Requirement: Only the owner lists a user's tokens

The `accessTokens` and `revealedAccessTokens` fields of a user MUST be refused with an action-forbidden error unless the caller is signed in as that same user.

#### Scenario: another user's tokens

- **WHEN** a signed-in user asks for the `accessTokens` field of a different user
- **THEN** the request fails with an action-forbidden error and no token is listed

### Requirement: Revoking a token

The GraphQL mutation `revokeUserAccessToken` SHALL take a token `id`, delete that token only when the signed-in user owns it, and answer `true`. It SHALL answer `true` as well when no token of that user has the id. A revoked token MUST stop signing requests in at once.

#### Scenario: revoking a listed token

- **WHEN** a user revokes the one token they have
- **THEN** their token list is empty

#### Scenario: an id the caller does not own

- **WHEN** a user calls `revokeUserAccessToken` with the id of another user's token
- **THEN** the answer is `true` and the other user's token still works

### Requirement: Signing a request with a token

A request that carries the header `Authorization: Bearer <token>` with a valid token SHALL be treated as signed in as the token's owner by the sign-in check in front of every endpoint that needs a signed-in user. The word `Bearer` is matched without regard to case. A request with no valid sign-in to such an endpoint MUST be refused with HTTP 401 and the message "You must sign in first to access this resource."

#### Scenario: a private endpoint

- **WHEN** `GET /private` is sent with `Authorization: Bearer <token>` for a token named `test` owned by a user
- **THEN** the answer is HTTP 200 and names that user

#### Scenario: no sign-in

- **WHEN** `GET /private` is sent with no cookie and no bearer value
- **THEN** the answer is HTTP 401

### Requirement: Expired tokens are refused

A token whose `expiresAt` is at or before the current time MUST NOT sign a request in. A token whose `expiresAt` is null SHALL never expire. An expired token is not deleted: it stays in its owner's list until revoked.

#### Scenario: a token that expired one second ago

- **WHEN** a token is created with an expiry one second in the past and is then looked up by its value
- **THEN** no token is found

### Requirement: A bearer value replaces the session cookie

When a request carries a bearer value, the server SHALL decide the sign-in from that value alone: a value shaped like a signed session token (three dot-separated parts) is checked only as one; any other value is tried as a session id and then as an access token. The session cookie SHALL be read only when the request has no bearer value, or when, on a public endpoint, a value shaped like a signed session token is not valid.

#### Scenario: a bad bearer value beside a good cookie

- **WHEN** a request to an endpoint that needs sign-in carries a valid session cookie and `Authorization: Bearer ut_unknown`
- **THEN** the answer is HTTP 401

#### Scenario: a public endpoint with a bad signed session token

- **WHEN** `GET /public` is sent with a valid session cookie and `Authorization: Bearer invalid.jwt.token`
- **THEN** the answer is HTTP 200 and names the cookie's user

### Requirement: A socket takes a token only from the Authorization header

A websocket connection SHALL be accepted as the token's owner when its upgrade request carries `Authorization: Bearer <token>` with a valid token. A value in the handshake's `auth` object SHALL be used only when its `tokenType` is `jwt`, and then as a signed session token. A connection with no valid sign-in MUST be refused with an authentication-required error.

#### Scenario: a personal token in the handshake's auth object

- **WHEN** a socket connects with a personal token as `auth.token`, no `tokenType`, no `Authorization` header and no session cookie
- **THEN** the connection is refused

### Requirement: A token of a deleted user stops working

Deleting a user SHALL delete that user's access tokens with it, and a token whose owner cannot be found MUST NOT sign a request in.

#### Scenario: the owner is deleted

- **WHEN** a user who owns a token is deleted and a request is then sent with that token
- **THEN** the request is not signed in

### Requirement: A run's token acts on its own run only

A token the server made for a run SHALL act with its owner's permissions, except that reporting on a run, running it again and stopping it MUST be refused on any run but the token's own. An agent run's own run is the job its token names. An automation run's is the job of kind `automation` that carries its run id. Starting another run is allowed.

#### Scenario: an agent run stops itself and another run

- **WHEN** the token of run `job-1` is used to cancel `job-1`, then `job-2`
- **THEN** the first is handled as any cancel, and the second is refused with "A run may not stop another run."

#### Scenario: an automation run stops an agent's run

- **WHEN** an automation run's token is used to cancel an agent's run
- **THEN** the request is refused with "A run may not stop another run."

### Requirement: Some actions are never a run's

A run's token MUST be refused, on its own run too, with an action-forbidden error worded `A run may not <what it tried>.`, for an action that speaks for a person, hands out a secret's value, or changes what runs are held to.

#### Scenario: a run asks for a job and its secrets

- **WHEN** a run's token is used to claim a job on any device
- **THEN** the request is refused with "A run may not claim jobs, which carry secrets."

#### Scenario: a run speaks for a person

- **WHEN** a run's token is used to answer a run's question, allow a run its tools, answer a plan's step, or move, steer or rate a run
- **THEN** each request is refused

#### Scenario: a run changes secrets or automations

- **WHEN** a run's token is used to set, rename or delete a secret, or to create, change, deploy or delete an automation
- **THEN** each request is refused

#### Scenario: a run changes the fleet

- **WHEN** a run's token is used to change devices, the push policy, agent routes, the agent budget, the monitoring agent or the deploy repositories
- **THEN** each request is refused with "A run may not change devices, budgets or routing."

### Requirement: A run's token gets no wider sign-in

A run's token MUST be refused when it creates or revokes an access token, asks for a session or a sign-in code, or asks to change its owner's email or password. A websocket connection with a run's token MUST be refused.

#### Scenario: a run asks for a new token

- **WHEN** a run's token is used for `generateUserAccessToken`
- **THEN** the request is refused with "A run may not create or remove sign-ins."

### Requirement: Only run tokens are held to what a run may do

A session, and a token that is not a run's, a runner's included, SHALL NOT be refused by these rules.

#### Scenario: a person's token

- **WHEN** a token named `my laptop` is used to cancel any run its owner may cancel
- **THEN** the run is cancelled

### Requirement: The names of run tokens are kept

`generateUserAccessToken` MUST refuse a `name` of the form `agent-run:<job id>` or `automation:<automation id>:<run id>` with "That name is kept for the tokens of runs.".

#### Scenario: a name kept for runs

- **WHEN** a user creates a token named `agent-run:job-1`
- **THEN** the request is refused and no token is made

### Requirement: Token requests skip the client version check

When the config key `client.versionControl.enabled` is on, the sign-in check refuses a cookie, session-id or signed-session-token sign-in whose client version is outside `client.versionControl.requiredVersion`. A request signed in with an access token SHALL NOT be checked against the required client version by the sign-in check.

#### Scenario: a script with no client version

- **WHEN** client version control is on and `GET /private` is sent with a valid access token and no `x-notesgraph-version` header
- **THEN** the request is signed in

#### Scenario: a session id with an old client version

- **WHEN** client version control is on with `>=0.25.0` and `GET /private` is sent with a session id as the bearer value and `x-notesgraph-version: 0.24.0`
- **THEN** the answer is HTTP 403 with "Unsupported client with version [0.24.0], required version is [>=0.25.0]."

### Requirement: Token requests are not rate limited on unprotected routes

On a route with no rate limit of its own named, a request signed in with an access token SHALL NOT be rate limited, the same as a request signed in with a session.

#### Scenario: an agent runner's token

- **WHEN** a token named `agent runner` is used for `GET /nonthrottled/default`
- **THEN** the answer carries no rate limit header

### Requirement: Admin-only GraphQL operations refuse a token

A GraphQL operation marked admin-only, such as `appConfig`, `updateAppConfig` and `validateAppConfig`, MUST be refused with an action-forbidden error when the request is signed in with an access token, even one owned by the server's admin. These operations SHALL accept a session sign-in only.

#### Scenario: an admin's token changes server config

- **WHEN** the GraphQL mutation `updateAppConfig` is sent with an access token owned by the server's admin
- **THEN** the request fails with an action-forbidden error

### Requirement: Old plain tokens are hashed on first use

A token stored as its plain value by an earlier version SHALL still sign a request in, subject to the same expiry rule. On that first use the server SHALL replace the stored value with its SHA-256 hash.

#### Scenario: a row that still holds the plain value

- **WHEN** a request carries a token whose row holds the plain value
- **THEN** the request is signed in as the owner and the row then holds the hash

### Requirement: The token list over the realtime channel

The realtime request `user.access-tokens.get`, sent on the socket as `realtime:request` with that name as `op`, SHALL take an empty object as `input` and answer `{ tokens }`, the caller's tokens as `id`, `name`, `createdAt` and `expiresAt`, with dates as ISO strings and `expiresAt` null when there is none. A caller that is not signed in MUST be refused with an authentication-required error. Input with any field in it MUST be refused.

#### Scenario: one token

- **WHEN** a user whose one token is named `Token`, created at 2026-01-01T00:00:00.000Z with no expiry, sends `user.access-tokens.get` with `{}`
- **THEN** the answer is one entry with `name` `Token`, `createdAt` `2026-01-01T00:00:00.000Z` and `expiresAt` null

### Requirement: A change to the token list is announced

After `generateUserAccessToken` or `revokeUserAccessToken` runs, the server SHALL publish the realtime topic `user.access-tokens.changed` to that user's own subscribers, as `{changed: true, reason}` with the reason `access-token-created` or `access-token-revoked`. The message SHALL carry no token data.

#### Scenario: the topic's audience

- **WHEN** user `u1` subscribes to `user.access-tokens.changed`
- **THEN** the subscription is placed in the room `user:u1:access-tokens`

### Requirement: The app does not keep a new token's value

The app SHALL read the token list with `user.access-tokens.get`, waiting at most 10 seconds, and read it again whenever `user.access-tokens.changed` arrives. When the app creates a token it SHALL hand the value to the screen that asked and add the token to its kept list without the value.

#### Scenario: a token made in the app

- **WHEN** the app creates a token named `MCP` and the server answers with the value `secret-token`
- **THEN** the caller receives `secret-token` and the kept list's entry for that token has no `token` field

### Requirement: The MCP settings panel manages one token named mcp

The MCP server panel in workspace settings SHALL treat the user's token named `mcp` as its token. With no such token it SHALL offer "Create New", which creates a token named `mcp` with no expiry; with one it SHALL offer "Delete" instead, which revokes it.

#### Scenario: first token

- **WHEN** a user with no `mcp` token presses "Create New"
- **THEN** a token named `mcp` is created and the button becomes "Delete"

#### Scenario: deleting the token

- **WHEN** a user with a `mcp` token presses "Delete"
- **THEN** the token is revoked and the panel offers "Create New"

### Requirement: The MCP panel shows a client config for a new token

Right after creating a token, the MCP server panel SHALL show a JSON client config: under `mcpServers`, an entry `notesgraph_workspace_<workspace id>` with `type: "streamable-http"`, the `url` `<server>/api/workspaces/<workspace id>/mcp`, a `note` naming the workspace, and the header `Authorization: Bearer <token>`. "Copy json" SHALL copy that JSON to the clipboard.

#### Scenario: the config after "Create New"

- **WHEN** a user presses "Create New" and the server answers with a token value
- **THEN** the panel shows the config JSON with that value in its `Authorization` header, and "Copy json" copies it

#### Scenario: deleting the token

- **WHEN** a user with a `mcp` token presses "Delete"
- **THEN** the token is revoked, the config JSON is no longer shown and the panel offers "Create New"

### Requirement: The MCP panel cannot show an older token again

When a `mcp` token exists but the panel did not just create it, the panel SHALL show no config JSON, SHALL show the text "No access token found, please generate one first." and SHALL disable "Copy json", with the hint "The MCP token is shown only once. Delete and recreate it to copy the JSON configuration." The button in the token section SHALL then read "Delete".

#### Scenario: the panel is opened again later

- **WHEN** a user who made a `mcp` token yesterday opens the panel
- **THEN** "Copy json" is disabled, no token value is shown, and the token section offers "Delete"

### Requirement: The local debug server prints a new token

The command `scripts/debug-local-server.sh token` SHALL sign in to the local debug server as its dev user, call `generateUserAccessToken` with the name `local-<Unix time in seconds>` and no expiry, and print the token value alone. When the server is not up it MUST print "!! the server is down; run: scripts/debug-local-server.sh up" and exit 1.

#### Scenario: the server is down

- **WHEN** `scripts/debug-local-server.sh token` is run with no local server running
- **THEN** it prints the "server is down" message and exits 1 without making a token
