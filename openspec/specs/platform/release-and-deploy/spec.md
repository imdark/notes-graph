# release-and-deploy Specification

## Purpose

Work merges into a base branch (`stage`). A release moves the deploy branch (`main`) forward to it and starts the GitHub Actions workflow that deploys production. This spec covers the report of what a pull request affects, the release command, the deploy and rollback workflow as it is started and read, the deploy record a build carries, the Android APK build and its publishing, the server API that reads GitHub and acts on it, the task statuses it keeps in step, and the Deployments screen. What happens on the production host during a deploy is in `platform/production-operations`.

## Requirements

### Requirement: What a change affects is found from its imports

`node scripts/affected.mjs` SHALL compare the checkout, uncommitted and new files included, with where it left `--base` (default `origin/stage`), and list the other files that use a changed name through TypeScript and JavaScript imports, up to `--depth` steps away (default 2). A re-export SHALL NOT count as a step, a comment or spacing change SHALL affect nothing, and a removed name or file SHALL lead to what still imports it.

#### Scenario: an edit in a private function

- **WHEN** only the body of a function that `add` calls changed, in a file that also exports `half`
- **THEN** the files that import `add` are listed, and those that import only `half` are not

### Requirement: What is affected can be asked before the change

Given files, `file#Name`s or exported names, `scripts/affected.mjs` SHALL start from those instead of from a comparison. It SHALL exit with 2 for a start that does not exist or bad usage, and with 1 when it failed.

#### Scenario: a name that is not there

- **WHEN** it is given `src/a.ts#Missing` and `src/a.ts` has no such name
- **THEN** it says so and exits with 2

### Requirement: Pieces of work are checked against each other

With `--pieces`, `scripts/affected.mjs` SHALL say which pieces share files, which use what another one's files export, and which groups can run at the same time.

#### Scenario: two pieces, one using the other

- **WHEN** `--pieces a=src/a.ts b=src/b.ts` is given and `src/b.ts` imports a name of `src/a.ts`
- **THEN** it says b uses what a changes, names the import, and puts both in one group

### Requirement: A pull request shows what it affects

On each pull request CI SHALL write what it affects to the job summary and to one comment, which later pushes edit in place. The report names the changed files that others use, the files outside the pull request that use them, the tests among those, and the changed files it cannot follow. No comment SHALL be made while nothing outside is affected. A pull request from a fork or by Dependabot gets the summary only. `test-done` SHALL NOT wait for the job.

#### Scenario: a second push that affects nothing outside

- **WHEN** a pull request has the comment and a new push leaves no file outside it affected
- **THEN** the same comment reads "No file outside this PR uses what it changes now."

### Requirement: The release command lists what ships

`scripts/release.sh` SHALL fetch `main` and `stage` from origin and, when `stage` is ahead, print "==> releasing <main>..<stage>", one line "#<number> <branch>" for each "Merge pull request" commit on stage's first-parent line (or "(no pull requests; direct commits only)") and the commit count. With `--plan` it SHALL then print "--plan: nothing released" and exit 0 with nothing changed. An option other than `--plan`, `--yes`, `-y` or `--wait` SHALL print "unknown option: <option>" and exit 2.

#### Scenario: a plan

- **WHEN** `scripts/release.sh --plan` is run while stage holds two merged pull requests main lacks
- **THEN** both are listed with the commit count, "--plan: nothing released" is printed, the exit code is 0 and main has not moved

### Requirement: The release command refuses a diverged main

When `main` has a commit `stage` does not, `scripts/release.sh` MUST print "!! main has commits stage doesn't (a hotfix?). Merge origin/main into stage first.", list those commits, and exit 1 without releasing.

#### Scenario: a hotfix on main

- **WHEN** a commit was pushed straight to main and the script is run
- **THEN** it prints the message with that commit and exits 1

### Requirement: The release command asks before releasing

Without `--yes` or `-y` the script SHALL ask "Release and deploy to prod? [y/N]" and go on only when the answer starts with `y` or `Y`. Any other answer SHALL print "not released" and exit 1.

#### Scenario: the answer is no

- **WHEN** the script asks and the answer is an empty line
- **THEN** it prints "not released", exits 1 and main has not moved

### Requirement: A release fast-forwards main and starts the deploy

To release, the script SHALL push the exact stage commit it listed to `main` without force, so the push succeeds only as a fast-forward, print "==> main -> <8 digits>", start the workflow `deploy-prod.yml` on `main`, and print "==> deploy: <run URL>". When the start gives no run URL it SHALL print "==> deploy started; find it with: gh run list --workflow deploy-prod.yml --limit 1" instead.

#### Scenario: a confirmed release

- **WHEN** `scripts/release.sh --yes` is run while stage is ahead of main
- **THEN** main points at the listed stage commit and a `deploy-prod.yml` run is started on main

### Requirement: A release of an already released commit

When `main` is already at `stage`, the script SHALL print "nothing to release: <8 digits> is on main and deployed" and exit 0 if the last successful deploy on main was of that commit. If one of the newest 10 runs on main is an unfinished run of that commit, it SHALL print "==> <8 digits> is already deploying (run <id>)" and exit 0, or with `--wait` watch that run. Otherwise it SHALL, after the same confirmation, start the deploy again without pushing.

#### Scenario: the last deploy failed

- **WHEN** main is at stage, no run of that commit is going and the last successful deploy was of an older commit
- **THEN** the script prints "==> main is at stage (<8 digits>) but that commit has no successful deploy; deploying it", starts `deploy-prod.yml` on main again and pushes nothing

#### Scenario: a deploy of that commit is already going

- **WHEN** main is at stage and a `deploy-prod.yml` run of that commit is in progress, and the script is run with `--yes`
- **THEN** it prints the "already deploying" line with the run's id, starts no second run and exits 0

### Requirement: The release command can wait for the deploy

With `--wait` the script SHALL watch the deploy run, checking every 30 seconds, and exit 0 after "==> deployed <8 digits>" when the run succeeds, or exit 1 after "!! deploy failed: <run>" when it does not. When the run's id could not be read it SHALL exit 1 with "!! couldn't get the run id to wait on".

