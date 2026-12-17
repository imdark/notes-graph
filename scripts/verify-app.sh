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
#   scripts/verify-app.sh run start [label]     # begin a run: .verify/evidence/<time>[-label]/
#   scripts/verify-app.sh shot <name> [path]    # the run's next step folder NNN-<name>/:
#                                               #   <name>.png, <name>.html (stays local),
#                                               #   <name>.console.json (errors since the last shot)
#   scripts/verify-app.sh run pass              # end the run, keep every step
#   scripts/verify-app.sh run fail [step]       # end it, keep the failed step (default: the
#                                               #   last) and one either side
#   scripts/verify-app.sh reset                 # fresh browser data (a new local workspace)
#   scripts/verify-app.sh e2e <spec> [args]     # run tests/notesgraph-local specs on this server
#   scripts/verify-app.sh cleanup               # stop the server and Chrome this checkout started
#   scripts/verify-app.sh env                   # print ports, paths and the API target
#
# The page's API calls go to a backend on :3010 when one answers there, else
# to DEV_API_TARGET (default https://app.notesgraph.com) without cookies: a
# signed-out app with a local workspace.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT"

DIR="$ROOT/.verify"
STATE="$DIR/state.env"
EVIDENCE="$DIR/evidence"
DEBUG="$ROOT/scripts/debug-local-web-dev.sh"
EVIDENCE_JS="$ROOT/scripts/lib/verify-evidence.mjs"
PROFILE="$DIR/chrome"
RUN_FILE="$DIR/run"              # the current run's folder
CONSOLE_LOG="$DIR/console.jsonl" # every console error the page logged
CONSOLE_PID="$DIR/console.pid"

fail() { echo "FAIL: $*" >&2; exit 1; }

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

# debug-local-web-dev.sh, pointed at this checkout's port, profile and folders.
dbg() {
  DEV_PORT="$PORT" DEV_APP="$APP" DEV_LOG="$DIR/dev.log" \
    DEV_API_TARGET="$API_TARGET" DISABLE_DEV_OVERLAY=true \
    CDP_PORT="$CDP_PORT" CHROME_PROFILE="$PROFILE" CDP_MATCH="localhost:$PORT" \
    SHOT_DIR="$EVIDENCE" "$DEBUG" "$@"
}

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
    nohup node "$ROOT/scripts/lib/cdp-console-log.mjs" "$CONSOLE_LOG" "$ready" \
    >>"$DIR/console-log.err" 2>&1 </dev/null &
  echo $! >"$CONSOLE_PID"
  disown 2>/dev/null || true
  for ((i = 0; i < 25; i++)); do
    [ -s "$ready" ] && return 0
    sleep 0.2
  done
  echo "warning: the console logger did not attach (see .verify/console-log.err); shots will have no console errors" >&2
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

# A new run folder; the console errors before it belong to no step.
run_start() {
  local label="${1:-}" id run n=1
  case "$label" in *[!A-Za-z0-9._-]*) fail "a run label uses letters, digits, . _ - only" ;; esac
  id="$(date '+%Y%m%d-%H%M%S')${label:+-$label}"
  run="$EVIDENCE/$id"
  while [ -e "$run" ]; do n=$((n + 1)); run="$EVIDENCE/$id-$n"; done
  mkdir -p "$run"
  if [ -f "$CONSOLE_LOG" ]; then wc -c <"$CONSOLE_LOG" | tr -d ' ' >"$run/.console-offset"; fi
  printf '%s\n' "$run" >"$RUN_FILE"
  echo "run ${run#"$ROOT"/}"
}

run_end() {
  local result="${1:-}" run
  run="$(current_run)" || fail "no run is going (start one with: $0 run start [label])"
  case "$result" in
    pass)
      echo "passed" >"$run/result.txt"
      echo "run ${run#"$ROOT"/} passed; kept every step"
      ;;
    fail) node "$EVIDENCE_JS" fail "$run" "${2:-}" ;;
    *) fail "run takes start, pass or fail, not $result" ;;
  esac
  rm -f "$RUN_FILE"
}

doctor() {
  load_state || fail "nothing launched in this checkout (run: $0 launch)"
  check_server
  echo "ok  server :$PORT runs from $ROOT ($APP)"
  echo "ok  API: ${API_TARGET:-http://localhost:3010 (a local backend)}"
  local href
  href="$(check_page)"
  echo "ok  Chrome (CDP :$CDP_PORT, profile .verify/chrome) shows $href"
}

wait_served() {
  local i
  for ((i = 1; i <= 60; i++)); do
    [ "$(served_root)" = "$ROOT" ] && return 0
    sleep 2
  done
  fail "no answer from /__checkout on :$PORT after 120s (see .verify/dev.log)"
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
    dbg start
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
  echo "wrote ${dir#"$ROOT"/}/ ($name.png, $name.html, $name.console.json: $errors error(s); $href, $commit)"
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
  rm -rf "$PROFILE" "$STATE" "$RUN_FILE" "$CONSOLE_LOG"
  echo "evidence kept in .verify/evidence"
}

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
    PLAYWRIGHT_CORE_URL="http://localhost:$PORT" "$ROOT/node_modules/.bin/playwright" test \
      -c "$ROOT/tests/notesgraph-local/playwright.config.ts" "$@"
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
