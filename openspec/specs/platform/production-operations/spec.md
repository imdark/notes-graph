# production-operations Specification

## Purpose

Production is one host that runs the server, its database and several side services as one container stack. This spec covers what a deploy does on that host: taking the deploy lock, getting the server and sidecar images, the backup before a migration, the migration, the roll of the stack and the cleanup after it. It also covers the build caches the deploy workflow keeps, the deploy from a developer's machine, and the scripts that reach and watch the host. Starting a deploy, rolling back and what the release screen shows are in `platform/release-and-deploy`.

## Requirements

### Requirement: One deploy at a time on the host

Every deploy on the host SHALL hold the lock file `/tmp/notesgraph-deploy.lock` for as long as it builds and rolls, and MUST NOT wait for it. When the lock is held, `scripts/prod/deploy-image.sh` MUST print "!! another deploy is already running on the box (/tmp/notesgraph-deploy.lock)" and exit 17 before it changes anything on the host.

#### Scenario: a second deploy while one runs

- **WHEN** `scripts/prod/deploy-image.sh` is started on the host while another deploy holds the lock
- **THEN** it prints the message, exits 17 and changes nothing

### Requirement: The lock in a deploy from a developer's machine

The full deploy of `scripts/deploy-prod.sh` SHALL take the same lock after it has copied the source tree and published the landing page, and hold it while the host builds and rolls. When the lock is held it MUST print "!! another deploy is already building on the box (/tmp/notesgraph-deploy.lock)." and exit 1, so that nothing is built or rolled. The `--landing` and `--download` modes SHALL take no lock.

#### Scenario: a laptop deploy while a workflow deploy runs

- **WHEN** the full deploy is started from a developer's machine while a workflow deploy holds the lock
- **THEN** the source tree and landing page are copied, the message is printed, the script exits 1 and no build starts

### Requirement: The workflow rolls the host by remote command

The deploy workflow SHALL run one remote command on the host, as the deploy user: bring the host's deploy checkout to the deployed commit (cloning it first when missing), then run that commit's `scripts/prod/deploy-image.sh` with the image reference. The command SHALL have a 3600 second limit; the workflow SHALL check its status every 15 seconds, up to 240 times, print its output, and pass only on status Success.

#### Scenario: the host runs the deployed commit's own script

- **WHEN** commit C is deployed
- **THEN** the host checks out C in its deploy checkout and runs C's `scripts/prod/deploy-image.sh` with the image tagged C

### Requirement: The image deploy publishes the landing page

`scripts/prod/deploy-image.sh <image>` MUST fail with a usage message when no image is given. After taking the lock it SHALL copy the checkout's landing page files (the index page, `sw.js`, `manifest.json`, the icons, and the privacy and terms pages) to the host's landing folder before the stack is touched.

#### Scenario: no image named

- **WHEN** the script is run with no argument
- **THEN** it prints "usage: deploy-image.sh <ecr-image-ref>" and exits with an error

### Requirement: The image deploy reports the outcome

The script SHALL run `scripts/prod/redeploy.sh` with `NOTESGRAPH_SRC` set to its checkout and `NOTESGRAPH_IMAGE` set to the image, write the full output to the deploy log on the host, and pass on only the lines that start with `===` or hold `DEPLOY-DONE`, `WARN`, `FATAL` or `Error`. Unless the log holds `DEPLOY-DONE` it MUST print "!! deploy FAILED; prod still runs the previous build. Last lines:" with the log's last 20 lines and exit 1. On success it SHALL print each service's name and status.

#### Scenario: the migration fails

- **WHEN** the redeploy stops at a failed migration
- **THEN** the log has no `DEPLOY-DONE`, the script prints the failure message with the last 20 log lines and exits 1

### Requirement: Redeploy steps are marked in the log

`scripts/prod/redeploy.sh` SHALL stop at the first failing command. It SHALL print "=== <step> ===" when a step starts and "=== <step> done in <n>s ===" when it ends, print `BUILD-ALL-DONE` after the last image step (also when a sidecar image could not be built), and print `DEPLOY-DONE` as its last line only when the whole deploy finished.

