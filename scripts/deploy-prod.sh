#!/usr/bin/env bash
# Deploy the current working tree to production (app.notesgraph.com).
#
# Usage:
#   ./scripts/deploy-prod.sh              # full deploy: sync + build + restart
#   ./scripts/deploy-prod.sh --landing    # landing page only (seconds)
#   ./scripts/deploy-prod.sh --download   # download page + built binaries (apk/dmg)
#   ./scripts/deploy-prod.sh --download --no-apk   # same, keeping the published apk
#
# The first full deploy on a fresh box takes ~20-30 min (cold caches);
# subsequent deploys reuse yarn/cargo/docker caches and are much faster.
#
# SSH access: the box only allows port 22 from allow-listed IPs, so a rotating
# home IP silently breaks SSH. If SSH is unreachable this script uses the AWS
# CLI to add the current public IP to the box's security group, running
# 'aws login' interactively first if the session has expired. Override targets
# with NOTESGRAPH_DEPLOY_REGION / NOTESGRAPH_DEPLOY_SG.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# A git worktree's .git is a one-line pointer file into this machine's main
# checkout. sync_source would ship it to the box, where the web bundle then
# fails with "Failed to open git repo". A worktree's node_modules is also a
# symlink into the main checkout, so local bundles would build that checkout's
# source instead. --landing and --download don't sync the tree, so they're fine.
if [[ -f "$REPO_ROOT/.git" && " $* " != *" --landing "* && " $* " != *" --download "* ]]; then
  main="$(git -C "$REPO_ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
  echo "!! $REPO_ROOT is a git worktree; run the full deploy from the main checkout${main:+ (${main%/.git})}" >&2
  exit 1
fi

# Prod runs what is merged to main, nothing else. This script ships the
# working tree, so on a task branch, with uncommitted edits, or behind/ahead
# of origin it would put code on prod that never went through a PR and that
# the next release silently takes back out. Merge first (PR into stage, then
# scripts/release.sh, which also deploys), then run this from main if a
# laptop deploy is still needed. NOTESGRAPH_DEPLOY_UNMERGED=1 overrides it,
# for an emergency the user asked for by name.
if [[ "${NOTESGRAPH_DEPLOY_UNMERGED:-}" != "1" ]]; then
  refuse() {
    echo "!! $1" >&2
    echo "!! Deploys ship only what is merged to main: merge the PR into stage, then scripts/release.sh." >&2
    echo "!! (Emergency override, only when the user asks: NOTESGRAPH_DEPLOY_UNMERGED=1)" >&2
    exit 1
  }
  branch="$(git -C "$REPO_ROOT" rev-parse --abbrev-ref HEAD)"
  [[ "$branch" == "main" ]] || refuse "on branch '$branch', not main"
  # The i18n build rewrites its completeness file every run; that's not an edit.
  dirty="$(git -C "$REPO_ROOT" status --porcelain --untracked-files=no -- . \
    ':(exclude)packages/frontend/i18n/src/i18n-completenesses.json')"
  [[ -z "$dirty" ]] || refuse "uncommitted changes would ship:
$dirty"
  git -C "$REPO_ROOT" fetch -q origin main || refuse "couldn't fetch origin/main to compare"
  [[ "$(git -C "$REPO_ROOT" rev-parse HEAD)" == "$(git -C "$REPO_ROOT" rev-parse origin/main)" ]] \
    || refuse "HEAD isn't origin/main (pull, or push what's missing through a PR)"
fi

# HOST / SSH_KEY / SSH plus ssh_probe, ensure_aws_auth, open_ssh_ingress and
# ensure_ssh_access. Shared with scripts/prod-exec.sh so there is one
# implementation of "get me onto the box" rather than two that drift.
# shellcheck source=lib/prod-ssh.sh
. "$REPO_ROOT/scripts/lib/prod-ssh.sh"

VERSION="$(node -p "require('$REPO_ROOT/package.json').version" 2>/dev/null || echo '0.0.0')"
DL_REMOTE="/opt/notesgraph/landing/download"

echo "==> deploying to $HOST"
ensure_ssh_access

