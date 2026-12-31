#!/usr/bin/env bash
#
# Run this checkout's own web app and drive it, to verify a change in the real
# UI. Each checkout gets its own dev-server port, Chrome profile, CDP port and
# evidence folder under .verify/, so a run never drives another checkout's
# server on :8080. The verify-notes-graph skill
# (.claude/skills/verify-notes-graph/SKILL.md) says when to use each command.
#
#   scripts/verify-app.sh launch [web|mobile]   # start this checkout's server and Chrome
#   scripts/verify-app.sh doctor                # check the server and Chrome are this checkout's
#   scripts/verify-app.sh open <path>           # navigate; "@/journals" = this workspace's /journals
#   scripts/verify-app.sh eval '<js>'           # run JS in the page, print the JSON result
#   scripts/verify-app.sh type '<text>' [sel]   # type into the focused element (or sel)
#   scripts/verify-app.sh run start [label]     # begin a run: .verify/evidence/<time>[-label]/,
#                                               #   then a precheck
#   scripts/verify-app.sh precheck              # probe the server, Chrome and a backend on :3010
#                                               #   into the run's precheck.json
#   scripts/verify-app.sh check <id>            # the drive commands that follow belong to check
#                                               #   <id>; they go to the run's drive.jsonl
#   scripts/verify-app.sh shot <name> [path]    # the run's next step folder NNN-<name>/:
#                                               #   <name>.png, <name>.html (stays local),
#                                               #   <name>.console.json (errors since the last shot)
#   scripts/verify-app.sh run pass              # end the run, keep every step
#   scripts/verify-app.sh run fail [step]       # end it, keep the failed step (default: the
#                                               #   last) and one either side
#   scripts/verify-app.sh coverage [run]        # changed files since the merge-base, tests left
#                                               #   out, and the checks claims.json maps to each
#   scripts/verify-app.sh report [run]          # each check's verdict, Proven / Behaviour / Ran /
#                                               #   Covered, and Not checked; writes report.md
#   scripts/verify-app.sh reset                 # fresh browser data (a new local workspace)
#   scripts/verify-app.sh e2e <spec> [args]     # run tests/notesgraph-local specs on this server
#   scripts/verify-app.sh cleanup               # stop the server and Chrome this checkout started
#   scripts/verify-app.sh env                   # print ports, paths and the API target
#
# Compare against base, run by hand only, when a check's verdict is in doubt:
#
#   scripts/verify-app.sh compare up [branch]   # the merge-base with origin/stage (or the branch)
#                                               #   in its own worktree, port, Chrome and .verify/base/
#   scripts/verify-app.sh compare run [id ...]  # replay the run's recorded checks on it; its
#                                               #   shots and drive.log go to <run>/base/
#   scripts/verify-app.sh compare report        # label each check from both sides; writes compare.md
#   scripts/verify-app.sh compare down          # stop the base app, remove its worktree
#   scripts/verify-app.sh --base <command>      # run open, eval, shot, ... on the base app
#
# The page's API calls go to a backend on :3010 when one answers there, else
# to DEV_API_TARGET (default https://app.notesgraph.com) without cookies: a
# signed-out app with a local workspace. A DEV_API_TARGET on localhost (this
# worktree's own backend on another port) keeps them, so it can be signed in to.
#
# A run folder's checks.json, claims.json and results.json are written by
# whoever drives it; scripts/lib/verify-report.mjs has their shapes.
set -euo pipefail
TOOLS="$(cd "$(dirname "$0")/.." && pwd -P)" # this checkout, whose scripts run
SELF="$TOOLS/scripts/verify-app.sh"
BASE_STATE="$TOOLS/.verify/base"

fail() { echo "FAIL: $*" >&2; exit 1; }

