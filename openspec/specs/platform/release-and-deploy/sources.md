# platform/release-and-deploy: sources

## Code

- `scripts/affected.mjs`: what a change affects: the options, the changed files read from git, the starts and the pieces.
- `scripts/lib/affected.mjs`: reads a file's names and imports, compares two versions of it, and follows the imports backwards.
- `scripts/lib/affected-pieces.mjs`: which pieces of work share files or use each other.
- `scripts/lib/affected-report.mjs`: the text, the pull request report and its marker.
- `.github/workflows/build-test.yml`: the job `affected`, which comments on the pull request.
- `scripts/release.sh`: the release command: what ships, the confirm, the fast-forward push, starting and watching the deploy.
- `.github/workflows/deploy-prod.yml`: the deploy and rollback workflow: its input, title, concurrency group, steps, Verify and the APK start.
- `.github/workflows/build-apk.yml`: the APK workflow: the change check, the build gates, the GitHub release, the download page and the manifest.
- `scripts/android/app-changed.mjs`: filters changed paths to those that affect the app, for the workflow's skip.
- `scripts/build-android.sh`: the APK build the workflow runs.
- `scripts/prod/deploy-info.mjs`: writes the deploy record, and the specs of `platform/specs-page` beside it.
- `packages/backend/server/src/core/config/deploy-info.ts`: reads the deploy record once and serves `GET /api/server/deploy-info`.
- `packages/backend/server/src/plugins/registry/releases/controller.ts`: the releases routes and their permission checks.
- `packages/backend/server/src/plugins/registry/releases/service.ts`: settings, token, the cached state, every action with its refusals, the APK state, linked tasks and the sync.
- `packages/backend/server/src/plugins/registry/releases/release-state.ts`: the state's shape; merged pull requests of a range, checks, readiness, run labels, production status and steps.
- `packages/backend/server/src/plugins/registry/releases/github.ts`: the GitHub REST calls and how their failures are named.
- `packages/backend/server/src/plugins/registry/releases/android.ts`: the app-affecting paths, APK run titles, the skip rule, the manifest and the `android-` releases.
- `packages/backend/server/src/plugins/registry/releases/task-links.ts`: linking tasks to pull requests and moving them to MERGED and DEPLOYED.
- `packages/backend/server/src/plugins/registry/releases/cron.ts`: the every-minute sync, one repo per workspace.
- `packages/backend/server/src/plugins/registry/controller.ts`: the older `deploy-repos` routes.
- `packages/backend/server/src/plugins/registry/jobs.ts`: the repo and branch name rules; saving and removing a deploy repo.
- `packages/backend/server/src/plugins/registry/config.ts`: `registry.enabled` and `registry.githubToken`.
- `packages/backend/server/src/models/registry-job.ts`: reading and writing the deploy repo rows and their sync marks.
- `packages/backend/server/schema.prisma`: the `registry_deploy_repos` table.
- `packages/frontend/core/src/modules/agents/services/deployments.ts`: the screen's logic: polling, texts, the Release button, confirms, rollback targets, APK lines, Fix with Claude, live checks, the stage of a pull request, the older view's helpers.
- `packages/frontend/core/src/modules/agents/services/release-queue.ts`: the action queue.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: the app's calls to the releases API and to `/api/server/deploy-info`.
- `packages/frontend/core/src/components/deployments/index.tsx`: picks the release view or the older view by `enable_release_screen`.
- `packages/frontend/core/src/components/deployments/releases.tsx`: the release view: header, error and setup cards, queueing and confirming each action.
- `packages/frontend/core/src/components/deployments/production-card.tsx`: the Production card.
- `packages/frontend/core/src/components/deployments/android-card.tsx`: the Android card and its ref dialog.
- `packages/frontend/core/src/components/deployments/next-release.tsx`: the next release section.
- `packages/frontend/core/src/components/deployments/open-pulls.tsx`: the open pull requests section, Merge all ready and Fix with Claude.
- `packages/frontend/core/src/components/deployments/release-history.tsx`: the History section and Works / Doesn't work.
- `packages/frontend/core/src/components/deployments/repo-settings-dialog.tsx`: the repo settings dialog and its Test button.
- `packages/frontend/core/src/components/deployments/action-queue.tsx`: the queue as shown.
- `packages/frontend/core/src/components/deployments/verify-action.tsx`: the Verify button and the branch box on this screen.
- `packages/frontend/core/src/components/deployments/legacy.tsx`: the older task-status view.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-deploy.tsx`: the Deploy tab of an ended run.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/agent-run-log.tsx`: the run log, which shows the Deploy tab only for a run that has ended.
- `packages/frontend/core/src/components/deployments/shared.tsx`: the readiness badges, "<n>m/h/d" ages and the links to a pull request's tasks.
- `packages/frontend/core/src/desktop/workbench-router.ts`: the desktop `/deployments` route.
- `packages/frontend/core/src/mobile/workbench-router.ts`: the mobile `/deployments` route.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: `enable_release_screen`, `enable_verify_buttons` and the older view's flags.

