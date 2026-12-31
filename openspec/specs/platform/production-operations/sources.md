# platform/production-operations: sources

## Code

- `scripts/prod/deploy-image.sh`: the host side of a workflow deploy: the lock, the landing page, running the redeploy, the outcome check.
- `scripts/prod/redeploy.sh`: the deploy on the host: the server image, the sidecar images, the backup, the migration, the roll, the cleanup.
- `scripts/prod/migrations-changed.sh`: whether this deploy runs a migration the database has not had.
- `scripts/prod/sidecar-hash.sh`: the source hash of each sidecar image.
- `scripts/prod/deploy-info.mjs`: the deploy record the host build writes when it builds the server itself.
- `scripts/prod/setup-github-deploy-aws.sh`: the one-time cloud setup: roles, the cache bucket, the registry rule.
- `.github/workflows/deploy-prod.yml`: the sidecar image jobs, the wait for them, the remote command that rolls the host, the build caches.
- `.github/deployment/node/Dockerfile.selfhost`: the server image and its stages, which the caches and the native stage hash refer to.
- `scripts/ci/s3-cache.sh`: restoring and saving a build cache.
- `scripts/ci/native-stage-hash.sh`: the hash of the image file's stages that build the native addon.
- `scripts/ci/docker-disk.sh`: disk for the image build on the runner.
- `packages/backend/server/scripts/self-host-predeploy.js`: the migration job: private key, failed migrations, schema migrations, the embedding table repair, data migrations.
- `packages/backend/server/scripts/repair-pgvector-embedding-tables.sql`: the SQL the migration job runs after the schema migrations.
- `.docker/selfhost/compose.yml`: the self-host stack kept in the repository; its migration service runs the migration job script. The production host's own compose file is not in the repository.
- `packages/backend/server/scripts/docker-clean.mjs`: pre-compressing bundles, which the local-bundles deploy calls.
- `scripts/deploy-prod.sh`: the deploy from a developer's machine: the worktree check, the merged-to-main check, its modes, the copy, the lock, the remote build.
- `scripts/lib/prod-ssh.sh`: the host and key settings and the step that opens SSH access, shared by `scripts/deploy-prod.sh` and `scripts/prod-exec.sh`.
- `scripts/prod-exec.sh`: running a command on the host, printing a remote file, copying a file with a backup.
- `scripts/deploy-bg.sh`: starting the deploy detached.
- `scripts/deploy-watch.sh`: following the local deploy log.
- `scripts/deploy-watch-remote.sh`: following the deploy log on the host.
- `scripts/deploy-prod-local.sh`: building the image locally and shipping it to the host.
- `tools/link-card-server/Dockerfile`: the link card sidecar image.
- `tools/notesgraph-plugin-server/Dockerfile`: the plugin marketplace sidecar image.
- `tools/agent-runner/Dockerfile`: the agent runner sidecar image.
- `landing/index.html`: the landing page a deploy publishes.

## Tests

None.

## Related specs