#### Scenario: the deploy fails

- **WHEN** `scripts/release.sh --yes --wait` starts a deploy whose run ends in failure
- **THEN** the script prints "!! deploy failed:" with the run URL and exits 1

### Requirement: A deploy that could not be started is reported

When starting the workflow fails, the script MUST print "!! the deploy didn't start: <reason>" and exit 1. For an HTTP 403 it SHALL add that the GitHub token needs "Actions: Read and write" on the repo. When main was already pushed it SHALL add "!! main is at <8 digits> now; run this again once the token is fixed".

#### Scenario: a token that cannot start workflows

- **WHEN** main was pushed and the workflow start answers HTTP 403
- **THEN** the three messages are printed and the exit code is 1

### Requirement: The deploy workflow is started by hand, one run at a time

`deploy-prod.yml` SHALL start only on a manual dispatch, with one optional input `image_sha`. Runs SHALL share the concurrency group `deploy-prod` with no cancelling, so a second run waits for the first. A run SHALL be titled "Deploy <commit>" or, with `image_sha`, "Roll back to <image_sha>".

#### Scenario: a deploy started while one runs

- **WHEN** a second `deploy-prod.yml` run is started while one is in progress
- **THEN** the second waits and the first is not cancelled

### Requirement: A deploy builds the commit's image, rolls the host and verifies

A deploy run's `deploy` job, in the `production` environment with a 120 minute limit, SHALL write the deploy record, build the server image and push it to the image registry tagged with the full commit hash, run the deploy on the production host for that commit and image, and then run the Verify step. The run SHALL fail when the host's deploy does not end with status Success.

#### Scenario: the host's deploy fails

- **WHEN** the deploy command on the host ends with a status other than Success
- **THEN** the "Roll the box" step fails and so does the run

### Requirement: Verify checks that the app answers

The Verify step SHALL request the production app's address up to 24 times, 5 seconds apart, each waiting at most 20 seconds, and pass as soon as one answer has an HTTP status from 200 to 399. With no such answer the run MUST fail.

#### Scenario: the server is slow to start

- **WHEN** the first two requests get no answer and the third answers HTTP 200
- **THEN** the step passes on the third try

### Requirement: A rollback run deploys an image already built

With `image_sha` set, the run SHALL skip the deploy record, the image build, the sidecar image builds and the APK build. It MUST fail in "Check image" unless `image_sha` is 40 lowercase hex digits and the registry still holds an image with that tag. It SHALL then roll the host to that image using that commit's deploy script, and verify.

#### Scenario: a short hash

- **WHEN** the workflow is started with `image_sha` set to `abc1234`
- **THEN** "Check image" fails with "image_sha must be a full 40-character commit sha, got 'abc1234'"

### Requirement: A deploy starts the APK build

After Verify passes on a run that is not a rollback, the deploy SHALL start `build-apk.yml` on the same branch with `ref` set to the deployed commit and `force` set to false. A failure to start it SHALL NOT fail the deploy.

#### Scenario: a release goes live

- **WHEN** a deploy of commit C passes Verify
- **THEN** a `build-apk.yml` run titled "APK from C" is started

### Requirement: The deploy record says what a build was deployed from

`node scripts/prod/deploy-info.mjs` SHALL write `packages/backend/server/deploy-info.json` with `repo` (owner/name from the origin URL), `commit`, `branch` (`GITHUB_REF_NAME`, else the current branch), `subject`, `dirty` (true when tracked files have uncommitted changes), `deployedAt`, `pullRequests` and `featureFlags`. `pullRequests` SHALL be the numbers of the "Merge pull request #N" commits among the newest 500 merges on the commit's first-parent line, newest first.

#### Scenario: a release of two pull requests

- **WHEN** the record is written on a commit whose first-parent line holds "Merge pull request #347" then "Merge pull request #346"
- **THEN** `pullRequests` starts `[347, 346]`

### Requirement: The server reports its deploy record

`GET /api/server/deploy-info` SHALL answer `{ deployInfo }` to a signed-in caller: the content of `deploy-info.json` in the server's working directory, read once for the life of the process. `deployInfo` SHALL be null when the file is missing, is not JSON, or lacks a text `commit`, a text `deployedAt` or a `pullRequests` list.

#### Scenario: a development build

- **WHEN** the server was started with no `deploy-info.json`
- **THEN** the answer is `{"deployInfo": null}`

### Requirement: The APK workflow is started on main for any ref

`build-apk.yml` SHALL start on a manual dispatch with `ref` (required, default `main`) and `force` (true by default), be titled "APK from <ref>" with " (forced)" added when forced, and share the concurrency group `build-apk` with no cancelling. A run started on a branch other than `main` MUST fail in its first step.

#### Scenario: started on a task branch

- **WHEN** the workflow is started on the branch `stage`
- **THEN** the "Started on main" step fails and nothing is built

### Requirement: The APK ref is checked and resolved

The workflow MUST fail unless `ref` starts with a letter, digit or underscore, holds only letters, digits, `_`, `.`, `/` and `-`, and has no `..`. It SHALL resolve `ref` to a commit as a branch on origin, else as a commit, and fail with "<repo> has no branch or commit '<ref>'" when neither exists.

#### Scenario: a ref with shell characters

- **WHEN** `ref` is `main; reboot`
- **THEN** the run fails with "ref must be a branch name or a commit sha, got 'main; reboot'"

### Requirement: The APK build is skipped when the app did not change

Unless forced, the workflow SHALL read the commit of the published APK from the download page's manifest. It SHALL build when there is no manifest or that commit is not in the repo; skip with "skipped: the published APK is already built from <7 digits>." when it equals the resolved commit; and otherwise build only when a file changed between the two commits affects the app, else skip with "skipped: no app changes since <7 digits>.". A skipped run SHALL succeed with its "Build APK" job skipped.

#### Scenario: only server files changed

- **WHEN** an unforced run compares the published commit with a commit that changed only `packages/backend/server/x.ts`
- **THEN** the run succeeds with "skipped: no app changes since" and the "Build APK" job is skipped

### Requirement: Which files affect the app