#### Scenario: a complete deploy

- **WHEN** a redeploy finishes without a failure
- **THEN** its output holds `BUILD-ALL-DONE`, then the migration and roll steps, and ends with `DEPLOY-DONE`

### Requirement: The server image is pulled, or built on the host

With `NOTESGRAPH_IMAGE` set, the redeploy SHALL pull that image from the registry and tag it `notesgraph:prod`, building nothing of the server on the host. Without it, the redeploy SHALL build on the host: write the deploy record when the tree is a git checkout, install packages, build the native addon, the web, admin and mobile bundles and the server, MUST stop with a `FATAL:` line when the server, web, admin or mobile output is missing, and then assemble the image.

#### Scenario: an image from the workflow

- **WHEN** the redeploy runs with `NOTESGRAPH_IMAGE` naming a pushed image
- **THEN** the step "pull prebuilt server image" runs and no bundle step does

### Requirement: Prebuilt frontend bundles are checked before use

With `NOTESGRAPH_SKIP_FRONTEND_BUNDLES=1` and no `NOTESGRAPH_IMAGE`, the redeploy SHALL not build the web, admin and mobile bundles. It MUST stop with "FATAL: prebuilt frontend bundles missing (<path>) — deploy without --local-bundles" when one is missing, and with "FATAL: shipped web dist is older than its sources — local build is stale" when a web source file is newer than the shipped web bundle.

#### Scenario: a stale bundle

- **WHEN** a web source file on the host is newer than the shipped web bundle
- **THEN** the redeploy stops with the stale-build `FATAL:` line and production keeps its previous build

### Requirement: The deploy's build is killed first when memory runs out

The redeploy SHALL mark its own processes with an out-of-memory score adjustment of 800, so that when the host runs out of memory the build is killed before the running services.

#### Scenario: a build on the host

- **WHEN** the redeploy starts
- **THEN** its out-of-memory score adjustment is 800

### Requirement: A sidecar image is reused, pulled or built by its source hash

For each sidecar (`linkcard`, `plugin-server`, `agent-runner`) the redeploy SHALL skip the image when the local image's label `notesgraph.src-hash` equals the sidecar's source hash. Otherwise, with `NOTESGRAPH_IMAGE` set, it SHALL pull `<registry repo>:<name>-<hash>` and tag it locally; when that fails it SHALL print "WARN <name> image not in ECR (<ref>): building it here". Without `NOTESGRAPH_IMAGE`, or after a failed pull, it SHALL build the image on the host with that label.

#### Scenario: unchanged sources

- **WHEN** the link card sidecar's sources have not changed since the last deploy
- **THEN** the output says "linkcard image already matches source" and nothing is pulled or built for it

#### Scenario: changed sources in a deploy from a developer's machine

- **WHEN** the redeploy runs without `NOTESGRAPH_IMAGE` and the agent runner's source hash differs from the local image's label
- **THEN** no pull is tried and the agent runner image is built on the host with the new hash as its label

### Requirement: A sidecar image can be forced to rebuild

With `NOTESGRAPH_FORCE_LINKCARD=1`, `NOTESGRAPH_FORCE_PLUGIN_SERVER=1` or `NOTESGRAPH_FORCE_AGENT_RUNNER=1` the redeploy SHALL build that sidecar's image on the host whatever its source hash, without trying to pull it.

#### Scenario: forcing the link card image

- **WHEN** the redeploy runs with `NOTESGRAPH_FORCE_LINKCARD=1` and unchanged link card sources
- **THEN** the link card image is built on the host again

### Requirement: A failed sidecar build does not stop the deploy

When a sidecar image cannot be built on the host, the redeploy SHALL print "WARN <name> image build failed" and go on with the deploy, leaving that sidecar on its previous image.

#### Scenario: the agent runner image fails to build

- **WHEN** the agent runner image build fails on the host
- **THEN** the warning is printed and the deploy goes on to the migration and the roll

### Requirement: The sidecar source hash

