# specs-page: sources

## Code

- `scripts/lib/specs.mjs`: `readSpecs`, which files are packed and in what order; `specPurpose`, the summary.
- `scripts/prod/deploy-info.mjs`: writes `specs.json` with the deployed commit, beside the deploy record.
- `packages/backend/server/src/core/config/specs.ts`: reads the record once and serves the list and one spec.
- `packages/backend/server/src/core/auth/guard.ts`: the sign-in both routes need.
- `packages/backend/server/src/base/nestjs/exception.ts`: `mapAnyError`, which replaces the text of the route's 404.
- `packages/frontend/core/src/modules/specs/services/specs.ts`: the app's reads and their failures, titles, the filter.
- `packages/frontend/core/src/components/specs/index.tsx`: the page: the list, the filter, the messages.
- `packages/frontend/core/src/components/specs/spec-note.tsx`: a spec shown as a read-only note in memory.
- `packages/frontend/core/src/desktop/pages/workspace/specs/index.tsx`: the desktop page.
- `packages/frontend/core/src/mobile/pages/workspace/specs/index.tsx`: the phone's page.
- `packages/frontend/core/src/components/root-app-sidebar/index.tsx`: the sidebar's `Specs` link.
- `packages/frontend/core/src/mobile/views/home-header/index.tsx`: the phone's `Specs` button.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flag `enable_specs_page`.

## Tests

- `scripts/lib/specs.test.mjs`: which files are packed, their order, the summary, a checkout with no specs.
- `packages/backend/server/src/core/config/__tests__/specs.spec.ts`: a missing or broken record, the list without the specs' text.
- `packages/frontend/core/src/modules/specs/services/specs.spec.ts`: titles, the heading left out, the filter, the reads, a server older than the page, a local workspace.

## Related specs

- `platform/release-and-deploy`: the deploy record written by the same script, and the deploys that run it.
- `platform/feature-flags`: how a flag is declared, set and stamped.
- `notes/sidebar-layout`: where the sidebar's links go and how one is hidden.
- `apps/android-app`: the phone app's other pages.

## Requirements with no test

- A deploy packs the commit's specs into the server build: that the script writes the file, with the deployed commit. What it packs is tested.
- The server lists the release's specs without their text: that the route needs a signed-in caller, and that the record is read once.
- One spec is read by its area and name: the route, and its 404.
- The page is reached at /specs while its flag is on.
- The list groups the specs by area: the grouping, the tooltip and the line below the list. The titles are tested.
- The filter needs every word typed: the message when none is left.
- A spec is shown as a note that cannot be edited: all but the heading left out.
- What opens with no spec or an unknown one.
- The page says why it has nothing to show: the messages on the page, and a status other than 200.

## Open questions

- The route raises its 404 with the text "This release has no such spec", which the server's error filter replaces with "Resource not found." Is the first text meant to reach the caller?
- When the checkout has uncommitted changes, `commit` is the last commit while the specs are the files on disk.
- The page's texts are fixed English and not in the translation files.