# Build the three frontend bundles here instead of on the box.
#
# They are plain JS/CSS - nothing in them is architecture-specific - and this
# machine has several fast cores against the box's two. Measured locally:
# web ~13s, mobile ~11s, admin ~6s.
#
# The server bundle is NOT built here on purpose: it resolves
# ./server-native.<arch>.node, so a local build would embed this machine's
# addon instead of the box's linux/x64 one.
build_frontend_bundles() {
  echo "==> building frontend bundles locally (web, admin, mobile)"
  cd "$REPO_ROOT"
  for pkg in web admin mobile; do
    echo "--> $pkg"
    BUILD_TYPE=stable SELF_HOSTED=true yarn notesgraph bundle -p "@notesgraph/$pkg" \
      || { echo "!! local $pkg bundle failed" >&2; exit 1; }
  done

  # The bundler can exit 0 having produced nothing (same trap redeploy.sh
  # guards against), so check the outputs rather than the exit code.
  for marker in \
    packages/frontend/apps/web/dist/selfhost.html \
    packages/frontend/admin/dist \
    packages/frontend/apps/mobile/dist; do
    [[ -e "$REPO_ROOT/$marker" ]] \
      || { echo "!! local bundle produced no $marker" >&2; exit 1; }
  done

  # Pre-compress here too. The image's /app/static is exactly these three
  # dists, and compressing them on the box cost ~8 min of brotli on two cores.
  # Done here they ride along in the same rsync, and docker-clean.mjs skips any
  # file that already has fresh .br/.gz siblings. Same script, so the settings
  # cannot drift between the two sides.
  echo "==> pre-compressing bundles locally"
  for d in \
    packages/frontend/apps/web/dist \
    packages/frontend/admin/dist \
    packages/frontend/apps/mobile/dist; do
    node "$REPO_ROOT/packages/backend/server/scripts/docker-clean.mjs" \
      --precompress "$REPO_ROOT/$d" \
      || { echo "!! local pre-compression of $d failed" >&2; exit 1; }
  done
}

# Ship those dists. sync_source excludes every dist/, so they need their own
# pass; --delete keeps stale hashed chunks from piling up on the box.
sync_frontend_dists() {
  echo "==> uploading prebuilt frontend bundles"
  for d in \
    packages/frontend/apps/web/dist \
    packages/frontend/admin/dist \
    packages/frontend/apps/mobile/dist; do
    rsync -az --delete -e "ssh -i $SSH_KEY" \
      "$REPO_ROOT/$d/" "ubuntu@$HOST:/home/ubuntu/notes-graph/$d/"
  done
}

sync_source() {
  echo "==> rsync source"
  rsync -az --delete \
    --exclude node_modules --exclude target --exclude '*/dist' --exclude dist \
    --exclude .yarn/cache --exclude .yarn/install-state.gz --exclude out \
    --exclude '.next' --exclude coverage --exclude test-results \
    -e "ssh -i $SSH_KEY" \
    "$REPO_ROOT/" "ubuntu@$HOST:/home/ubuntu/notes-graph/"
  # vendored dist committed to git — the global '*/dist' exclude above would drop it
  rsync -az -e "ssh -i $SSH_KEY" \
    "$REPO_ROOT/packages/common/theme/dist/" \
    "ubuntu@$HOST:/home/ubuntu/notes-graph/packages/common/theme/dist/"
}