`scripts/prod/sidecar-hash.sh <linkcard|plugin-server|agent-runner>` SHALL print one SHA-256 hash over the sidecar's git-tracked source files, in a fixed byte order, plus the root `yarn.lock`, `package.json` and `.yarnrc.yml`. The sources are the sidecar's own tool folder and the shared packages it is built from (for `agent-runner`: `tools/agent-runner` and `packages/common/link-card`). Any other argument MUST print the usage and exit 2.

#### Scenario: an unknown sidecar

- **WHEN** the script is run with `omniseek`
- **THEN** it prints "usage: … linkcard|plugin-server|agent-runner" and exits 2

### Requirement: The sources of each sidecar

The hashed folders SHALL be `tools/link-card-server` and `packages/common/link-card` for `linkcard`; `tools/notesgraph-plugin-server`, `packages/common/plugin-sdk` and `tools/plugin-template` for `plugin-server`; and `tools/agent-runner` and `packages/common/link-card` for `agent-runner`. A change outside a sidecar's folders and the three root files SHALL NOT change its hash.

#### Scenario: a change to the server only

- **WHEN** only a file under `packages/backend/server` changes
- **THEN** the three sidecar hashes stay the same

### Requirement: The sidecar hash without git

In a tree that is not a git checkout, the hash SHALL be taken over every file in the sidecar's folders except those under `node_modules` and `dist`.

#### Scenario: a tree copied to the host without git

- **WHEN** the script runs in a source tree with no git data
- **THEN** it still prints a hash, taken from the files in the folders

### Requirement: The workflow builds sidecar images only when their sources changed

In a deploy that is not a rollback, one job per sidecar SHALL compute the source hash and build and push the image as `<name>-<hash>`, with the label `notesgraph.src-hash` and the build argument `RUNNER_VERSION` set to the hash, only when the registry has no image with that tag. A failed sidecar build SHALL NOT fail the run. Before rolling, the deploy SHALL wait for these jobs for up to 120 checks 10 seconds apart, and go on whatever their outcome.

#### Scenario: the tag is already in the registry

- **WHEN** the registry already holds `linkcard-<hash>` for the current sources
- **THEN** the job prints "notesgraph:linkcard-<hash> is already in ECR: nothing to build" and builds nothing

#### Scenario: a rollback

- **WHEN** the workflow is run with `image_sha` set
- **THEN** no sidecar job runs and the deploy does not wait for one

### Requirement: A backup is taken only before a migration that will run

Before migrating, the redeploy SHALL back the database up when `scripts/prod/migrations-changed.sh` answers yes, or when `FORCE_DB_BACKUP=1`. Otherwise it SHALL print the step "db backup skipped (<reason>)" and take none.

#### Scenario: no migration in this deploy

- **WHEN** nothing a migration reads changed since the last migrated commit
- **THEN** the log holds "db backup skipped (no migration changes since <8 digits>)"

### Requirement: Telling whether a migration will run

`scripts/prod/migrations-changed.sh <checkout> <record file>` SHALL exit 0 (back up) with a reason when the checkout is not git, the record holds no 40-digit commit, that commit cannot be fetched, the diff fails, or a file changed under the server's `migrations` folder, `schema.prisma`, `src/data/migrations` or `scripts/self-host-predeploy.js`. It SHALL exit 1 (no backup) only for "same commit as the last migration (<8 digits>)" or "no migration changes since <8 digits>".

#### Scenario: no record yet

- **WHEN** the record file does not exist
- **THEN** the script prints "no record of the last migrated commit" and exits 0

#### Scenario: a schema change

- **WHEN** `packages/backend/server/schema.prisma` differs between the recorded commit and the checkout
- **THEN** the script prints "migrations changed since <8 digits>:" with the file and exits 0

### Requirement: The backup before a migration

The backup SHALL be a database dump in the stack's `backups` folder, `db-<timestamp>.sql.zst` (`.sql.gz` on a host without zstd), with a snapshot of the config folder as `config-<timestamp>.tar.gz`; the newest `BACKUPS_KEEP` (5 by default) of each are kept. When the dump fails the redeploy MUST delete the partial file and stop with "FATAL: db backup FAILED — aborting before migration (set SKIP_DB_BACKUP=1 to override)", unless `SKIP_DB_BACKUP=1`, when it SHALL warn and go on.

