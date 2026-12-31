#!/usr/bin/env bash
#
# The desktop app's Mac checks, on this Mac. CI doesn't run them (GitHub
# rarely has a Mac free), so run this when asked to, or before a Mac release.
#
#   scripts/mac-tests.sh          unit + e2e + package
#   scripts/mac-tests.sh unit     native addon, then the desktop app's unit tests
#   scripts/mac-tests.sh e2e      native addon, web app, then the desktop e2e
#                                 tests (windows open on the screen)
#   scripts/mac-tests.sh package  native addon, web app, then the packaged .app
#
# It tests this checkout: use a worktree for a branch. The app is built as
# canary, as CI does, so it takes neither the installed NotesGraph's data nor
# its notesgraph:// links. For the Intel build use release-desktop.yml.
set -euo pipefail
cd "$(cd "$(dirname "$0")/.." && pwd)"

what="${1:-all}"
case "$what" in
  all | unit | e2e | package) ;;
  *)
    sed -n '3,15s/^# \{0,1\}//p' "$0"
    exit 2
    ;;
esac
if [ "$(uname -sm)" != "Darwin arm64" ]; then
  echo "mac-tests: needs a Mac with Apple silicon" >&2
  exit 2
fi

export BUILD_TYPE=canary NOTESGRAPH_ENV=dev DEPLOYMENT_TYPE=notesgraph
export MACOSX_DEPLOYMENT_TARGET=11.6
unset DEV_SERVER_URL

logs="$(mktemp -d "${TMPDIR:-/tmp}/mac-tests.XXXXXX")"
electron=packages/frontend/apps/electron
addon=packages/frontend/native/notesgraph.darwin-arm64.node
test_data="$HOME/Library/Application Support/@notesgraph"
echo "mac-tests: logs in $logs"

# step <name> <command...>: runs it with its output in a log, shown if it fails.
# The command runs in a shell of its own, so that set -e holds inside it.
step() {
  local name="$1" from=$SECONDS status=0
  shift
  set +e
  (
    set -e
    "$@"
  ) >"$logs/$name.log" 2>&1
  status=$?
  set -e
  if [ "$status" = 0 ]; then
    echo "ok    $name ($((SECONDS - from)) s)"
  else
    echo "FAIL  $name ($((SECONDS - from)) s), the end of $logs/$name.log:"
    tail -40 "$logs/$name.log"
    exit 1
  fi
}

native() {
  # In a worktree this is a link to the main checkout's addon: build beside it.
  if [ -L "$addon" ]; then rm "$addon"; fi
  yarn workspace @notesgraph/native build --target aarch64-apple-darwin
  test -f "$addon"
}

electron_binary() {
  node ./node_modules/electron/install.js
  node -e 'require("fs").accessSync(require("electron"))'
}

web() {
  DISTRIBUTION=desktop yarn notesgraph @notesgraph/electron-renderer build
  rm -rf "$electron/resources/web-static"
  cp -R packages/frontend/apps/electron-renderer/dist "$electron/resources/web-static"
}

# Each test runs an app under a name of its own, whose data stays behind.
test_apps() {
  if [ -d "$test_data" ]; then
    find "$test_data" -maxdepth 1 -name 'electron-test-*' | sort
  fi
}

e2e() {
  local before status=0
  before="$(test_apps)"
  yarn notesgraph @notesgraph-test/notesgraph-desktop e2e --retries=2 --workers=1 || status=$?
  comm -13 <(echo "$before") <(test_apps) | while IFS= read -r dir; do
    if [ -n "$dir" ]; then rm -rf "$dir"; fi
  done
  return "$status"
}

package() {
  local app="$electron/out/canary/NotesGraph-canary-darwin-arm64/NotesGraph-canary.app"
  rm -rf "$app"
  SKIP_BUNDLE=true SKIP_WEB_BUILD=true HOIST_NODE_MODULES=1 SKIP_OSX_SIGN=1 \
    yarn notesgraph @notesgraph/electron package --platform=darwin --arch=arm64
  test -f "$app/Contents/Resources/app.asar"
}

step native native
if [ "$what" = all ] || [ "$what" = unit ]; then
  step unit yarn notesgraph @notesgraph/electron vitest --run
fi
if [ "$what" != unit ]; then
  step electron-binary electron_binary
  step web web
  step layers yarn notesgraph @notesgraph/electron build
fi
if [ "$what" = all ] || [ "$what" = e2e ]; then step e2e e2e; fi
if [ "$what" = all ] || [ "$what" = package ]; then step package package; fi
echo "mac-tests: $what passed"