A changed path SHALL count as affecting the app when it is `yarn.lock` or `package.json` at the repo root, or lies under `packages/frontend/`, `blocksuite/`, `packages/common/` or `tools/cli/`, except under `packages/frontend/admin/`. `scripts/android/app-changed.mjs` SHALL read changed paths from standard input, print those that count, and exit 0 when there is at least one, 1 when there is none and 2 when its input cannot be read.

#### Scenario: a lockfile and an editor file

- **WHEN** the changed paths are `yarn.lock`, `blocksuite/x.ts`, `packages/backend/server/a.ts` and `packages/frontend/admin/b.ts`
- **THEN** the app-affecting ones are `yarn.lock` and `blocksuite/x.ts`

### Requirement: The APK build has gates

The "Build APK" job (90 minute limit) MUST fail before building when the repo secret `GOOGLE_SERVICES_JSON_B64` or `NOTESGRAPH_ANDROID_KEYSTORE_B64` is missing. After building the stable channel it MUST fail unless the APK is signed with the project's certificate, its bundled code names the production app server as its only server and never the canary server, and the file is larger than 52428800 bytes.

#### Scenario: the signing key secret is missing

- **WHEN** a build runs with no `NOTESGRAPH_ANDROID_KEYSTORE_B64` secret
- **THEN** the "Signing key" step fails before any toolchain is set up

### Requirement: Publishing the APK

The Publish job, in the `production` environment, SHALL put the APK on a GitHub prerelease tagged `android-<7 digits>` as `notesgraph-android-<7 digits>.apk`, replacing an existing asset. The production host SHALL download it beside the live file, refuse a size that differs from the built one or is not over 52428800 bytes, keep the old file as `.prev`, swap the new one in with one rename, and write the manifest `notesgraph-android.json` (`sha`, `ref`, `builtAt`, `runUrl`, `release`, `size`).

#### Scenario: a truncated download

- **WHEN** the host downloads fewer bytes than were built
- **THEN** the new file is deleted, the live APK and manifest are unchanged, and the run fails

### Requirement: A published APK is verified and old releases pruned

After publishing, the run MUST fail unless the download page serves the APK with a `Content-Length` equal to the built size and the manifest's `sha` is the built commit. It SHALL then delete older `android-` releases and their tags so that the newest five, the new one included, remain. A failure while pruning SHALL NOT fail the run.

#### Scenario: the page still serves the old file

- **WHEN** the served `Content-Length` differs from the built size
- **THEN** the Verify step fails with "The download serves <n> bytes, not the <size> built"

### Requirement: Who may use the releases API

Every route under `/api/registry/workspaces/:workspaceId/releases` SHALL answer HTTP 404 "Registry API is not enabled on this server" when the config key `registry.enabled` is off. `GET /` and `GET /settings` SHALL need the `Workspace.Read` permission on the workspace. Every `POST` route SHALL need `Workspace.Settings.Update`.

#### Scenario: a reader tries to release

- **WHEN** a member with read access only sends `POST …/releases/release`
- **THEN** the request is refused and nothing is sent to GitHub

### Requirement: Release settings name one repo per workspace

`POST …/releases/settings` SHALL save `repo`, `baseBranch`, `deployBranch` and `workflowFile` and answer `{ settings }`. It MUST refuse with HTTP 400: "repo must be owner/name"; "baseBranch and deployBranch must both be branch names"; "workflowFile must be a workflow file name, e.g. deploy-prod.yml" (a `.yml` or `.yaml` name; `deploy-prod.yml` when left out or empty). `GET …/releases/settings` SHALL answer the workspace's most recently saved repo's settings, or null.

#### Scenario: no workflow file given

- **WHEN** settings are saved with repo `o/r`, base `stage`, deploy `main` and no `workflowFile`
- **THEN** the answer's `workflowFile` is `deploy-prod.yml`

### Requirement: Which GitHub token is used

The server SHALL reach GitHub with the workspace secret `GITHUB_TOKEN`, else the server config `registry.githubToken` (environment variable `NOTESGRAPH_GITHUB_TOKEN`). The state's `token.source` SHALL be `secret`, `env` or null. With neither, the server MUST make no GitHub call and set the state's `error` to "GitHub can't be reached. Add a GITHUB_TOKEN secret (Contents, Actions, Pull requests: read and write) on the Secrets page.".

#### Scenario: no token

- **WHEN** the state is read for a workspace with settings, no secret and no server token
- **THEN** no request goes to GitHub, `token.source` is null and `error` contains `GITHUB_TOKEN`

#### Scenario: the server's token stands in

- **WHEN** the workspace has no secret and `registry.githubToken` is `ghp_env`
- **THEN** `token.source` is `env` and GitHub is called with `Bearer ghp_env`

### Requirement: The token can be tested

`POST …/releases/settings/test` SHALL answer `{ ok, error }`: `ok` true when the token reads the repo, both branches and the workflow's runs, else false with GitHub's reason. With no settings it SHALL answer `ok` false and "Set the repo first."; with no token, the no-token message.

#### Scenario: before the repo is set

- **WHEN** the test is sent for a workspace with no release settings
- **THEN** the answer is `{"ok": false, "error": "Set the repo first."}`

### Requirement: The release state

`GET …/releases` SHALL answer `{ state }` with `settings`, `token`, `production` (`deployInfo`, `run`, `status`, `steps`, `mainSha`, `stageSha`, `diverged`), `next`, `open`, `history`, `tasks`, `android`, `fetchedAt` and `error`. It SHALL be read from GitHub: both branch heads, the newest 15 workflow runs, the pull requests open into the base branch, the 50 last updated closed ones, and the two branches compared. `diverged` SHALL be true when the deploy branch has a commit the base lacks.

#### Scenario: no settings yet

- **WHEN** the state is read for a workspace with no release settings
- **THEN** `settings` is null, `production.status` is `unknown`, the lists are empty and no request goes to GitHub

### Requirement: The release state is cached

The server SHALL answer the state from memory for 60 seconds, or 15 seconds while `production.status` is `deploying` or an APK build is going. `?fresh=1` or `?fresh=true` SHALL read GitHub again, and readers arriving during a read SHALL share it. Every action SHALL drop the cached state. When GitHub refuses a read, the answer SHALL still be HTTP 200 with what was read and GitHub's reason in `state.error`.