#### Scenario: the dump fails

- **WHEN** the database dump fails and `SKIP_DB_BACKUP` is not set
- **THEN** the redeploy stops before the migration and production keeps running its previous build

#### Scenario: the dump fails with the override

- **WHEN** the database dump fails and `SKIP_DB_BACKUP=1`
- **THEN** the output holds "WARN db backup failed — continuing because SKIP_DB_BACKUP=1" and the migration runs

#### Scenario: the override with a working dump

- **WHEN** a migration is coming, `SKIP_DB_BACKUP=1` and the dump succeeds
- **THEN** the backup is still taken

### Requirement: The migration runs before the roll

The redeploy SHALL run the migration service to its end, with the new image, while the previous server keeps serving. When the migration fails the redeploy MUST stop there, so the server is not replaced. When it passes, the redeploy SHALL write the deployed commit to the `migrated-commit` record in the stack's folder, or remove the record when the tree is not a git checkout.

#### Scenario: a failing migration

- **WHEN** the migration service exits with an error
- **THEN** the old server is still running, the record is unchanged and the output has no `DEPLOY-DONE`

### Requirement: What the migration job does

The migration job script (`packages/backend/server/scripts/self-host-predeploy.js`) SHALL, in order: create the server's private key file in its config folder when there is none; mark one known migration as rolled back when it is in a failed state, going on whatever that step answers; apply the pending database schema migrations; run the SQL that repairs the embedding tables; and run the data migrations. A failed schema migration, repair or data migration MUST end the job with an error.

#### Scenario: a first start

- **WHEN** the job runs with an empty config folder
- **THEN** it writes `private.key` there and then applies the schema migrations

### Requirement: The roll replaces the server and starts the other services

After the migration the redeploy SHALL recreate the server's container from the new image without touching the services it depends on, then start every other service of the stack except the migration job, recreating only those whose image or settings changed, and delete dangling images.

#### Scenario: a deploy that changed only the server

- **WHEN** only the server image is new
- **THEN** the server's container is recreated and the database and cache containers keep running

### Requirement: Cleanup after the roll

After the roll the redeploy SHALL delete unused images older than 72 hours and build cache older than 168 hours, and print "WARN only <n> GB free on / after cleanup: see docker system df" when less than 8 GB is free on the root disk. It SHALL also try to switch TCP congestion control to BBR for the host and the web proxy's container, and only warn when it cannot. None of these SHALL fail the deploy.

#### Scenario: a nearly full disk

- **WHEN** 6 GB is free on the root disk after cleanup
- **THEN** the warning names 6 GB and the deploy still ends with `DEPLOY-DONE`

### Requirement: The workflow's build caches are best effort

`scripts/ci/s3-cache.sh restore <dir> <key> [prefix]` SHALL unpack the cache stored under `key` into `dir`, or, when there is none and a prefix is given, the most recently stored one under the prefix, and write `hit=true` to the step's outputs only for the exact key. `save <dir> <key>` SHALL store the folder under the key. A missing cache, a failed restore or a failed save SHALL print a notice and exit 0; a failed restore SHALL leave `dir` empty. Any other command MUST exit 2.

#### Scenario: an older cache under the prefix

- **WHEN** there is no cache for the exact key but one under the prefix
- **THEN** the newest one under the prefix is unpacked and the output is `hit=false`

#### Scenario: no cache at all

- **WHEN** `restore` finds nothing under the key or the prefix
- **THEN** it prints "cache miss: <key> (no entry under <prefix>)", writes `hit=false`, leaves the folder empty and exits 0

#### Scenario: a save that fails

- **WHEN** `save` cannot write to the bucket
- **THEN** it prints a warning that the next deploy builds without the cache and exits 0

### Requirement: Where a build cache is kept

A cache SHALL be one object named `<key>.tar.zst`, a zstd-compressed archive of the folder, in the bucket named by `NOTESGRAPH_CACHE_BUCKET`, with a built-in default bucket when that is not set.

#### Scenario: saving the package cache