## Tests

- `scripts/lib/affected.test.mjs`: each kind of import and change on a small repo, the depth, the pieces, the pull request report, the exit codes.
- `packages/backend/server/src/plugins/registry/releases/__tests__/service.spec.ts`: no token, the server's token, the sync (DEPLOYED, MERGED, marks, rollback, first sync, a run still going), the APK state, starting an APK build and its refusals.
- `packages/backend/server/src/plugins/registry/releases/__tests__/release-state.spec.ts`: next release, readiness, checks, run steps, rollback titles, each run's pull requests, production status.
- `packages/backend/server/src/plugins/registry/releases/__tests__/github.spec.ts`: error names, the pinned merge commit, close, fast-forward without force, dispatch inputs, deleting a branch already gone.
- `packages/backend/server/src/plugins/registry/releases/__tests__/task-links.spec.ts`: ticket keys, linking by URL and key, the moves to MERGED and DEPLOYED with one note.
- `packages/backend/server/src/plugins/registry/releases/__tests__/android.spec.ts`: app paths, APK refs, run titles, the skip rule, the manifest, the `android-` releases.
- `packages/backend/server/src/plugins/registry/__tests__/deploy-repos.spec.ts`: the repo and branch name rules.
- `packages/frontend/core/src/modules/agents/services/deployments.spec.ts`: the stage of a pull request, settings validation, release texts, the Release button, confirms, the token text, History rows, Merge all, rollback targets, polling, APK lines, Fix with Claude, live check notes, the older view's helpers.
- `packages/frontend/core/src/modules/agents/services/release-queue.spec.ts`: one at a time, a failed job dropped, a key queued once, removing a waiting job, a release waiting for the deploy.
- `packages/frontend/core/src/components/deployments/run-links.spec.tsx`: the links to runs on the Production and Android cards.
- `packages/frontend/core/src/components/verify-button.spec.tsx`: the Verify button.

## Related specs

- `platform/specs-page`: the release's specs, packed by the script that writes the deploy record.
- `platform/production-operations`: what the deploy does on the production host, the sidecar images, the build caches, the deploy from a laptop.
- `platform/feature-flags`: the flags in the deploy record, the "Flags not in prod" line, how the screen's flags are switched.
- `apps/android-app`: the Android app that the APK is.
- `automations/workspace-secrets`: the `GITHUB_TOKEN` secret and the Secrets page.
- `mcp/mcp-read-and-search`: the `deploy_info` tool, which answers the deploy record.
- `notes/task-lines`: task statuses (COMMITTED, MERGED, DEPLOYED) as written in a note.
- `agents/agent-run-lifecycle`: starting the agent run that "Fix with Claude" and the older view's buttons start.
- `agents/run-review`: the run log that holds the Deploy tab, and the Verify agent's work.
- `agents/agent-definitions`: which agents count as Claude Code on a device.
- `runners/cloud-agent-runner`: the `github:` requests the older view sends through a runner.
- `runners/remote-terminal`: the Terminal section of the older view.
- `inherited/accounts-workspaces-sharing`: the `Workspace.Read` and `Workspace.Settings.Update` permissions.
- `workflow: shipping/cloud-deploy`: the `wf deploy cloud` command, which the release script's header says runs `scripts/release.sh --yes --wait`, and which reads its exit code.

## Requirements with no test