- `platform/release-and-deploy`: starting a deploy and a rollback, the workflow's Verify step, the deploy record's content, the APK build and its publishing, the Deployments screen.
- `platform/feature-flags`: the flags listed in the deploy record.
- `capture/link-cards`: what the link card sidecar serves.
- `apps/plugin-platform`: what the plugin marketplace sidecar serves.
- `runners/cloud-agent-runner`: what the agent runner container does, and the version it reports (the sidecar's source hash).
- `capture/research`: the research service the production host also runs.
- `platform/search-index-and-embeddings`: the embedding service the production host also runs.
- `apps/android-app`: the APK the download mode publishes.
- `capture/web-clipper`: the browser extension the download mode zips.

## Requirements with no test

- One deploy at a time on the host.
- The lock in a deploy from a developer's machine.
- The workflow rolls the host by remote command.
- The image deploy publishes the landing page.
- The image deploy reports the outcome.
- Redeploy steps are marked in the log.
- The server image is pulled, or built on the host.
- Prebuilt frontend bundles are checked before use.
- The deploy's build is killed first when memory runs out.
- A sidecar image is reused, pulled or built by its source hash.
- A sidecar image can be forced to rebuild.
- A failed sidecar build does not stop the deploy.
- The sidecar source hash.
- The sources of each sidecar.
- The sidecar hash without git.
- The workflow builds sidecar images only when their sources changed.
- A backup is taken only before a migration that will run.
- Telling whether a migration will run.
- The backup before a migration.
- The migration runs before the roll.
- What the migration job does.
- The roll replaces the server and starts the other services.
- Cleanup after the roll.
- The workflow's build caches are best effort.
- Where a build cache is kept.
- What each build cache is keyed on.
- Caches are saved after the roll and cannot fail the deploy.
- The native stage hash.
- The build runner gets disk for the image build.
- A deploy from a developer's machine ships only main.
- A refused deploy says what is wrong.
- A full deploy is refused from a git worktree.
- The full deploy from a developer's machine.
- Bundles can be built locally.
- The landing-only and download modes.
- Reaching the host over SSH.
- Opening SSH access can fail.
- Running a command on the host.
- A deploy can run detached and be watched.
- Watching the build on the host.
- Shipping an image built on a developer's machine.
- The one-time cloud setup for deploys.

## Open questions

- The stack's own definition is not in the repository: the compose file, the web proxy's config, the environment file and the script that assembles the image on the host live only on the host. Which services exist, their memory and process limits, their networks, their restart rules and their health checks are therefore not specified here. `scripts/prod/agent-runner.md`, `scripts/prod/omniseek-sidecar.md`, `scripts/prod/embedding-sidecar.md` and `scripts/prod/market-sidecar.md` describe them (limits, a restart timer for an unhealthy service, the proxy routes), but they are how-to notes, and nothing checks the host against them. Should that config be kept in the repository?
- Other specs point here for how the sidecars are reached and limited in production. Only their image builds are in code; the rest is in the notes named above.
- `scripts/deploy-prod-local.sh` has no merged-to-main check and takes no deploy lock, and it recreates the migration job and the server together, where `scripts/prod/redeploy.sh` runs the migration first so that a failed one leaves the old server up. Is this script still meant to be used?
- The deploy guide (`.claude/skills/deploy-prod/SKILL.md`) says killing a deploy mid-build is safe because the stack rolls only at the end. In the code the migration runs before the roll, and the lock is held by the remote session, so a killed deploy can stop between a migration and the roll, or leave the build running with the lock held. Which is right?
- The merged-to-main check of `scripts/deploy-prod.sh` also applies to `--landing` and `--download`, which ship only static files and binaries. Meant?
- The download mode names the APK by the version in `package.json`, while the APK workflow has the file name with the version written out. They agree today; a version change would make them publish different files.
- A sidecar whose image could not be built stays on its previous image with only a `WARN` line, and the deploy still ends with `DEPLOY-DONE`. Is a silent stale sidecar acceptable?
- The backup is skipped unless a migration file changed. A data loss caused by server code rather than a migration would have no backup from that deploy. Is there another backup of the database?
- Nothing verifies a backup can be restored, and the dump is kept on the same host as the database.
- `scripts/deploy-mailer.sh`, `scripts/setup-ses-dns.sh` and `scripts/send-test-email.sh` (outbound mail setup on the host and a test mail) belong to no capability in the index and are not specified.
- The header of `scripts/prod/redeploy.sh` says `SKIP_DB_BACKUP=1` bypasses the backup. In the code the backup is still taken; the setting only lets the deploy go on when the dump fails. Which is meant?
- `scripts/deploy-prod.sh` copies the source over the host's build tree and publishes the landing page before it takes the lock, so a second deploy from a developer's machine changes the tree a running build reads. Should the lock come first?
- `scripts/deploy-prod.sh` takes the lock in one SSH session, lets it go, and takes it again in the next. If another deploy takes it in between, the host answers `LOCK-LOST` and builds nothing, and the script's check for `DEPLOY-DONE` then reads the other deploy's log. Is that gap known?
- `scripts/deploy-prod-local.sh` takes the host and key from `DEPLOY_HOST` and `SSH_KEY`, not from `NOTESGRAPH_DEPLOY_HOST` and `NOTESGRAPH_DEPLOY_KEY` as the other scripts do, and its firewall group and region are fixed. Meant?