- **WHEN** `scripts/ci/s3-cache.sh save yarn-cache yarn-cache-abc` is run with `NOTESGRAPH_CACHE_BUCKET=my-bucket`
- **THEN** the folder `yarn-cache` is stored in `my-bucket` as `yarn-cache-abc.tar.zst`

### Requirement: What each build cache is keyed on

The deploy workflow SHALL keep four caches: the compiled native addon, keyed on its sources and the native stage hash, so an exact hit skips compiling it; the package download cache, keyed on `yarn.lock` and `.yarnrc.yml`; and the compressed static assets and the bundler cache, each stored per commit with the newest restored. A restored bundler cache over 1024 MB SHALL be dropped.

#### Scenario: an oversized bundler cache

- **WHEN** the restored bundler cache is 2100 MB
- **THEN** it is deleted and the bundles are built cold

#### Scenario: unchanged native sources

- **WHEN** a deploy finds a native addon cache under the exact key
- **THEN** the image is built with the stored addon and the addon is not compiled

### Requirement: Caches are saved after the roll and cannot fail the deploy

The workflow SHALL export and save the caches after the roll, Verify and the APK start, also when the roll or Verify failed, as long as the image was built and the run was not cancelled. A cache SHALL be saved only after its export succeeded. The native addon and the package cache SHALL be exported only when their restore was not an exact hit. Each of these steps SHALL have a 10 minute limit, and none SHALL fail the run.

#### Scenario: a cache export that hangs

- **WHEN** the export of the bundler cache is still running after 10 minutes
- **THEN** the step is stopped, the bundler cache is not saved and the run's outcome is unchanged

#### Scenario: an unchanged lock file

- **WHEN** the package cache was restored under its exact key
- **THEN** the package cache is neither exported nor saved again

### Requirement: The native stage hash

`scripts/ci/native-stage-hash.sh [file]` SHALL print the first 16 hex digits of the SHA-256 of the `toolchain` and `native` stages of the image file (`.github/deployment/node/Dockerfile.selfhost` by default), so that an edit elsewhere in that file does not change it.

#### Scenario: an edit to another stage

- **WHEN** only the final stage of the image file is edited
- **THEN** the script prints the same hash as before

### Requirement: The build runner gets disk for the image build

`scripts/ci/docker-disk.sh` SHALL move the container engine's data to the runner's second disk when that disk has at least `NEED_GB` (40 by default) free. Otherwise it SHALL free the root disk by deleting preinstalled toolchains and unused images.

#### Scenario: a roomy second disk

- **WHEN** the second disk has 60 GB free
- **THEN** the engine's data root is on it when the build starts

### Requirement: A deploy from a developer's machine ships only main

`scripts/deploy-prod.sh`, in every mode, MUST refuse and exit 1 unless the checkout is on `main`, has no uncommitted change to a tracked file (the i18n completeness file aside), `origin/main` can be fetched, and its head equals `origin/main`. Untracked files SHALL NOT count as a change. `NOTESGRAPH_DEPLOY_UNMERGED=1` SHALL skip the check.

#### Scenario: a task branch

- **WHEN** the script is run on the branch `personal-1-x`
- **THEN** it prints "!! on branch 'personal-1-x', not main" and the merged-to-main line, exits 1, and nothing is sent to the host

#### Scenario: the override

- **WHEN** the script is run on a task branch with `NOTESGRAPH_DEPLOY_UNMERGED=1`
- **THEN** the check is skipped and the deploy goes on

### Requirement: A refused deploy says what is wrong

A deploy refused by the merged-to-main check SHALL print the first that applies of "!! on branch '<branch>', not main", "!! uncommitted changes would ship:" with the changed files, "!! couldn't fetch origin/main to compare" and "!! HEAD isn't origin/main (pull, or push what's missing through a PR)". It SHALL then print "!! Deploys ship only what is merged to main: merge the PR into stage, then scripts/release.sh." and a line naming the override.

#### Scenario: an edited file on main

- **WHEN** the script is run on `main` with an uncommitted edit to `README.md`
- **THEN** it prints "!! uncommitted changes would ship:" with the file, the merged-to-main line, and exits 1