- A pull request shows what it affects: the report's text is tested; the workflow's comment step is not.
- The release command lists what ships.
- The release command refuses a diverged main.
- The release command asks before releasing.
- A release fast-forwards main and starts the deploy.
- A release of an already released commit.
- The release command can wait for the deploy.
- A deploy that could not be started is reported.
- The deploy workflow is started by hand, one run at a time.
- A deploy builds the commit's image, rolls the host and verifies.
- Verify checks that the app answers.
- A rollback run deploys an image already built.
- A deploy starts the APK build.
- The deploy record says what a build was deployed from.
- The server reports its deploy record.
- The APK workflow is started on main for any ref.
- The APK ref is checked and resolved.
- The APK build is skipped when the app did not change.
- Which files affect the app: the path list is tested; the script's exit codes are not.
- The APK build has gates.
- Publishing the APK.
- A published APK is verified and old releases pruned.
- Who may use the releases API.
- Release settings name one repo per workspace.
- The token can be tested.
- The release state: only the no-token and APK parts are tested through the service; the GitHub reads and `diverged` are not.
- The release state is cached.
- Merging a pull request: the merge call pinned to the head commit is tested; the refusals and the branch delete rule are not.
- Closing a pull request: the close call is tested; the refusals are not.
- Merging several pull requests.
- Releasing from the API: the fast-forward without force is tested; the refusals are not.
- An action answers with the run it started.
- Redeploying.
- Rolling back.
- Retrying a failed run.
- How action failures are answered: GitHub's error names are tested; the HTTP statuses they become are not.
- The sync writes as the person who set the repo up: the editing user is tested; the permission check, the one-repo rule and the no-overlap rule are not.
- The APK state without settings or a workflow.
- The older deploy-repos routes.
- Repo and branch names are checked: the two name rules are tested; the HTTP 400 answers of the routes are not.
- The Deployments screen has two views.
- The release view keeps itself up to date: the two intervals are tested; the texts are not.
- The release view says what is missing: the token text is tested; the cards are not.
- The repo settings dialog: the checks and their messages are tested; the disabled Save button is not.
- The dialog's Test button.
- A queued action can be removed: removing a waiting job is tested; the Remove button and the failure notice are not.
- The Production card: the pill and the run links are tested; the steps, the failed line and the no-record line are not.
- The Android card: the lines and the run links are tested; the card is not.
- The Build APK menu: the ref check is tested; the menu and its dialog are not.
- The next release section.
- The open pull requests section: what Merge all takes is tested; the rows and their buttons are not.
- The History section: outcome, duration and the checked count are tested; "Redeploy this" and the opened row are not.
- Checking a shipped task live: the note's text is tested; the edit of the task is not.
- A live check needs a task that is still shipping.
- Verify buttons on the release view: the button has its own test; its places on this screen do not.
- A run's Deploy tab says where its work is: the stage rule is tested; the tab is not.
- A Deploy tab with no pull request.
- The older task-status view: its helpers are tested; the view is not.

## Open questions

- The history's "checked k/n" counts a pull request when all its linked tasks are done, but the server lists only tasks that are in progress, COMMITTED, MERGED or DEPLOYED. A task marked done by "Works" seems to leave the list at the next read, so the count may never rise. Which is meant?
- The app types `GET` and `POST …/releases/settings` as answering `{ settings, token }`; the server answers `{ settings }` only. The app's method that reads the settings alone has no caller.
- The lists that decide what "Merge all" takes exist twice, on the server and in the app, each with a comment asking to keep them in step.
- Merge all merges pull requests with failing checks on purpose (the comments say this repo's checks fail on things a change did not touch). Still wanted once the checks are fixed?
- The sync reads the 50 last updated closed pull requests each minute. More than 50 merges between two syncs would leave tasks behind; is that bound enough?
- When a workspace holds several deploy repos (the older routes allow it), releases use only the most recently saved one, and saving a repo through the older route can change which one that is.
- The older task-status view is specified here in outline only. Its details (branch checks, "Not ready to merge", shipping with automations, its three flags) are not: it is shown only with `enable_release_screen` off, and its file says it stays "until the legacy view goes". Is it to be kept?
- The deploy skill's guide and the header of `scripts/release.sh` give build times and steps that were not checked against real runs; the spec states none of them.
- The APK confirm says a build "takes about 25 minutes" and names the public download address in its text; both are fixed strings in the app.
- The server saves release settings whose base and deploy branch are the same; only the dialog refuses that ("Base and deploy branch must differ…"). Should the API refuse it too?
- The ref dialog of "Force from branch…" has the text "Name a branch or a commit." for an empty ref, but never shows it: with an empty box it only disables its Build button.
- `scripts/release.sh` and the API's release differ: the script deploys again when main is already at stage with no good deploy, and does not check for a running deploy before pushing; the API refuses while a deploy runs. Should they agree?
- Mismatch with `workflow: shipping/cloud-deploy`: `scripts/release.sh` moves `main` to `stage` itself, but `wf deploy cloud` names the commit and picks the tasks to move before it runs the script. With wf's `branch: main`, the commit wf asks about and reports is the one before the release, and tasks merged only into `stage` are not moved to Deployed by that run (the server's own sync still moves the tasks it has linked).