# --base points a command at compare's base app: its worktree is the checkout
# the app runs from, and its ports, Chrome profile and logs are in .verify/base.
ON_BASE=""
if [ "${1:-}" = --base ]; then
  shift
  ON_BASE=1
  ROOT="$(cat "$BASE_STATE/worktree" 2>/dev/null)" || fail "no base is up (run: $0 compare up)"
  if [ -d "$ROOT" ]; then
    ROOT="$(cd "$ROOT" && pwd -P)" # the server reports its real path (/private/var/... on a Mac)
  else
    # Its Chrome and ports are still on record; cleanup stops what it can.
    [ "${1:-}" = cleanup ] || fail "the base worktree $ROOT is gone (run: $0 compare down, then compare up)"
  fi
  DIR="$BASE_STATE"
else
  ROOT="$TOOLS"
  DIR="$ROOT/.verify"
fi
cd "$ROOT" 2>/dev/null || cd "$TOOLS"

STATE="$DIR/state.env"
EVIDENCE="$DIR/evidence"
# This checkout's dev helper drives Chrome; the app checkout's own copy
# starts its server, since it serves the checkout it sits in.
DEBUG="$TOOLS/scripts/debug-local-web-dev.sh"
SERVE="$ROOT/scripts/debug-local-web-dev.sh"
EVIDENCE_JS="$TOOLS/scripts/lib/verify-evidence.mjs"
REPORT_JS="$TOOLS/scripts/lib/verify-report.mjs"
PROFILE="$DIR/chrome"
RUN_FILE="$DIR/run"              # the current run's folder
CHECK_FILE="$DIR/check"          # the check the drive commands belong to
CONSOLE_LOG="$DIR/console.jsonl" # every console error the page logged
CONSOLE_PID="$DIR/console.pid"

rel() { printf '%s' "${1#"$TOOLS"/}"; }