#### Scenario: main is behind

- **WHEN** the script is run on a clean `main` whose head is not the fetched `origin/main`
- **THEN** it prints the "!! HEAD isn't origin/main" line and exits 1

### Requirement: A full deploy is refused from a git worktree

Run from a git worktree without `--landing` or `--download`, `scripts/deploy-prod.sh` MUST print "!! <path> is a git worktree; run the full deploy from the main checkout" and exit 1, before any other check.

#### Scenario: a worktree

- **WHEN** the full deploy is started from a worktree of the repository
- **THEN** it exits 1 with the worktree message

### Requirement: The full deploy from a developer's machine

With no mode, `scripts/deploy-prod.sh` SHALL copy the source tree to the host (without installed packages, build output and caches), publish the landing page, take the deploy lock, and run `scripts/prod/redeploy.sh` there so the host builds the server. Unless the host's deploy log holds `DEPLOY-DONE` it MUST print "!! remote build FAILED — prod still runs the previous build." with the last error lines and exit 1. On success it SHALL print each service's status and the app's HTTP status.

#### Scenario: the remote build fails

- **WHEN** the build on the host stops before `DEPLOY-DONE`
- **THEN** the script prints the failure line with the last errors and exits 1

### Requirement: Bundles can be built locally

With `--local-bundles` as its first argument, the deploy SHALL build the web, admin and mobile bundles on the developer's machine, pre-compress them, copy them to the host after the source, and run the redeploy with `NOTESGRAPH_SKIP_FRONTEND_BUNDLES=1`. A bundle that fails to build or leaves no output MUST stop the deploy before anything is copied.

#### Scenario: a local bundle fails

- **WHEN** the admin bundle fails to build locally
- **THEN** the script prints "!! local admin bundle failed" and exits before the source is copied

### Requirement: The landing-only and download modes

`--landing` SHALL publish only the landing page. `--download` SHALL publish the download page and whichever exist locally: the Android APK of the channel in `BUILD_TYPE` (`stable` by default), uploaded beside the live file and renamed in with the old one kept as `.prev`; the macOS disk image; and the web clipper as a zip. `--download --no-apk` SHALL leave the published APK. Any other word after `--download` MUST print "!! unknown option after --download: <word> (expected --no-apk)" and exit 1.

#### Scenario: the download page without a new APK

- **WHEN** `scripts/deploy-prod.sh --download --no-apk` is run
- **THEN** the download page is published, the output says "android apk left as published (--no-apk)" and the APK on the host is unchanged

#### Scenario: no APK built locally

- **WHEN** `scripts/deploy-prod.sh --download` is run and the channel's APK is not in the local build output
- **THEN** the output says "!! android apk not found — skipping" with the path looked at, and the page and the other files are still published

#### Scenario: an unknown word

- **WHEN** `scripts/deploy-prod.sh --download --force` is run
- **THEN** it prints "!! unknown option after --download: --force (expected --no-apk)" and exits 1

### Requirement: Reaching the host over SSH

`scripts/deploy-prod.sh` and `scripts/prod-exec.sh` SHALL take the host from `NOTESGRAPH_DEPLOY_HOST` and the key from `NOTESGRAPH_DEPLOY_KEY`. When the host cannot be reached they SHALL add a firewall rule opening port 22 to the caller's own public address (group from `NOTESGRAPH_DEPLOY_SG`, else looked up; region from `NOTESGRAPH_DEPLOY_REGION`), try again up to 5 times, 3 seconds apart, and exit 1 with "!! SSH to <host> still unreachable after opening ingress" when that fails.

#### Scenario: a new network

- **WHEN** a deploy is started from an address the firewall does not allow
- **THEN** the script prints "==> authorizing SSH (tcp/22) from <address>/32 on <group>" and goes on once the host answers

### Requirement: Opening SSH access can fail

When the host cannot be reached and the cloud command line tool is not installed, its sign-in fails, no firewall group is found for the host, or the caller's public address cannot be read, the two scripts MUST print "!! could not open SSH access automatically" and exit 1. With an expired cloud session they SHALL first start the interactive sign-in, `aws login`.

