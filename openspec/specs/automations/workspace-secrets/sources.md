# workspace-secrets: sources

## Code

- `packages/backend/server/src/core/secrets/resolver.ts`: the `secrets` field and the three mutations, the name rule, the value limit, who may call them.
- `packages/backend/server/src/core/secrets/index.ts`: the module.
- `packages/backend/server/src/models/workspace-secret.ts`: storing a value encrypted, listing without values, reading a value for the server, rename and delete.
- `packages/backend/server/schema.prisma`: the `WorkspaceSecret` table, unique on workspace and name, deleted with its workspace.
- `packages/backend/server/src/base/throttler/config.ts`: the `strict` throttler's default limit.
- `packages/backend/server/src/plugins/registry/jobs.ts`: reading the secrets an automation job names when the job is claimed.
- `packages/backend/server/src/plugins/registry/releases/service.ts`: reading `GITHUB_TOKEN` for releases, ahead of the server's own token; a blank or unreadable secret counts as none.
- `packages/backend/server/src/plugins/registry/library/service.ts`: imports from GitHub into the library use the same token.
- `packages/backend/server/src/core/permission/types.ts`: which roles hold `Workspace.Settings.Read` and `Workspace.Settings.Update`.
- `packages/backend/server/src/plugins/copilot/mcp/slack.ts`: the `SLACK_TOKEN` name and the message when it is missing.
- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: the Slack search tool reading `SLACK_TOKEN`.
- `packages/common/graphql/src/graphql/workspace-secrets/set.gql`: the app's set mutation; `list.gql`, `rename.gql` and `delete.gql` sit beside it.
- `packages/frontend/core/src/components/secrets/index.tsx`: the Secrets page's list and form.
- `packages/frontend/core/src/desktop/pages/workspace/secrets/index.tsx`: the page at `/secrets`.
- `packages/frontend/core/src/desktop/workbench-router.ts`: the `/secrets` route.

## Tests

- `packages/backend/server/src/__tests__/e2e/workspace/secrets.spec.ts`: an owner adds, lists, renames and deletes; bad names and a new secret with no value; a plain member is refused.
- `packages/backend/server/src/__tests__/models/workspace-secret.spec.ts`: values encrypted and never listed, replacing a value or only a description, rename and delete, secrets kept per workspace.
- `packages/backend/server/src/plugins/registry/releases/__tests__/service.spec.ts`: releases with no token, and the server's token standing in for a missing secret.

## Related specs

- `runners/runner-protocol`: a claimed automation job carries the secrets it names; `NOTESGRAPH_TOKEN` and `NOTESGRAPH_WORKSPACE` are set by the server.
- `automations/automations`: the list of secret names an automation asks for.
- `platform/release-and-deploy`: releases, which use `GITHUB_TOKEN`.
- `agents/skill-library`: imports from GitHub, which use `GITHUB_TOKEN`.
- `mcp/mcp-read-and-search`: the Slack search tool, which uses `SLACK_TOKEN`.
- `inherited/accounts-workspaces-sharing`: workspace roles and what each may do.

## Requirements with no test

- Secrets are listed without their values: a collaborator reading the list. An owner's list without values is tested.
- Only owners and admins change secrets: the throttler. A plain member being refused is tested.
- A secret's name is a valid environment variable name: the 128 character limit, and the rule on a new name in a rename.
- Setting a secret adds it or replaces its value: the 64 KB limit.
- Setting without a value changes only the description: a description left out, an empty one, and an empty value.
- A secret can be renamed: an unknown name, a name that is taken and a new name of the wrong form.
- A secret can be deleted: that deleting a workspace deletes its secrets.
- Two secret names are read by the server itself: the Slack part, the library's use of the token, a secret winning over the server's token, and a blank or unreadable secret.
- The app has a Secrets page.

## Open questions

- A comment in `resolver.ts` says secret names double as environment variable names for agent runs. Only automation jobs are handed secrets; agent runs get none.
- A secret can be named `NOTESGRAPH_TOKEN` or `NOTESGRAPH_WORKSPACE`. An automation run that names it gets the server's own value instead, with no warning when the secret is saved.
- The value limit counts characters, not bytes, though the message says 64 KB.
- `renameWorkspaceSecret` does not check the old name's form, and renaming a secret does not change the automations that name it; they then find it unset.
- The permission checks allow a local workspace, though the page shows no secrets for one.