port_free() { ! lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
pick_port() {
  local p
  for ((p = $1; p < $1 + 100; p++)); do
    port_free "$p" && { echo "$p"; return 0; }
  done
  return 1
}

load_state() {
  [ -f "$STATE" ] || return 1
  # shellcheck disable=SC1090
  . "$STATE"
}

# A debug-local-web-dev.sh, pointed at this checkout's port, profile and folders.
with_dev_env() {
  DEV_PORT="$PORT" DEV_APP="$APP" DEV_LOG="$DIR/dev.log" \
    DEV_API_TARGET="$API_TARGET" DISABLE_DEV_OVERLAY=true \
    CDP_PORT="$CDP_PORT" CHROME_PROFILE="$PROFILE" CDP_MATCH="localhost:$PORT" \
    SHOT_DIR="$EVIDENCE" "$@"
}
dbg() { with_dev_env "$DEBUG" "$@"; }

# The checkout the server on $PORT says it runs from (empty when nothing
# answers, or when the server predates /__checkout and returns the app page).
served_root() {
  curl -s --max-time 5 "http://localhost:$PORT/__checkout" 2>/dev/null |
    jq -r '.root // empty' 2>/dev/null || true
}

proc_cwd() { lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1; }

check_server() {
  local root real
  root="$(served_root)"
  [ -n "$root" ] || fail ":$PORT does not answer /__checkout: nothing runs there, or it is a server from before that route (not this checkout's)"
  real="$(cd "$root" 2>/dev/null && pwd -P || echo "$root")"
  [ "$real" = "$ROOT" ] || fail ":$PORT serves $root, not this checkout ($ROOT)"
}

check_page() {
  dbg cdp >/dev/null 2>&1 || fail "no debug Chrome for this checkout (run: $0 launch)"
  local href
  href="$(dbg eval 'location.href' | jq -r '.')"
  case "$href" in
    "http://localhost:$PORT"/* | "http://localhost:$PORT") ;;
    *) fail "the debug Chrome shows $href, not http://localhost:$PORT" ;;
  esac
  ensure_console_log
  printf '%s' "$href"
}

console_log_running() {
  local pid
  pid="$(cat "$CONSOLE_PID" 2>/dev/null)" || return 1
  [ -n "$pid" ] && ps -p "$pid" -o command= 2>/dev/null | grep -q cdp-console-log
}

# Keep a process attached to the page that logs its console errors, so each
# shot can save the ones since the previous shot. It exits with Chrome (a
# reset or cleanup) and starts again on the next command.
ensure_console_log() {
  console_log_running && return 0
  local ready="$DIR/console.ready" i
  rm -f "$ready"
  CDP_WS="$(cat "$PROFILE.ws")" CDP_MATCH="localhost:$PORT" \
    nohup node "$TOOLS/scripts/lib/cdp-console-log.mjs" "$CONSOLE_LOG" "$ready" \
    >>"$DIR/console-log.err" 2>&1 </dev/null &
  echo $! >"$CONSOLE_PID"
  disown 2>/dev/null || true
  for ((i = 0; i < 25; i++)); do
    [ -s "$ready" ] && return 0
    sleep 0.2
  done
  echo "warning: the console logger did not attach (see $(rel "$DIR")/console-log.err); shots will have no console errors" >&2
}

stop_console_log() {
  if console_log_running; then kill "$(cat "$CONSOLE_PID")" 2>/dev/null || true; fi
  rm -f "$CONSOLE_PID" "$DIR/console.ready"
}

current_run() {
  local run
  run="$(cat "$RUN_FILE" 2>/dev/null)" || return 1
  [ -n "$run" ] && [ -d "$run" ] && printf '%s' "$run"
}

# A new run folder; the console errors before it belong to no step. The
# precheck goes in it before any check is driven.
run_start() {
  local label="${1:-}" id run n=1
  case "$label" in *[!A-Za-z0-9._-]*) fail "a run label uses letters, digits, . _ - only" ;; esac
  id="$(date '+%Y%m%d-%H%M%S')${label:+-$label}"
  run="$EVIDENCE/$id"
  while [ -e "$run" ]; do n=$((n + 1)); run="$EVIDENCE/$id-$n"; done
  mkdir -p "$run"
  if [ -f "$CONSOLE_LOG" ]; then wc -c <"$CONSOLE_LOG" | tr -d ' ' >"$run/.console-offset"; fi
  printf '%s\n' "$run" >"$RUN_FILE"
  rm -f "$CHECK_FILE"
  echo "run $(rel "$run")"
  precheck "$run"
}

run_end() {
  local result="${1:-}" run
  run="$(current_run)" || fail "no run is going (start one with: $0 run start [label])"
  case "$result" in
    pass)
      echo "passed" >"$run/result.txt"
      echo "run $(rel "$run") passed; kept every step"
      ;;
    fail) node "$EVIDENCE_JS" fail "$run" "${2:-}" ;;
    *) fail "run takes start, pass or fail, not $result" ;;
  esac
  rm -f "$RUN_FILE" "$CHECK_FILE"
}

# Probe each part a check can depend on, before anything is judged, into the
# run's precheck.json and prechecks/<part>.log: the server (it answers
# /__checkout with this checkout), Chrome (its page is on that server) and
# the backend (a backend on :3010, or DEV_API_TARGET, answers /info). The
# report makes a check that needs a down part "could not run", never failed.
precheck() {
  local run="$1" logs="$1/prechecks" server=down chrome=down backend=down root href code part
  mkdir -p "$logs"
  if ! load_state; then
    for part in server chrome backend; do echo "nothing launched in this checkout" >"$logs/$part.log"; done
  else
    root="$(served_root)"
    [ -z "$root" ] || root="$(cd "$root" 2>/dev/null && pwd -P || echo "$root")"
    [ "$root" = "$ROOT" ] && server=ok
    printf 'GET http://localhost:%s/__checkout: %s\nthis checkout: %s\n' "$PORT" "${root:-no answer}" "$ROOT" >"$logs/server.log"

    href=""
    if dbg cdp >/dev/null 2>&1; then href="$(dbg eval 'location.href' 2>/dev/null | jq -r '.' 2>/dev/null || true)"; fi
    case "$href" in "http://localhost:$PORT" | "http://localhost:$PORT"/*) chrome=ok ;; esac
    printf 'debug Chrome on CDP :%s shows: %s\n' "$CDP_PORT" "${href:-nothing (no Chrome, or no page)}" >"$logs/chrome.log"

    case "$API_TARGET" in
      https://app.notesgraph.com)
        echo "the page's API goes to $API_TARGET without cookies: signed out, no backend" >"$logs/backend.log"
        ;;
      *)
        code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "${API_TARGET:-http://localhost:3010}/info" 2>/dev/null || true)"
        [ "$code" = 200 ] && backend=ok
        echo "GET ${API_TARGET:-http://localhost:3010}/info: ${code:-no answer}" >"$logs/backend.log"
        ;;
    esac
  fi
  node "$REPORT_JS" precheck-write "$run" "server=$server" "chrome=$chrome" "backend=$backend"
  echo "precheck: server $server, chrome $chrome, backend $backend ($(rel "$run")/precheck.json)"
}

# The drive commands that follow belong to check <id>; with no id, to none.
check_start() {
  local id="${1:-}" run
  run="$(current_run)" || fail "no run is going (start one with: $0 run start [label])"
  if [ -z "$id" ]; then
    rm -f "$CHECK_FILE"
    echo "no check: drive commands are not recorded"
    return 0
  fi
  case "$id" in *[!A-Za-z0-9._-]*) fail "a check id uses letters, digits, . _ - only" ;; esac
  printf '%s\n' "$id" >"$CHECK_FILE"
  echo "check $id: open, eval, type, shot, reset and e2e go to $(rel "$run")/drive.jsonl until the next check"
}

# Note a drive command and its exit status under the current check, for
# compare to replay on the base app. VERIFY_NO_RECORD=1 is for scripts
# driving the app for their own reasons (explore-app.sh).
record() {
  local status="$1" run check
  shift
  [ -z "$ON_BASE" ] || return 0
  [ "${VERIFY_NO_RECORD:-}" != 1 ] || return 0
  run="$(current_run)" || return 0
  check="$(cat "$CHECK_FILE" 2>/dev/null)" || return 0
  [ -n "$check" ] || return 0
  node "$REPORT_JS" record "$run/drive.jsonl" "$check" "$status" "$@" || true
}

# The run a report is about: the one named (a folder, or a run id under
# .verify/evidence), else the current one, else the latest.
pick_run() {
  local run="${1:-}"
  if [ -n "$run" ]; then
    [ -d "$run" ] || run="$EVIDENCE/$run"
    [ -d "$run" ] || fail "no run folder $1"
  else
    run="$(current_run)" || run="$(find "$EVIDENCE" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | tail -1 || true)"
    [ -n "$run" ] || fail "no run in $(rel "$EVIDENCE") (start one with: $0 run start [label])"
  fi
  (cd "$run" && pwd -P)
}

doctor() {
  load_state || fail "nothing launched in this checkout (run: $0 launch)"
  check_server
  echo "ok  server :$PORT runs from $ROOT ($APP)"
  echo "ok  API: ${API_TARGET:-http://localhost:3010 (a local backend)}"
  local href
  href="$(check_page)"
  echo "ok  Chrome (CDP :$CDP_PORT, profile $(rel "$PROFILE")) shows $href"
}

wait_served() {
  local i
  for ((i = 1; i <= 60; i++)); do
    [ "$(served_root)" = "$ROOT" ] && return 0
    sleep 2
  done
  fail "no answer from /__checkout on :$PORT after 120s (see $(rel "$DIR")/dev.log)"
}

launch() {
  local app="${1:-web}"
  case "$app" in
    web) app=@notesgraph/web ;;
    mobile) app=@notesgraph/mobile ;;
    *) fail "launch takes web or mobile, not $app" ;;
  esac
  mkdir -p "$DIR" "$EVIDENCE"
  if load_state; then
    [ "$APP" = "$app" ] || fail "$APP is launched here already; run $0 cleanup first"
  else
    PORT="$(pick_port 8090)" || fail "no free port in 8090-8189"
    CDP_PORT="$(pick_port 9340)" || fail "no free port in 9340-9439"
    APP="$app"
    if [ -n "${DEV_API_TARGET:-}" ]; then
      API_TARGET="$DEV_API_TARGET"
    elif [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://localhost:3010/info 2>/dev/null)" = 200 ]; then
      API_TARGET=""
    else
      API_TARGET="https://app.notesgraph.com"
    fi
    printf 'PORT=%s\nCDP_PORT=%s\nAPP=%s\nAPI_TARGET=%s\n' \
      "$PORT" "$CDP_PORT" "$APP" "$API_TARGET" >"$STATE"
  fi

  if [ "$(served_root)" != "$ROOT" ]; then
    port_free "$PORT" || fail ":$PORT is held by another process; run $0 cleanup to pick new ports"
    with_dev_env "$SERVE" start
    wait_served
  fi
  echo "server :$PORT is this checkout's; waiting for the first build"
  dbg wait 150
  dbg inspect /
  doctor
}

# Expand "@/x" to "/workspace/<id>/x" for the workspace the page is on.
expand_path() {
  local path="$1" ws
  case "$path" in
    @/*)
      ws="$(dbg eval "(location.pathname.match(/^\\/workspace\\/([^/]+)/) || [])[1] || ''" | jq -r '.')"
      [ -n "$ws" ] || fail "the page is not in a workspace yet; open / and wait, then retry"
      printf '/workspace/%s/%s' "$ws" "${path#@/}"
      ;;
    /*) printf '%s' "$path" ;;
    *) fail "a path starts with / or @/, not: $path" ;;
  esac
}

open_path() {
  load_state || fail "nothing launched in this checkout (run: $0 launch)"
  check_server
  check_page >/dev/null
  local path
  path="$(expand_path "$1")"
  dbg eval "(() => { location.assign('http://localhost:$PORT$path'); return 'ok'; })()" >/dev/null
  sleep 2
  echo "opened $(dbg eval 'location.href' | jq -r '.')"
}

shot() {
  local name="${1:?shot needs a name, e.g. before-1}" path="${2:-}"
  case "$name" in *[!A-Za-z0-9._-]*) fail "a shot name uses letters, digits, . _ - only" ;; esac
  load_state || fail "nothing launched in this checkout (run: $0 launch)"
  check_server
  check_page >/dev/null
  [ -z "$path" ] || open_path "$path" >/dev/null
  local run step dir href commit errors
  if ! run="$(current_run)"; then
    run_start
    run="$(current_run)"
  fi
  step="$(node "$EVIDENCE_JS" next-step "$run" "$name")"
  dir="$run/$step"
  mkdir -p "$dir"
  SHOT_HTML="$dir/$name.html" dbg shot "$dir/$name.png" >/dev/null
  errors="$(node "$EVIDENCE_JS" console-since "$CONSOLE_LOG" "$run/.console-offset" "$dir/$name.console.json")"
  href="$(dbg eval 'location.href' | jq -r '.')"
  commit="$(git rev-parse --short HEAD)"
  [ -z "$(git status --porcelain --untracked-files=no)" ] || commit="$commit+uncommitted"
  printf '%s\t%s\t%s\t%s\t%s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$step" "$commit" "$href" "$errors" >>"$run/index.tsv"
  echo "wrote $(rel "$dir")/ ($name.png, $name.html, $name.console.json: $errors error(s); $href, $commit)"
}

stop_chrome() {
  stop_console_log
  if pkill -f -- "--user-data-dir=$PROFILE" 2>/dev/null; then echo "stopped this checkout's debug Chrome"; fi
  rm -f "$PROFILE.ws"
}

# The dev server's processes: every process started from this checkout's
# directory whose command line runs this app's dev server.
server_pids() {
  local pid
  for pid in $(pgrep -f -- "-p ${APP}" 2>/dev/null || true); do
    # An if, not `&&`: another checkout's server listed last must not make
    # this function fail, which under set -e and pipefail ends cleanup early.
    if [ "$(proc_cwd "$pid")" = "$ROOT" ]; then echo "$pid"; fi
  done
}

cleanup() {
  load_state || { echo "nothing launched in this checkout"; return 0; }
  stop_chrome
  local pids
  pids="$(server_pids | tr '\n' ' ')"
  if [ -n "${pids// /}" ]; then
    # shellcheck disable=SC2086
    kill $pids 2>/dev/null || true
    sleep 2
    # shellcheck disable=SC2086
    kill -9 $pids 2>/dev/null || true
    echo "stopped this checkout's dev server (pids $pids)"
  fi
  port_free "$PORT" || echo "warning: :$PORT is still held: $(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN | tail -n +2)" >&2
  rm -rf "$PROFILE" "$STATE" "$RUN_FILE" "$CHECK_FILE" "$CONSOLE_LOG"
  [ -n "$ON_BASE" ] || echo "evidence kept in .verify/evidence"
}

# Why the base app could not run, kept with the run for compare report.
base_down() {
  printf '%s\n' "$2" >"$1/base/could-not-run.txt"
  fail "base could not run: $2 (run: $0 compare down)"
}

# The merge-base in a worktree of its own, launched on its own port and
# Chrome with this checkout's API target. Its side of the run is <run>/base/.
compare_up() {
  local base sha label run wt app=web api="${DEV_API_TARGET:-}" status=0
  [ ! -e "$BASE_STATE/worktree" ] || fail "a base is up already in $(cat "$BASE_STATE/worktree") (run: $0 compare down)"
  run="$(pick_run)"
  base="$(node "$REPORT_JS" base "$ROOT" "${1:-}")"
  sha="${base%%$'\t'*}"
  label="${base#*$'\t'}"
  if load_state; then
    [ "$APP" != @notesgraph/mobile ] || app=mobile
    api="$API_TARGET"
  fi
  wt="$(mktemp -d "${TMPDIR:-/tmp}/notesgraph-verify-base-XXXXXX")"
  rmdir "$wt" # git worktree add makes it
  git worktree add --quiet --detach "$wt" "$sha"
  wt="$(cd "$wt" && pwd -P)"
  mkdir -p "$BASE_STATE" "$run/base"
  printf '%s\n' "$wt" >"$BASE_STATE/worktree"
  printf '%s\n' "$run/base" >"$BASE_STATE/run"
  printf 'ref %s\nsha %s\n' "$label" "$sha" >"$run/base/base.txt"
  rm -f "$run/base/could-not-run.txt"
  echo "base ${sha:0:12} ($label) checked out in $wt, for run $(rel "$run")"
  "$wt/scripts/worktree-setup.sh" >"$BASE_STATE/setup.log" 2>&1 ||
    base_down "$run" "its dependencies did not link: $(tail -1 "$BASE_STATE/setup.log")"
  echo "linked its dependencies; launching it on a port of its own"
  DEV_API_TARGET="$api" "$SELF" --base launch "$app" 2>&1 | tee "$BASE_STATE/launch.log" || status=$?
  [ "$status" = 0 ] || base_down "$run" "launch failed: $(tail -1 "$BASE_STATE/launch.log")"
  echo "base app up; replay the run's checks on it with: $0 compare run"
}

# The run's recorded checks, replayed on the base app after its precheck.
compare_run() {
  local run
  run="$(cat "$BASE_STATE/run" 2>/dev/null)" || fail "no base is up (run: $0 compare up)"
  run="${run%/base}"
  [ ! -f "$run/base/could-not-run.txt" ] || fail "the base could not run: $(cat "$run/base/could-not-run.txt")"
  "$SELF" --base precheck
  node "$REPORT_JS" replay "$run" "$SELF" "$@"
  echo "read each shot in $(rel "$run")/base/ and its drive.log, write $(rel "$run")/base/results.json as for this side, then: $0 compare report"
}

compare_down() {
  local wt
  wt="$(cat "$BASE_STATE/worktree" 2>/dev/null)" || { echo "no base is up"; return 0; }
  "$SELF" --base cleanup || true
  if [ -d "$wt" ]; then
    git worktree remove --force "$wt" 2>/dev/null || echo "warning: git did not remove $wt; remove it by hand" >&2
  fi
  git worktree prune
  rm -rf "$BASE_STATE"
  echo "removed the base worktree $wt; its side of the run stays in the run's base/ folder"
}

# Drive commands run under a check are recorded with their exit status.
case "${1:-}" in
  open | eval | type | shot | reset | e2e)
    DRIVE=("$@")
    trap 'record "$?" "${DRIVE[@]}"' EXIT
    ;;
  run | check | coverage | report | compare)
    [ -z "$ON_BASE" ] || fail "$1 is not a --base command"
    ;;
esac

case "${1:-}" in
  launch) launch "${2:-web}" ;;
  doctor) doctor ;;
  open) open_path "${2:?open needs a path, e.g. @/journals}" ;;
  eval)
    load_state || fail "nothing launched in this checkout (run: $0 launch)"
    check_server
    check_page >/dev/null
    dbg eval "${2:?eval needs a JS expression}"
    ;;
  type)
    load_state || fail "nothing launched in this checkout (run: $0 launch)"
    check_server
    check_page >/dev/null
    dbg type "${2?type needs text}" "${3:-}"
    ;;
  shot) shot "${2:-}" "${3:-}" ;;
  run)
    case "${2:-}" in
      start)
        mkdir -p "$EVIDENCE"
        run_start "${3:-}"
        ;;
      *) run_end "${2:-}" "${3:-}" ;;
    esac
    ;;
  reset)
    load_state || fail "nothing launched in this checkout (run: $0 launch)"
    check_server
    stop_chrome
    rm -rf "$PROFILE"
    dbg inspect /
    echo "fresh browser data; the app makes a new local workspace on first open"
    ;;
  e2e)
    load_state || fail "nothing launched in this checkout (run: $0 launch)"
    [ "$APP" = @notesgraph/web ] || fail "e2e runs the web suite; launch web, not $APP"
    check_server
    shift
    [ $# -gt 0 ] || fail "e2e needs a spec, e.g. tests/notesgraph-local/e2e/journal-weather.spec.ts"
    # This checkout's specs, whichever app they run against.
    cd "$TOOLS"
    PLAYWRIGHT_CORE_URL="http://localhost:$PORT" "$TOOLS/node_modules/.bin/playwright" test \
      -c "$TOOLS/tests/notesgraph-local/playwright.config.ts" "$@"
    ;;
  precheck)
    run="$(current_run)" || fail "no run is going (start one with: $0 run start [label])"
    precheck "$run"
    ;;
  check) check_start "${2:-}" ;;
  coverage | report)
    run="$(pick_run "${2:-}")"
    node "$REPORT_JS" "$1" "$run" "$ROOT"
    ;;
  compare)
    case "${2:-}" in
      up) compare_up "${3:-}" ;;
      run)
        shift 2
        compare_run "$@"
        ;;
      report)
        run="$(pick_run "${3:-}")"
        node "$REPORT_JS" compare "$run"
        ;;
      down) compare_down ;;
      *) fail "compare takes up, run, report or down, not ${2:-nothing}" ;;
    esac
    ;;
  cleanup) cleanup ;;
  env)
    load_state || fail "nothing launched in this checkout (run: $0 launch)"
    printf 'checkout   %s\napp        %s\nserver     http://localhost:%s\nAPI        %s\nCDP        :%s\nprofile    %s\nevidence   %s\nrun        %s\nserver log %s\n' \
      "$ROOT" "$APP" "$PORT" "${API_TARGET:-http://localhost:3010}" "$CDP_PORT" "$PROFILE" "$EVIDENCE" \
      "$(current_run || echo none)" "$DIR/dev.log"
    ;;
  *)
    sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