#### Scenario: two reads within a minute

- **WHEN** the state is read twice, 10 seconds apart, with no deploy running and no `fresh`
- **THEN** the second answer has the same `fetchedAt` as the first

### Requirement: The next release counts merged pull requests only

`next.prs` SHALL be the pull requests of the two-parent commits whose message starts "Merge pull request #N" on the base branch's first-parent line since the deploy branch, newest first. Squashed commits, "Merge branch" commits and merges inside a merged branch SHALL NOT count. `next.commits` SHALL be how many commits the base is ahead; with none, `next` is `{ sha: null, commits: 0, prs: [] }`.

#### Scenario: a mixed history

- **WHEN** the base branch gained, in order, a merge of #10, a squashed commit "(#11)", a "Merge branch 'main' into stage" and a merge of #12 whose branch had itself merged #9
- **THEN** the pull requests counted are #12 and #10

### Requirement: Each open pull request has a readiness

Each open pull request SHALL carry `checks` and `readiness`. `checks` is `fail` when a finished check run concluded failure, cancelled, timed_out, action_required, startup_failure or stale, or a status is failure or error; else `pending` when any is unfinished; `none` with no checks; else `pass`. `readiness` is, in order: `draft`; `conflicts` (mergeable state `dirty`); `failing`; `pending`; `ready` (mergeable state `clean`, `unstable`, `has_hooks` or `behind`); else `unknown`.

#### Scenario: failing checks on a clean merge

- **WHEN** a pull request's mergeable state is `clean` and one check run concluded `failure`
- **THEN** its readiness is `failing`

#### Scenario: conflicts win over failing checks

- **WHEN** a pull request's mergeable state is `dirty` and its checks fail
- **THEN** its readiness is `conflicts`

### Requirement: Production status comes from the workflow runs

`production.status` SHALL be `deploying` when any of the read runs is unfinished. Otherwise it SHALL follow the newest run that concluded success (`live`, or `rolled-back` when it was a rollback) or failure, cancelled, timed_out, startup_failure or action_required (`failed`); runs with other conclusions are looked past. With no such run it is `unknown`. A run is a rollback when its title starts "Roll back to " followed by 40 hex digits.

#### Scenario: a cancelled deploy after a good one

- **WHEN** the newest run concluded `cancelled` and the one before it `success`
- **THEN** the status is `failed`

#### Scenario: a skipped run is looked past

- **WHEN** the newest run concluded `skipped` and the one before it `success`
- **THEN** the status is `live`

### Requirement: A run's three steps

`production.steps` SHALL describe the current run as "Build image" (the workflow step "Build and push image", or "Check image" on a rollback), "Roll the box" and "Verify", each `pending`, `running`, `done`, `failed` or `skipped`. When a job of the run failed and none of the three shows it, the first step that is not `done` SHALL be `failed`.

#### Scenario: a run with no jobs yet

- **WHEN** the current run has no jobs listed
- **THEN** all three steps are `pending`

### Requirement: Each run lists the pull requests it shipped

Each run in `history` SHALL carry `id`, `url`, `sha`, `status`, `conclusion`, `startedAt`, `durationMs`, `rollbackTo` and `prs`: the pull requests merged between the commit of the previous successful run that was not a rollback and its own commit. A rollback run, and a run with no earlier release in the list, SHALL have none.

#### Scenario: a failed run between two releases

- **WHEN** the runs, oldest first, deployed commits a (success), b (success), c (failure) and d (success), then a rollback to b
- **THEN** the run of c lists what merged from b to c, the run of d what merged from b to d, and the rollback lists nothing

### Requirement: Merging a pull request

`POST …/releases/merge` with `{ number, headSha }` SHALL merge the pull request into the base branch with a merge commit, only at that head commit, then delete its branch unless it is the base branch, the deploy branch or a fork's, and answer `{ merged, sha, state }`. It MUST refuse: HTTP 400 "number and headSha are required"; 409 "#N is not open any more"; 400 "#N goes into <branch>, not <base>"; 409 "#N has new commits since the screen read it; look again".

#### Scenario: new commits since the screen was read

- **WHEN** a merge is sent with a `headSha` that is no longer the pull request's head
- **THEN** the answer is HTTP 409 and nothing is merged

### Requirement: Closing a pull request

`POST …/releases/close` with `{ number }` SHALL close an open pull request into the base branch without merging, keep its branch, and answer `{ closed: true, state }`. It MUST refuse a missing number with HTTP 400 "number is required", and a pull request that is not open or targets another branch as a merge does.

#### Scenario: a pull request already merged

- **WHEN** close is sent for a pull request that is merged
- **THEN** the answer is HTTP 409 "#N is not open any more"

### Requirement: Merging several pull requests

