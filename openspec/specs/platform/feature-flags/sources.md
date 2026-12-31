# platform/feature-flags: sources

## Code

- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flag list: every flag's key, commit, category, names, default and whether users may switch it.
- `packages/frontend/core/src/modules/feature-flag/types.ts`: the fields a flag entry may have.
- `packages/frontend/core/src/modules/feature-flag/entities/flags.ts`: how a value is decided, the two device-wide storage keys, applying the admin's map.
- `packages/frontend/core/src/modules/feature-flag/services/feature-flag.ts`: the flags service and the page reload when `enable_ai` changes.
- `packages/frontend/core/src/modules/feature-flag/services/admin-overrides.ts`: reading `/api/server/feature-flags` when a workspace opens, and sending a changed map with `updateAppConfig`.
- `packages/frontend/core/src/modules/feature-flag/admin.ts`: registers the admin override service per workspace.
- `packages/frontend/core/src/modules/feature-flag/index.ts`: the module's exports and registration.
- `packages/frontend/core/src/components/feature-flags/index.tsx`: the Feature flags page: rows, badges, the selector, the texts.
- `packages/frontend/core/src/desktop/pages/workspace/feature-flags/index.tsx`: the desktop page at `/feature-flags`.
- `packages/frontend/core/src/mobile/pages/workspace/feature-flags/index.tsx`: the mobile page at `/feature-flags`.
- `packages/frontend/core/src/desktop/workbench-router.ts`: the desktop route.
- `packages/frontend/core/src/mobile/workbench-router.ts`: the mobile route.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/experimental-features/index.tsx`: the Experimental features panel: the disclaimer prompt, kept in local storage under `notesgraph:experimental-features-disclaimer`, and the switches.
- `packages/frontend/core/src/mobile/dialogs/setting/experimental/index.tsx`: the mobile "Experimental Features" list.
- `packages/frontend/core/src/blocksuite/store-extensions/feature-flag/feature-flag-syncer.ts`: copies `blocksuite` flags to the editor when a document loads.
- `packages/frontend/core/src/modules/agents/services/deployments.ts`: deciding whether production has a flag from the deploy record; loading the record.
- `packages/frontend/core/src/components/deployments/production-card.tsx`: the "Flags not in prod" line.
- `packages/frontend/core/src/components/deployments/legacy.tsx`: the older view's "Not in prod yet" line.
- `packages/frontend/core/src/components/deployments/index.tsx`: picks the release view or the older one by `enable_release_screen`.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: the app's read of `GET /api/server/deploy-info`.
- `packages/backend/server/src/base/config/register.ts`: a saved config key replaces the old value whole, so a flag dropped from the map is gone.
- `packages/backend/server/src/core/config/feature-flags.ts`: `GET /api/server/feature-flags`.
- `packages/backend/server/src/core/config/config.ts`: the `flags.featureOverrides` config key, its shape and default.
- `packages/backend/server/src/core/config/resolver.ts`: `updateAppConfig` and the other config operations, admin-only.
- `packages/backend/server/src/core/config/service.ts`: validating, saving and applying a config change on the running server.
- `packages/backend/server/src/core/config/deploy-info.ts`: the deploy record the server reads and serves, with its `featureFlags` map.
- `packages/backend/server/src/core/common/admin-guard.ts`: the admin check, which needs a session.
- `packages/common/graphql/src/graphql/admin/update-config.gql`: the `updateAppConfig` mutation the app sends.
- `scripts/stamp-feature-flags.mjs`: stamps unstamped flags; `--check`.
- `scripts/lib/feature-flags.mjs`: reads flag keys and stamps out of the flag list as text.
- `scripts/prod/deploy-info.mjs`: writes the deploy record, with the flags whose stamp is in the deployed history.

## Tests

- `packages/frontend/core/src/modules/feature-flag/constant.spec.ts`: every flag's commit is 40 hex digits.
- `packages/frontend/core/src/modules/agents/services/deployments.spec.ts`: the in-production check: same commit, other commit or missing key, no record.
- `tests/notesgraph-local/e2e/settings.spec.ts`: the Experimental features panel shows its prompt, then the switches after confirming.
- `packages/backend/server/src/core/config/__tests__/service.spec.ts`: saving a config value and refusing an invalid one, on other keys.

## Related specs

- `platform/release-and-deploy`: the deploy record as a whole, its endpoint, and the Deployments screen that holds the Production card.
- `platform/production-operations`: when the deploy record is written during a deploy.
- `platform/access-tokens`: admin-only operations refuse an access token.
- `inherited/admin-and-billing`: the server's admin, the app config operations in general, and the other `flags` key (`flags.allowGuestDemoWorkspace`).
- `inherited/block-editor`: what the editor flags turn on.
- `mcp/mcp-read-and-search`: the `deploy_info` tool, which answers the record's flags.

## Requirements with no test

- Flags are declared in one list.
- How a flag's value is decided.
- A user's own setting is kept on the device.
- The Experimental features panel: the prompt and the list are tested end to end; which flags are listed, and the disabled switch with the admin text, are not.
- The Experimental Features list on mobile.
- Editor flags follow the app's flags.
- Changing the AI flag reloads the page.
- The server reports what an admin set for everyone.
- Only the server's admin changes the overrides: saving and validating config is tested on other keys; the admin refusal and this key's shape are not.
- The app applies the overrides when a workspace opens.
- The last known overrides hold from the next start.
- The Feature flags page lists every flag.
- An admin sets a flag for everyone from the page.
- The page is read-only for everyone else.
- The page checks the flags against production: the check itself is tested; the page's texts are not.
- The Deployments screen names the flags not in production.
- The older Deployments view names the flags not in production.
- Stamping flags with their commit.
- Checking for unstamped flags.
- A flag in no commit cannot be stamped.
- The deploy record lists the build's flags.

## Open questions

- `GET /api/server/feature-flags` needs no sign-in, while `GET /api/server/deploy-info`, which the same page reads, does. Is the difference meant?
- A flag whose stamped commit is not in the deployed history (a squash or rebase merge changes the hash) is left out of the deploy record, so the app shows it as "Not in prod" for good. The project notes say to merge with a merge commit; nothing checks it.
- The stamp is the oldest commit that added or removed the flag's opening line. A flag removed and added back later gets the first commit, not the one that brought it back.
- The stamp script writes its stamps even when it exits 1 because another flag is not committed yet. Wanted?
- `--check` has no caller: no workflow, hook or script runs it. The flag list test is what catches an unstamped flag.
- The page sends the whole override map it last read. Two admins changing flags at once overwrite each other, and keys of flags that no longer exist stay in the map.
- A user's own setting lives on the device only. It does not follow the account to another device.
- Editor flags are copied when a document loads. A change made while a document is open reaches the editor only on the next load.
- The app applies overrides only when a workspace opens or the Feature flags page is opened. A change an admin makes reaches other open apps at their next workspace open.
- The mobile "Experimental Features" list leaves a switch enabled when an admin has set the flag for everyone, and shows no admin text, so a user can flip a switch that changes nothing. The desktop panel disables it. Should mobile do the same?
- The mobile list has no disclaimer prompt, while the desktop panel has one. Meant?
- The Feature flags page shows "Prod's deploy record doesn't list feature flags yet ... It will from the next deploy." also on a server with no deploy record at all (dev, self-hosted), where no deploy will add one.
- Changing a flag in a local workspace would fail with "This workspace is local: it has no server.", but the selectors are disabled there, so nobody sees the message.