#### Scenario: no cloud tool installed

- **WHEN** the host does not answer and the `aws` command is not installed
- **THEN** the script prints "!! aws CLI not installed — can't auto-open SSH. Install it or add your IP to the security group manually.", then "!! could not open SSH access automatically", and exits 1

### Requirement: Running a command on the host

`scripts/prod-exec.sh <command>` SHALL run the command on the host and print its output. `--cat <remote path>` SHALL print a remote file. `--file <local> <remote>` SHALL copy a local file to the host, first keeping an existing remote file as `<remote>.bak-<timestamp>`. A wrong number of arguments to `--cat` or `--file`, or a local file that does not exist, MUST exit 2. With no argument it SHALL print its usage and exit 1; with `-h` or `--help`, exit 0.

#### Scenario: replacing a config file

- **WHEN** `scripts/prod-exec.sh --file ./Caddyfile /srv/Caddyfile` is run and the remote file exists
- **THEN** the remote file is first copied to `/srv/Caddyfile.bak-<timestamp>` and then replaced

#### Scenario: a local file that is not there

- **WHEN** `scripts/prod-exec.sh --file ./missing.yml /srv/compose.yml` is run
- **THEN** it prints "!! no such local file: ./missing.yml", exits 2 and the remote file is untouched

### Requirement: A deploy can run detached and be watched

`scripts/deploy-bg.sh [options]` SHALL start `scripts/deploy-prod.sh` with those options detached from the terminal, write its output to the file in `DEPLOY_LOG` (`/tmp/notesgraph-deploy.log` by default) and print its process id and the log's path. `scripts/deploy-watch.sh [log]` SHALL print the milestone and error lines as they are added to that log, and print `DEPLOY-EXITED` when no `deploy-prod.sh` process is left, which it checks every 15 seconds.

#### Scenario: a detached deploy ends

- **WHEN** the detached deploy finishes while `scripts/deploy-watch.sh` is running
- **THEN** the watcher prints `DEPLOY-EXITED` and stops

### Requirement: Watching the build on the host

`scripts/deploy-watch-remote.sh` SHALL read the host's deploy log every `NOTESGRAPH_WATCH_INTERVAL` seconds (30 by default), ignore a log not written since the watch began, and print each new milestone or error line once. It SHALL print `REMOTE-DEPLOY-DONE` and exit 0 when the log holds `DEPLOY-DONE`, and print "REMOTE-BUILD-GONE (…)" and exit 1 after 3 checks in a row find no `redeploy.sh` process and no `DEPLOY-DONE`.

#### Scenario: the build dies

- **WHEN** the redeploy process is gone for 3 checks in a row and the log has no `DEPLOY-DONE`
- **THEN** the watcher prints `REMOTE-BUILD-GONE` and exits 1

### Requirement: Shipping an image built on a developer's machine

`scripts/deploy-prod-local.sh` SHALL build the server image for `linux/amd64` on the developer's machine as `notesgraph:prod`. With `--build` it SHALL stop there. Otherwise it SHALL send the image to the host (`DEPLOY_HOST`, key in `SSH_KEY`) compressed over SSH (zstd when both sides have it, else gzip), recreate the migration job and the server, start the rest of the stack, delete dangling images and print the HTTP status the production app answers with.

#### Scenario: build only

- **WHEN** `scripts/deploy-prod-local.sh --build` is run
- **THEN** the image is built, the output says "built notesgraph:prod (not shipped)" and the host is not contacted

### Requirement: The one-time cloud setup for deploys

`scripts/prod/setup-github-deploy-aws.sh` SHALL be safe to run again and set up: a host role that allows remote commands and pulling images; a role for the deploy workflow, trusted only for jobs in the repository's `production` environment, that may push images, run remote commands on the host and use the cache bucket; a private cache bucket whose objects expire after 14 days; and a registry rule keeping the newest 10 images. It MUST refuse to replace another role attached to the host.

#### Scenario: run twice

- **WHEN** the script is run a second time
- **THEN** it creates nothing that exists already and ends without an error