`POST …/releases/merge-all` with `{ numbers }` SHALL take each number once, lowest first, read it again, and merge it only when it is open, targets the base branch and its readiness is `ready`, `failing` or `unknown`. It SHALL answer `{ merged, skipped, state }`; each skipped entry gives `number` and `why` (`not open`, `goes into <branch>`, the readiness, "GitHub did not merge it" or GitHub's error). A GitHub rate limit SHALL end the request with HTTP 429. An empty list MUST be refused.

#### Scenario: a draft among ready ones

- **WHEN** merge-all is sent for #3 (ready), #5 (draft) and #6 (failing)
- **THEN** #3 and #6 are merged and `skipped` holds `{ number: 5, why: "draft" }`

#### Scenario: an empty list

- **WHEN** merge-all is sent with `{ numbers: [] }`
- **THEN** the answer is HTTP 400 "numbers is required" and nothing is merged

### Requirement: Releasing from the API

`POST …/releases/release` with `{ sha }` SHALL fast-forward the deploy branch to `sha` without force and start the workflow on the deploy branch. It MUST refuse: HTTP 400 "sha must be a full commit sha" unless 40 hex digits; 409 "<base> moved to <7 digits> since the screen read it; look again" when the base head is not `sha`; 409 "A deploy is running; wait for it to end"; 409 when the deploy branch has commits the base lacks, naming how many.

#### Scenario: stage moved

- **WHEN** release is sent with the commit the screen showed and the base branch has gained a commit since
- **THEN** the answer is HTTP 409 and the deploy branch has not moved

#### Scenario: the deploy branch has its own commits

- **WHEN** release is sent while `main` has 2 commits that `stage` lacks
- **THEN** the answer is HTTP 409 "main has 2 commit(s) stage lacks; merge main into stage first"

#### Scenario: the deploy branch is already at the commit

- **WHEN** release is sent with `sha` equal to both branch heads and no deploy is running
- **THEN** nothing is pushed and the workflow is started on the deploy branch

### Requirement: An action answers with the run it started

After starting a workflow, the server SHALL look for the new run for up to 20 seconds, every 2 seconds: a run created no earlier than 10 seconds before the start that matches what was asked. Release, redeploy, rollback and APK build SHALL answer `{ run, state }`, with `run` null when the run has not shown yet and `state` read fresh.

#### Scenario: GitHub is slow to list the run

- **WHEN** a release is started and no matching run is listed within 20 seconds
- **THEN** the answer has `run` null and a fresh `state`

### Requirement: Redeploying

`POST …/releases/redeploy` SHALL start the workflow on the deploy branch as it is, with no input, and MUST refuse with HTTP 409 "A deploy is running; wait for it to end" while a run is unfinished.

#### Scenario: nothing running

- **WHEN** redeploy is sent with no run in progress
- **THEN** the workflow is started on the deploy branch and nothing is pushed

### Requirement: Rolling back

`POST …/releases/rollback` with `{ imageSha }` SHALL start the workflow on the deploy branch with the input `image_sha`. It MUST refuse: HTTP 400 "imageSha must be a full commit sha"; 409 while a deploy runs; 400 "No successful deploy of <7 digits> in the history to roll back to" unless a successful run among the newest 15 deployed that image, as its own commit or as the image a rollback went to.

#### Scenario: an image never deployed

- **WHEN** rollback is sent with a 40-digit hash that no successful run in the history deployed
- **THEN** the answer is HTTP 400 and no workflow is started

### Requirement: Retrying a failed run

`POST …/releases/retry` with `{ runId }` SHALL re-run the failed jobs of that run and answer `{ state }`. It MUST refuse: HTTP 400 "runId is required"; 400 "Run N is not in the history" (the newest 15 runs); 409 "Run N has nothing to retry" for a run that is unfinished or succeeded; 409 while another deploy runs.

#### Scenario: retrying a good run

- **WHEN** retry is sent for a run that concluded `success`
- **THEN** the answer is HTTP 409 "Run N has nothing to retry"

### Requirement: Starting an APK build from the API

`POST …/releases/apk` with `{ ref?, force? }` SHALL start `build-apk.yml` on the deploy branch with inputs `ref` (the deploy branch when left out) and `force` as the text `true` or `false` (false when left out). It MUST refuse: HTTP 400 "ref must be a branch name or a commit sha (7 to 40 hex digits)"; 400 "force must be true or false"; 409 "An APK build is running; wait for it to end".

#### Scenario: a forced build of a branch

- **WHEN** the request is `{ ref: "personal-9/x", force: true }` with settings whose deploy branch is `main`
- **THEN** the workflow is started on `main` with inputs `{ ref: "personal-9/x", force: "true" }`

#### Scenario: defaults

- **WHEN** the request body is empty
- **THEN** the inputs are `{ ref: "main", force: "false" }`

#### Scenario: bad input

- **WHEN** `ref` is `main; reboot`, or `force` is the text `yes`
- **THEN** the answer is HTTP 400 and no workflow is started

### Requirement: The APK part of the state

`state.android` SHALL hold `workflowFile` (`build-apk.yml`), `run` (the unfinished run, else the newest; `ref` and `forced` come from its title, and `skipped` is true when it succeeded with its "Build APK" job skipped), `building`, `published` (`sha`, `ref`, `builtAt`, `runUrl`, and `source`: `manifest`, else `release` for the newest `android-` GitHub release), `pendingChanges` (app-affecting files changed from the published commit to the deploy branch's head; null when unknown) and `error`.

#### Scenario: a skipped run and two changed app files

- **WHEN** the newest APK run succeeded with "Build APK" skipped, the manifest names a commit, and two app-affecting files changed since it on the deploy branch
- **THEN** `run.skipped` is true, `published.source` is `manifest` and `pendingChanges` is 2

#### Scenario: a build going

- **WHEN** the newest APK run is in progress with the title "APK from stage (forced)"
- **THEN** `building` is true and `run` has `ref` `stage` and `forced` true

### Requirement: The APK state without settings or a workflow

`state.android` SHALL be null while the workspace has no release settings or no token. Reading it MUST NOT fail the state: when GitHub does not know the APK workflow, `android.error` SHALL be "GitHub has no build-apk.yml yet; it is listed once it is on the default branch.", any other failure to list its runs SHALL put GitHub's reason there, and `run` SHALL then be null.

#### Scenario: the workflow is not on the default branch yet

- **WHEN** the state is read and GitHub answers not found for the runs of `build-apk.yml`
- **THEN** the state is still answered, with `android.run` null and the "GitHub has no build-apk.yml yet" text in `android.error`

### Requirement: How action failures are answered

An action sent for a workspace with no release settings MUST answer HTTP 400 "Set the repo up for releases first.", and with no token HTTP 400 with the no-token message. A GitHub rate limit SHALL be answered with HTTP 429; a conflict, a push that is not a fast-forward or a pull request GitHub will not merge with HTTP 409; any other GitHub error with HTTP 400 and GitHub's reason.

#### Scenario: no settings

- **WHEN** `POST …/releases/redeploy` is sent for a workspace with no release settings
- **THEN** the answer is HTTP 400 "Set the repo up for releases first."

### Requirement: How a task is linked to a pull request

`state.tasks` SHALL map a pull request number to its linked tasks, each as `docId`, `blockId`, `title` and `status`. A task (a block whose status is in progress, COMMITTED, MERGED or DEPLOYED) is linked when its text, or a block under it, holds the pull request's URL in the settings' repo, or the ticket key its branch starts with (`personal-259-…` gives `PERSONAL-259`), in any letter case and not inside a longer word or number. Lines with no status SHALL NOT be linked.

#### Scenario: by URL and by ticket key

- **WHEN** a COMMITTED task has `https://github.com/o/r/pull/371` in a block under it, an in-progress task's text holds `PERSONAL-259`, and #372's branch is `personal-259-Back-up-YouTube`
- **THEN** the first task is linked to #371 and the second to #372

#### Scenario: near misses

- **WHEN** a task names pull request 371 of another repo, another holds `PERSONAL-2590`, and a plain line with no status holds the right URL
- **THEN** none of the three is linked

### Requirement: Merged pull requests move their tasks to MERGED

Every minute, for each workspace with release settings and a token, and at once after a merge from the API, the server SHALL find the pull requests merged into the base branch since its last sync and set their linked tasks that are in progress or COMMITTED to MERGED. Tasks at MERGED or later, to-dos and plain checkboxes SHALL be left as they are.

#### Scenario: a merge

- **WHEN** a pull request merges while its linked tasks are in progress, COMMITTED, MERGED and `[ ]`
- **THEN** the first two become MERGED and the other two are unchanged

### Requirement: A successful deploy moves its tasks to DEPLOYED

When a deploy run that is not a rollback ends in success, the sync SHALL set the linked tasks of that run's pull requests that are in progress, COMMITTED or MERGED to DEPLOYED and add one paragraph under each: "Deployed <7 digits> on <date>.". Done tasks and to-dos SHALL be left alone, and a task already DEPLOYED SHALL get no second note.

#### Scenario: a deploy of one pull request

- **WHEN** run 12 succeeds having shipped #5, whose task is COMMITTED
- **THEN** the task becomes DEPLOYED with a child line matching "Deployed <7 digits> on <date>."

#### Scenario: a rollback

- **WHEN** a successful run titled "Roll back to <hash>" ends
- **THEN** no task changes status

### Requirement: The sync writes as the person who set the repo up

The sync SHALL edit a note as the user who last saved the release settings, and only where that user may update the note. It SHALL do nothing for a workspace with no token. When one workspace has settings for several repos, only the most recently saved one SHALL be synced. A sync still running when the next minute comes SHALL NOT be started twice.

#### Scenario: who the edit is from

- **WHEN** `user-1` saved the release settings and a deploy moves a task
- **THEN** the note's edit is made as `user-1`

### Requirement: The sync starts from when releases were set up

The first sync of a repo SHALL only record its two marks (the newest ended run, and the current time for merges) and move no task. Later syncs SHALL act only on runs and merges newer than the marks. The run mark SHALL pass only ended runs older than every run still going, so a run that ends later is not missed. While a run is going the sync SHALL also refresh the cached release state.

#### Scenario: the first sync

- **WHEN** the sync first runs for a repo whose history already holds successful deploys
- **THEN** no task is changed and the marks are set

#### Scenario: an older run still going

- **WHEN** run 13 is in progress and the newest ended run, 10, is already marked
- **THEN** the run mark does not move, no task changes and the cached state is read again from GitHub

### Requirement: The older deploy-repos routes

`GET /api/registry/workspaces/:workspaceId/deploy-repos` SHALL answer `{ repos }`, each with `repo`, `baseBranch` and `deployBranch`, to a caller with `Workspace.Read`. `POST …/deploy-repos` SHALL save one repo's branches and `POST …/deploy-repos/remove` SHALL remove one; both need `Workspace.Settings.Update` and answer the new list. With `registry.enabled` off all three SHALL answer HTTP 404.

#### Scenario: removing a repo

- **WHEN** `POST …/deploy-repos/remove` is sent with `{ repo: "o/r" }` by a caller who may update the workspace's settings
- **THEN** the answer is `{ repos }` without `o/r`

### Requirement: Repo and branch names are checked

The settings and deploy-repos routes MUST refuse, with HTTP 400, a `repo` that is not `owner/name` (letters, digits, `_`, `.` and `-` on each side) and a branch name that does not start with a letter, digit or underscore, holds anything but those and `.`, `/` and `-`, holds `..`, ends in `/` or `.lock`, or is longer than 200 characters.

#### Scenario: a branch name ending in .lock

- **WHEN** a repo is saved with the deploy branch `main.lock`
- **THEN** the request is refused with "baseBranch and deployBranch must both be branch names" and nothing is saved

#### Scenario: names that pass and names that do not

- **WHEN** the repo names `a.b/c_d-e` and `a/b/c`, and the branch names `release/2026-10`, `-x`, `a..b`, `a/` and `main; echo` are checked
- **THEN** `a.b/c_d-e` and `release/2026-10` are taken, with spaces around them dropped, and the others are refused

### Requirement: The Deployments screen has two views

The page at `/deployments` in a workspace, on desktop and mobile, SHALL show the release view when the feature flag `enable_release_screen` is on (its default), and the older task-status view when it is off.

#### Scenario: the default

- **WHEN** a user who never changed the flag opens `/deployments`
- **THEN** the release view is shown

### Requirement: The release view keeps itself up to date

The release view SHALL read the state on opening and again every 60 seconds, or every 15 seconds while a deploy runs or an APK builds. Its header SHALL show "Read from GitHub <how long ago>" and a Refresh button that reads GitHub fresh. It SHALL show "Reading GitHub…" before the first answer, "Couldn't read the release state: <reason>." with "Try again" when there is none, and "Couldn't refresh: <reason>. Showing what was read <how long ago>." when a later read fails.

#### Scenario: a deploy is running

- **WHEN** the state's production status is `deploying`
- **THEN** the next read is 15 seconds later

### Requirement: The release view says what is missing

With no release settings the view SHALL show a "Set up releases" card with a "Set up releases…" button. With settings and no token it SHALL show the no-token message, which on mobile names "the desktop app's Secrets page", and on desktop an "Open Secrets" button. In both cases it SHALL show none of its sections. The state's `error`, when set, SHALL be shown as it is.

#### Scenario: no token on a phone

- **WHEN** the release view is opened on mobile for a workspace with settings and no token
- **THEN** the message names `GITHUB_TOKEN` and "the desktop app's Secrets page", and there is no "Open Secrets" button

### Requirement: The repo settings dialog

The dialog SHALL start from the saved settings, else from base `stage`, deploy `main`, workflow `deploy-prod.yml` and the deploy record's repo. While a field is wrong its Save button SHALL be disabled and it SHALL show the first of: "Repo must be owner/name."; "Base branch must be a branch name."; "Deploy branch must be a branch name."; "Base and deploy branch must differ: a release moves one to the other."; "Workflow file must be a .yml or .yaml file name, e.g. deploy-prod.yml.".

#### Scenario: the same branch twice

- **WHEN** base and deploy branch are both `main`
- **THEN** the dialog shows "Base and deploy branch must differ: a release moves one to the other." and Save is disabled

### Requirement: The dialog's Test button

The Test button in the repo settings dialog SHALL ask the server to test the token against the saved settings and show "GitHub answered: the token works." when it does, else the server's reason. It SHALL be disabled while the workspace has no token. Above it the dialog SHALL say which token is used: the workspace's `GITHUB_TOKEN` secret, the server's own, or the no-token message.

#### Scenario: a token without access to the repo

- **WHEN** Test is pressed and the server answers `ok` false with a reason
- **THEN** the dialog shows that reason

### Requirement: Actions run one at a time from a queue

Every action on the release view SHALL go on a queue shown on the screen and run in order, one at a time; the same action is queued once. A release, redeploy, rollback or retry whose turn comes while a deploy runs SHALL show "Waits for the deploy to end", read the state every 15 seconds and start once the deploy has ended; merges, closes and APK builds behind it go on meanwhile. A failed action SHALL be dropped and the next one run. The queue SHALL keep running when the screen is closed.

#### Scenario: a release behind a running deploy

- **WHEN** a release is queued while a deploy runs and a merge is queued after it
- **THEN** the merge runs at once and the release starts only after the deploy has ended

### Requirement: A queued action can be removed

Each action on the queue that has not started SHALL show a "Remove" button that takes it off the queue. The action under way SHALL have none and SHALL run on. A failed action SHALL show an error notice with its reason, such as "Couldn't merge #<n>".

#### Scenario: removing a waiting job

- **WHEN** two jobs are queued behind a running one and "Remove" is pressed on the second
- **THEN** the queue holds the running job and the other one, and the removed job never runs

### Requirement: Actions are confirmed first

Merge, merge all, close, release, redeploy, rollback and APK build SHALL each open a confirm dialog saying what will happen before the action is queued; retry and "Fix with Claude" start without one. The release confirm SHALL read "Fast-forwards <deploy> to <base> (<7 digits>, <n> PR) and starts <workflow>.", and a queued release's confirm SHALL say it releases what the base has when its turn comes.

#### Scenario: a merge confirm

- **WHEN** Merge is pressed on #373 from branch `personal-373-x` with base `stage`
- **THEN** the dialog says "Merge #373 into stage with a merge commit and delete personal-373-x."

### Requirement: The Production card

The Production card SHALL show a pill: "Live", "Deploying", "Deploying · waiting for approval", "Failed", "Rolled back to <7 digits>" or "Unknown". While deploying it SHALL show the steps Build image, Roll the box and Verify with their status. After a failed deploy it SHALL show "The last deploy failed." with Retry and "Open log". With no deploy record it SHALL show "This build has no deploy record; it starts with the next deploy.".

#### Scenario: a failed deploy

- **WHEN** the state's production status is `failed`
- **THEN** the pill reads "Failed" and the card offers Retry and "Open log" for that run

### Requirement: The Release button

The Release button SHALL read "Release (<n>)" with the number of pull requests in the next release. It SHALL be off with the reason "Set up releases first.", "<deploy> has commits <base> lacks (a hotfix?). Merge <deploy> into <base> first, then release." or "<deploy> is at <base>: nothing to release.". While a deploy runs, or behind queued actions, it SHALL stay on and queue the release, saying so. A failed deploy SHALL leave it on.

#### Scenario: one pull request waiting

- **WHEN** the next release holds one pull request and nothing is running or queued
- **THEN** the button reads "Release (1)" and is on

#### Scenario: nothing to release

- **WHEN** the deploy branch `main` is at the base branch `stage`
- **THEN** the button is off with "main is at stage: nothing to release."

### Requirement: Redeploy and roll back from the card

The Production card SHALL offer Redeploy, and a "Roll back" menu listing earlier successful images, one entry per image, without the image that is live now; with none it SHALL show "No earlier release to go back to". Both buttons SHALL be off while a deploy runs. The rollback confirm SHALL read "Rolls prod back to the image of <7 digits> without rebuilding.".

#### Scenario: which images are offered

- **WHEN** the history, newest first, is run 9 (live), run 8 (failed), run 7 (success), run 6 (a rollback to run 7's image) and run 5 (success)
- **THEN** the menu offers the images of runs 7 and 5

### Requirement: The Android card

The Android card SHALL show the commit the published APK was built from, "<n> app-affecting file(s) changed on <deploy> since" or "No app changes on <deploy> since", and the newest build as building, failed, skipped or built, with a link to its run. With no published APK it SHALL read "No APK published by the pipeline yet.".

#### Scenario: no APK published yet

- **WHEN** the state's `android.published` is null
- **THEN** the card reads "No APK published by the pipeline yet."

### Requirement: The Build APK menu

The Android card's "Build APK" menu, off while a build is going or queued, SHALL offer "From <deploy> (if changed)", "Force from <deploy>" and "Force from branch…". The last SHALL open a dialog that starts from the base branch, disables its Build button for an empty or malformed ref, and shows "That is not a branch name or a commit sha." for a malformed one. A ref is a branch name or 7 to 40 lowercase hex digits.

#### Scenario: a malformed ref

- **WHEN** `main; reboot` is typed into "Force from branch…"
- **THEN** the dialog shows "That is not a branch name or a commit sha." and no build is queued

#### Scenario: an empty ref

- **WHEN** the dialog's text is cleared
- **THEN** its Build button is disabled and no message is shown

### Requirement: The next release section

The view SHALL list the pull requests on the base branch that the deploy branch lacks, each with its linked tasks. With commits but no pull request it SHALL say "<n> commits on <base> that <deploy> lacks, none from a merged pull request."; with nothing, "Nothing on <base> that <deploy> lacks.".

#### Scenario: direct commits only

- **WHEN** the base branch is 3 commits ahead of the deploy branch and none is a pull request merge
- **THEN** the section reads "3 commits on stage that main lacks, none from a merged pull request."

### Requirement: The open pull requests section

The view SHALL list each pull request open into the base branch with its number, title, readiness, branch, author and linked tasks, or "No pull request is open into <base>.". A row SHALL offer Merge unless its readiness is `conflicts` or `draft`, and Close, whose hint says the branch is kept. "Merge all ready (<n>)" SHALL take the pull requests whose readiness is `ready`, `failing` or `unknown` and that are not already queued, lowest number first.

#### Scenario: what merge all takes

- **WHEN** the open pull requests are #9 and #3 (ready), #4 (conflicts), #5 (draft), #6 (failing), #7 (pending) and #8 (unknown)
- **THEN** "Merge all ready" takes #3, #6, #8 and #9, in that order

### Requirement: Fix with Claude

A pull request with conflicts or failing checks SHALL offer "Fix with Claude", which starts a run of the first enabled Claude Code agent on a device (plain Claude Code before Workflow) to fix and merge it, filed on the pull request's linked task, else on the note of any linked task. With no linked task at all it MUST fail with "Paste the PR's URL under a task first". The row SHALL then show the fix run's status. With no such agent the section SHALL say where to add one.

#### Scenario: no linked task anywhere

- **WHEN** "Fix with Claude" is pressed while no task in the workspace is linked to any pull request of the state
- **THEN** no run starts and the error "Paste the PR's URL under a task first" is shown

### Requirement: The History section

The view SHALL list the runs of the state's history, each with the first 7 digits of what it deployed, when it started, its outcome and duration, its number of pull requests or a "rollback" badge, and "checked <k>/<n>": of its n pull requests, the k whose linked tasks are all done. Opening a row SHALL show its pull requests and their tasks. A successful run's menu SHALL offer "Redeploy this", which rolls production to that run's image, and every run's menu "Open run".

#### Scenario: a past release

- **WHEN** the menu of a successful run in History is opened and "Redeploy this" is chosen and confirmed
- **THEN** a rollback to that run's image is queued

### Requirement: Checking a shipped task live

A linked task of a past release that is not done SHALL offer "Works" and "Doesn't work". "Works" SHALL mark the task done and add a line under it "Checked live <date>: works.". "Doesn't work" SHALL put the task back to to-do and add "Checked live <date>: doesn't work." followed by the problem typed, when one was.

#### Scenario: it does not work

- **WHEN** "Doesn't work" is chosen for a task with the problem "the button is missing"
- **THEN** the task is a to-do again with the line "Checked live <date>: doesn't work. the button is missing" under it

### Requirement: A live check needs a task that is still shipping

"Works" and "Doesn't work" MUST change nothing when the task's status in its note is no longer COMMITTED, MERGED or DEPLOYED. The screen SHALL then show the notice "Couldn't record the check", saying the task isn't marked as shipping in its note any more.

#### Scenario: a task still in progress

- **WHEN** "Works" is pressed on a linked task whose status in its note is in progress
- **THEN** the task is unchanged and the notice "Couldn't record the check" is shown

### Requirement: Verify buttons on the release view

When the feature flag `enable_verify_buttons` is on, each open pull request and each pull request of the next release SHALL show a Verify button, and the open pull requests section SHALL show a box "Verify a branch: its name, e.g. cloud-147-…" whose button is off until the text is a plausible branch name. With the flag off none of these SHALL be shown.

#### Scenario: the flag is off

- **WHEN** `enable_verify_buttons` is off and the release view is opened
- **THEN** no Verify button and no branch box are shown

### Requirement: A run's Deploy tab says where its work is

The Deploy tab of an ended agent run SHALL list each pull request named under the run's task, or in its answer, as "PR #<n>" with where it is: `open`, `on stage` (merged into the base branch, not released), `released` (on the deploy branch while the deploy is going, failed or was rolled back), `live`, or "not in the recent releases". A pull request in the deploy record SHALL read `live`. The tab SHALL offer "Open Deployments".

#### Scenario: live by production's own record

- **WHEN** the deploy record's `pullRequests` holds 368, #371 is in the next release and #373 is open
- **THEN** #368 reads `live`, #371 reads `on stage` and #373 reads `open`

#### Scenario: a deploy still going

- **WHEN** #369 is in a run that is in progress and not in the deploy record
- **THEN** #369 reads `released`

### Requirement: A Deploy tab with no pull request

When the run was not started on a task, the Deploy tab SHALL read "This run wasn’t on a task, so it has no pull request to follow.". When its task names no pull request and the run's answer names none, it SHALL read "Its task names no pull request yet; paste its URL under the task and it shows here.". When the task's note cannot be read it SHALL read "Couldn’t read its task: <reason>".

#### Scenario: a run started from a plain note

- **WHEN** the Deploy tab is opened for an ended run that was pointed at no block
- **THEN** it reads "This run wasn’t on a task, so it has no pull request to follow." and still offers "Open Deployments"

### Requirement: The older task-status view

With `enable_release_screen` off, the page SHALL list the workspace's tasks marked COMMITTED, MERGED or DEPLOYED under "Ready to merge", "Ready to deploy" and "Live, waiting to be checked", below a Terminal section. Its Merge and Deploy buttons SHALL hand the chosen tasks to a Claude Code agent on a device; with no such agent the page SHALL say "To ship from here, add an agent that runs Claude Code on a device with this repo, in Settings → Agents.". Live tasks SHALL offer Works and Doesn't work.

#### Scenario: no agent to ship with

- **WHEN** the older view holds a MERGED task waiting for a deploy and the workspace has no Claude Code agent on a device
- **THEN** the page shows the "To ship from here" text in place of the Merge and Deploy buttons