deploy_landing() {
  echo "==> landing page"
  scp -q -i "$SSH_KEY" "$REPO_ROOT/landing/index.html" "ubuntu@$HOST:/opt/notesgraph/landing/index.html"
  # sw.js + manifest.json + icons make the landing page installable/offline —
  # see landing/sw.js. Shared with the download page (same origin/scope).
  scp -q -i "$SSH_KEY" "$REPO_ROOT/landing/sw.js" "ubuntu@$HOST:/opt/notesgraph/landing/sw.js"
  scp -q -i "$SSH_KEY" "$REPO_ROOT/landing/manifest.json" "ubuntu@$HOST:/opt/notesgraph/landing/manifest.json"
  "${SSH[@]}" "mkdir -p /opt/notesgraph/landing/icons"
  scp -q -i "$SSH_KEY" "$REPO_ROOT"/landing/icons/* "ubuntu@$HOST:/opt/notesgraph/landing/icons/"
  # Privacy policy. Google's OAuth verification requires one reachable on the
  # same domain as the app, so it ships with the landing page rather than
  # living somewhere that can drift out of date.
  "${SSH[@]}" "mkdir -p /opt/notesgraph/landing/privacy /opt/notesgraph/landing/terms"
  scp -q -i "$SSH_KEY" "$REPO_ROOT/landing/privacy/index.html" "ubuntu@$HOST:/opt/notesgraph/landing/privacy/index.html"
  scp -q -i "$SSH_KEY" "$REPO_ROOT/landing/terms/index.html" "ubuntu@$HOST:/opt/notesgraph/landing/terms/index.html"
  echo "==> landing deployed"
}

# Publish the download page and whatever built binaries exist locally, named to
# match the versioned links in landing/download/index.html. Only uploads files
# that are actually present, so it works before every platform has been built.
deploy_download() {
  echo "==> download page + binaries (v$VERSION)"
  "${SSH[@]}" "mkdir -p $DL_REMOTE"
  scp -q -i "$SSH_KEY" "$REPO_ROOT/landing/download/index.html" \
    "ubuntu@$HOST:$DL_REMOTE/index.html"
  # download/index.html references /manifest.json, /sw.js, /icons/* at site
  # root (shared with the home page) — make sure they're present even if
  # --download is run standalone, without --landing having run first.
  scp -q -i "$SSH_KEY" "$REPO_ROOT/landing/sw.js" "ubuntu@$HOST:/opt/notesgraph/landing/sw.js"
  scp -q -i "$SSH_KEY" "$REPO_ROOT/landing/manifest.json" "ubuntu@$HOST:/opt/notesgraph/landing/manifest.json"
  "${SSH[@]}" "mkdir -p /opt/notesgraph/landing/icons"
  scp -q -i "$SSH_KEY" "$REPO_ROOT"/landing/icons/* "ubuntu@$HOST:/opt/notesgraph/landing/icons/"

  # Android — an unsigned debug APK for sideloading, not a Play Store release.
  # Channel matters: the download page points people at this box, and the box
  # IS the stable server (app.notesgraph.com), so a canary APK here sends the
  # app at canary.notesgraph.com and login/preflight fails. Publish the
  # channel we were asked for, defaulting to stable, and keep a backup +
  # atomic swap so a half-finished 150MB upload can't be served.
  local apk_channel="${BUILD_TYPE:-stable}"
  local apk="$REPO_ROOT/packages/frontend/apps/android/App/app/build/outputs/apk/$apk_channel/debug/app-$apk_channel-debug.apk"
  # CI (build-apk.yml) publishes the APK on every release. --no-apk keeps an
  # older local build from replacing it when only the dmg is being published.
  if [[ "$NO_APK" == "1" ]]; then
    echo "==> android apk left as published (--no-apk)"
  elif [[ -f "$apk" ]]; then
    local dl_apk="$DL_REMOTE/notesgraph-$VERSION-android.apk"
    echo "==> android apk [$apk_channel] ($(du -h "$apk" | cut -f1)) -> notesgraph-$VERSION-android.apk"
    scp -i "$SSH_KEY" "$apk" "ubuntu@$HOST:$dl_apk.new"
    "${SSH[@]}" "cp -f $dl_apk $dl_apk.prev 2>/dev/null; mv -f $dl_apk.new $dl_apk && chmod 644 $dl_apk"
  else
    echo "!! android apk not found — skipping ($apk)"
  fi

  # macOS — a dmg from `electron-forge make` (only present if you ran make, not package).
  # Sort newest-first and skip any pre-rebrand AFFiNE*.dmg left in the output dir.
  local dmg
  dmg="$(ls -t "$REPO_ROOT"/packages/frontend/apps/electron/out/*/make/*.dmg 2>/dev/null | grep -iv '/AFFiNE[^/]*\.dmg$' | head -1 || true)"
  if [[ -n "${dmg:-}" && -f "$dmg" ]]; then
    echo "==> macos dmg -> notesgraph-$VERSION-macos-arm64.dmg"
    scp -i "$SSH_KEY" "$dmg" "ubuntu@$HOST:$DL_REMOTE/notesgraph-$VERSION-macos-arm64.dmg"
  fi

  # NotesGraph Web Clipper — package the unpacked MV3 extension as a zip the
  # download page serves for "Load unpacked".
  local clipper_dir="$REPO_ROOT/tools/clipper-extension"
  local clipper_zip="/tmp/notesgraph-web-clipper.zip"
  if [[ -d "$clipper_dir" ]] && command -v zip >/dev/null 2>&1; then
    rm -f "$clipper_zip"
    ( cd "$clipper_dir" && zip -q -r "$clipper_zip" . -x 'smoke-test.mjs' 'README.md' '.DS_Store' )
    echo "==> web clipper ($(du -h "$clipper_zip" | cut -f1)) -> notesgraph-web-clipper.zip"
    scp -q -i "$SSH_KEY" "$clipper_zip" "ubuntu@$HOST:$DL_REMOTE/notesgraph-web-clipper.zip"
  else
    echo "!! web clipper not packaged (missing dir or zip) — skipping"
  fi

  echo "==> download deployed -> https://notesgraph.com/download"
}

# Opt-in: build the frontend bundles here and ship them, rather than rebuilding
# them on the box. Off by default - the all-on-box path stays the safe default.
LOCAL_BUNDLES=0
if [[ "${1:-}" == "--local-bundles" ]]; then
  LOCAL_BUNDLES=1
  shift
fi

if [[ "${1:-}" == "--landing" ]]; then
  deploy_landing
  exit 0
fi

if [[ "${1:-}" == "--download" ]]; then
  NO_APK=0
  case "${2:-}" in
    "") ;;
    --no-apk) NO_APK=1 ;;
    *)
      echo "!! unknown option after --download: $2 (expected --no-apk)" >&2
      exit 1
      ;;
  esac
  deploy_download
  exit 0
fi

if [[ "$LOCAL_BUNDLES" == "1" ]]; then
  build_frontend_bundles
fi

sync_source
if [[ "$LOCAL_BUNDLES" == "1" ]]; then
  sync_frontend_dists
fi
deploy_landing

# Concurrency guard: the box has only ~7.6 GB RAM and each full build runs
# three node bundlers at a 6 GB heap — two overlapping builds OOM'd the OS
# and took prod down (2026-07-20). Take an flock-based lock on the box so a
# second full deploy fails fast instead of racing the first.
echo "==> acquiring remote build lock"
if ! "${SSH[@]}" 'exec 9>/tmp/notesgraph-deploy.lock; flock -n 9 || exit 17; echo locked' 2>/dev/null | grep -q locked; then
  echo "!! another deploy is already building on the box (/tmp/notesgraph-deploy.lock)." >&2
  echo "   Wait for it to finish (watch /home/ubuntu/deploy.log) or clear a stale lock." >&2
  exit 1
fi

echo "==> remote build + restart (log: /home/ubuntu/deploy.log on the box)"
# Hold the lock for the whole remote build so a concurrent deploy is blocked.
# Runs the version-controlled scripts/prod/redeploy.sh (rsynced above), which
# also takes a pre-migration DB + config backup into /opt/notesgraph/backups.
"${SSH[@]}" 'exec 9>/tmp/notesgraph-deploy.lock; flock -n 9 || { echo "LOCK-LOST"; exit 17; }; NOTESGRAPH_SKIP_FRONTEND_BUNDLES='"$LOCAL_BUNDLES"' bash /home/ubuntu/notes-graph/scripts/prod/redeploy.sh 2>&1 | tee /home/ubuntu/deploy.log | grep -E "^===|BUILD-ALL-DONE|DEPLOY-DONE|Error|error TS|FAILED" || true'

# redeploy.sh aborts on build failure (set -e), but the grep pipeline above
# swallows its exit code — gate on the completion marker so a failed build
# can't masquerade as a successful deploy.
if ! "${SSH[@]}" 'grep -q "DEPLOY-DONE" /home/ubuntu/deploy.log'; then
  echo "!! remote build FAILED — prod still runs the previous build. Last errors:" >&2
  "${SSH[@]}" 'grep -iE "error|ERROR" /home/ubuntu/deploy.log | tail -10' >&2 || true
  exit 1
fi

echo "==> verifying"
"${SSH[@]}" 'docker compose -f /opt/notesgraph/compose.yml --env-file /opt/notesgraph/.env ps --format "table {{.Name}}\t{{.Status}}"'
curl -s -o /dev/null -w "app.notesgraph.com -> HTTP %{http_code}\n" --max-time 15 https://app.notesgraph.com || echo "(app URL not reachable yet — DNS/TLS pending?)"
echo "==> done"
