#!/usr/bin/env bash
#
# Attack this checkout's running app the way the world will: a second tab,
# the network gone mid-edit, a tab closed mid-typing. Runs on top of
# scripts/verify-app.sh (launch it first), and keeps each attack's action log
# and every guarantee check, so a run ends with "held N of M" counts. The
# break-notes-graph skill (.claude/skills/break-notes-graph/SKILL.md) says
# how to use it.
#
#   scripts/break-app.sh start [label]          # a run: .verify/breaks/<time>[-label]/; tab 1 = the page verify-app.sh drives
#   scripts/break-app.sh marker                 # the run's marker (brk-<time>): put it in every note and line you write
#   scripts/break-app.sh attack <id> ['<hypothesis>']   # begin attack <id> (A1, A2...); again = its next attempt
#   scripts/break-app.sh log '<text>'           # a timestamped line in the attack's log.txt
#   scripts/break-app.sh tab open [path]        # one more tab on this checkout's server ("@/x" as in verify-app.sh)
#   scripts/break-app.sh tab list               # the run's tabs and what each shows (or "gone")
#   scripts/break-app.sh tab front <n>          # bring tab n to the front; type and shot do it themselves (a hidden tab draws no frames)
#   scripts/break-app.sh tab eval <n> '<js>'    # verify-app.sh eval, on tab n, in front or not
#   scripts/break-app.sh tab type <n> '<text>' [sel]
#   scripts/break-app.sh tab shot <n> <name>    # PNG in the attack's folder
#   scripts/break-app.sh tab close <n>          # close tab n (no beforeunload prompt)
#   scripts/break-app.sh tab crash <n>          # crash tab n's renderer: nothing on the page runs
#   scripts/break-app.sh net offline|slow       # every tab and worker on this server offline (or slow) until:
#   scripts/break-app.sh net online
#   scripts/break-app.sh check <guarantee> held|broke|unexercised|could-not-run '<evidence>'
#   scripts/break-app.sh tally                  # held N of M per guarantee and attack
#   scripts/break-app.sh reset                  # a clean state: network back, verify-app.sh reset, tab 1 = the new page
#   scripts/break-app.sh stop                   # network back, extra tabs closed; the run folder stays
#
# While a second tab is open, drive every tab here: verify-app.sh eval, type
# and shot take whichever page on the port Chrome lists first.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT"

DIR="$ROOT/.verify"
STATE="$DIR/state.env"
BASE="$DIR/breaks"
CURRENT="$BASE/current"
VERIFY="$ROOT/scripts/verify-app.sh"
LIB="$ROOT/scripts/lib"

fail() { echo "FAIL: $*" >&2; exit 1; }

load_state() {
  [ -f "$STATE" ] || fail "nothing launched in this checkout (run: scripts/verify-app.sh launch)"
  # shellcheck disable=SC1090
  . "$STATE"
  [ -s "$DIR/chrome.ws" ] || fail "no debug Chrome for this checkout (run: scripts/verify-app.sh launch)"
  CDP_WS="$(cat "$DIR/chrome.ws")"
  CDP_MATCH="localhost:$PORT"
  export CDP_WS CDP_MATCH
}

run_dir() {
  [ -f "$CURRENT" ] || fail "no break run here (run: $0 start)"
  local d
  d="$(cat "$CURRENT")"
  [ -d "$d" ] || fail "the run folder $d is gone (run: $0 start)"
  printf '%s' "$d"
}

attack_dir() {
  local d="$1" id
  id="$(cat "$d/attack" 2>/dev/null)" || fail "no attack begun (run: $0 attack A1 '<hypothesis>')"
  printf '%s' "$d/attacks/$id"
}

# One line in the current attack's log (or the run's, before the first attack).
log_line() {
  local d a
  d="$(run_dir)"
  if a="$(attack_dir "$d" 2>/dev/null)"; then
    printf '%s attempt %s: %s\n' "$(date '+%H:%M:%S')" "$(cat "$d/attempt")" "$1" >>"$a/log.txt"
  else
    printf '%s %s\n' "$(date '+%H:%M:%S')" "$1" >>"$d/log.txt"
  fi
}

tab_id() {
  local d="$1" n="$2" id
  case "$n" in '' | *[!0-9]*) fail "a tab is a number (see: $0 tab list), not $n" ;; esac
  id="$(awk -F'\t' -v n="$n" '$1 == n { print $2 }' "$d/tabs.tsv")"
  [ -n "$id" ] || fail "no tab $n in this run (see: $0 tab list)"
  printf '%s' "$id"
}

# This server's pages as JSON: [{targetId, url}].
tabs_json() { node "$LIB/break-cdp.mjs" tabs; }

# verify-app.sh reset (or a relaunch) starts a new Chrome, where none of the
# run's tabs exist. Take its one page as tab 1 and drop the others.
adopt_new_chrome() {
  local d="$1" pages count
  [ "$(cat "$d/chrome.ws" 2>/dev/null)" != "$CDP_WS" ] || return 0
  pages="$(tabs_json)"
  count="$(node -e 'console.log(JSON.parse(process.argv[1]).length)' "$pages")"
  [ "$count" = 1 ] || fail "Chrome was restarted and shows $count pages on :$PORT, not 1; wait for the app to load (scripts/verify-app.sh doctor), or close all but one"
  printf '1\t%s\n' "$(node -e 'console.log(JSON.parse(process.argv[1])[0].targetId)' "$pages")" >"$d/tabs.tsv"
  printf '%s\n' "$CDP_WS" >"$d/chrome.ws"
  log_line "new Chrome: its page is tab 1 now, the earlier tabs are gone"
}

start() {
  local label="${1:-}" id d pages count
  case "$label" in *[!A-Za-z0-9._-]*) fail "a run label uses letters, digits, . _ - only" ;; esac
  "$VERIFY" doctor >/dev/null || fail "the app is not this checkout's; run scripts/verify-app.sh launch and doctor first"
  load_state
  pages="$(tabs_json)"
  count="$(node -e 'console.log(JSON.parse(process.argv[1]).length)' "$pages")"
  [ "$count" = 1 ] || fail "Chrome shows $count pages on :$PORT; close all but one, so tab 1 is the page verify-app.sh drives"
  id="$(date '+%Y%m%d-%H%M%S')${label:+-$label}"
  d="$BASE/$id"
  mkdir -p "$d/attacks"
  printf 'brk-%s\n' "$(date '+%Y%m%d-%H%M%S')" >"$d/marker"
  printf '1\t%s\n' "$(node -e 'console.log(JSON.parse(process.argv[1])[0].targetId)' "$pages")" >"$d/tabs.tsv"
  printf '# time\tattack\tattempt\tguarantee\tresult\tevidence\n' >"$d/guarantees.tsv"
  printf '%s\n' "$CDP_WS" >"$d/chrome.ws"
  printf '%s\n' "$d" >"$CURRENT"
  log_line "run $id started at commit $(git rev-parse --short HEAD) on :$PORT"
  echo "run ${d#"$ROOT"/}"
  echo "marker $(cat "$d/marker")"
}

attack() {
  local id="${1:?attack needs an id, e.g. A1}" hypothesis="${2:-}" d a n
  case "$id" in *[!A-Za-z0-9_-]*) fail "an attack id uses letters, digits, _ - only" ;; esac
  d="$(run_dir)"
  a="$d/attacks/$id"
  if [ -d "$a" ]; then
    n=$(($(cat "$a/attempts") + 1))
  else
    [ -n "$hypothesis" ] || fail "a new attack needs its hypothesis: $0 attack $id 'If <fault> happens during <moment>, then after the system settles, <rule> still holds'"
    mkdir -p "$a"
    printf '%s\n' "$hypothesis" >"$a/hypothesis.md"
    n=1
  fi
  echo "$n" >"$a/attempts"
  printf '%s\n' "$id" >"$d/attack"
  echo "$n" >"$d/attempt"
  log_line "attempt $n begins${hypothesis:+: $hypothesis}"
  echo "attack $id attempt $n (log: ${a#"$ROOT"/}/log.txt)"
}

expand_path() {
  local d="$1" path="$2" ws first
  case "$path" in
    @/*)
      first="$(tab_id "$d" 1)"
      ws="$(CDP_TARGET="$first" node "$LIB/cdp-eval.mjs" "(location.pathname.match(/^\\/workspace\\/([^/]+)/) || [])[1] || ''")"
      ws="${ws//\"/}"
      [ -n "$ws" ] || fail "tab 1 is not in a workspace yet; open / and wait, then retry"
      printf '/workspace/%s/%s' "$ws" "${path#@/}"
      ;;
    /*) printf '%s' "$path" ;;
    *) fail "a path starts with / or @/, not: $path" ;;
  esac
}

wait_loaded() {
  local id="$1" i ready
  for ((i = 1; i <= 30; i++)); do
    ready="$(CDP_TARGET="$id" node "$LIB/cdp-eval.mjs" "document.readyState === 'complete' && document.body.innerText.trim().length > 0" 2>/dev/null || true)"
    [ "$ready" = true ] && return 0
    sleep 1
  done
  echo "warning: tab $id had no text 30s after opening" >&2
}

tab() {
  local sub="${1:-}" d
  shift || true
  load_state
  d="$(run_dir)"
  adopt_new_chrome "$d"
  case "$sub" in
    open)
      local path id n
      path="$(expand_path "$d" "${1:-@/}")"
      id="$(node "$LIB/break-cdp.mjs" open "http://localhost:$PORT$path")"
      n=$(($(wc -l <"$d/tabs.tsv") + 1))
      printf '%s\t%s\n' "$n" "$id" >>"$d/tabs.tsv"
      wait_loaded "$id"
      log_line "tab $n opened at $path"
      echo "tab $n ($path)"
      ;;
    list)
      local pages
      pages="$(tabs_json)"
      node -e '
        const pages = JSON.parse(process.argv[1]);
        for (const line of require("fs").readFileSync(process.argv[2], "utf8").trim().split("\n")) {
          const [n, id] = line.split("\t");
          const p = pages.find(x => x.targetId === id);
          console.log(`tab ${n}  ${p ? p.url : "gone"}`);
        }' "$pages" "$d/tabs.tsv"
      ;;
    eval | type)
      local n="${1:?tab $sub needs a tab number}" id out
      id="$(tab_id "$d" "$n")"
      if [ "$sub" = eval ]; then
        out="$(CDP_TARGET="$id" node "$LIB/cdp-eval.mjs" "${2:?tab eval needs a JS expression}")"
      else
        node "$LIB/break-cdp.mjs" front "$id" >/dev/null
        out="$(CDP_TARGET="$id" node "$LIB/cdp-type.mjs" "${2?tab type needs text}" "${3:-}")"
      fi
      log_line "tab $n $sub: ${2:0:300} -> ${out:0:300}"
      printf '%s\n' "$out"
      ;;
    shot)
      local n="${1:?tab shot needs a tab number}" name="${2:?tab shot needs a name}" a out id
      case "$name" in *[!A-Za-z0-9._-]*) fail "a shot name uses letters, digits, . _ - only" ;; esac
      id="$(tab_id "$d" "$n")"
      a="$(attack_dir "$d")"
      out="$a/a$(cat "$d/attempt")-$name-tab$n.png"
      node "$LIB/break-cdp.mjs" front "$id" >/dev/null
      CDP_TARGET="$id" node "$LIB/cdp-shot.mjs" "$out" >/dev/null
      log_line "tab $n shot ${out#"$a"/}"
      echo "wrote ${out#"$ROOT"/} (open it with Read before you call it)"
      ;;
    front)
      local n="${1:?tab front needs a tab number}" id
      id="$(tab_id "$d" "$n")"
      node "$LIB/break-cdp.mjs" front "$id" >/dev/null
      log_line "tab $n brought to the front"
      echo "tab $n in front"
      ;;
    close | crash)
      local n="${1:?tab $sub needs a tab number}" id
      [ "$n" != 1 ] || [ "$sub" = crash ] || fail "tab 1 is verify-app.sh's page; close another, or crash it and relaunch"
      id="$(tab_id "$d" "$n")"
      node "$LIB/break-cdp.mjs" "$sub" "$id" >/dev/null
      local what=closed
      [ "$sub" = close ] || what=crashed
      log_line "tab $n $what"
      echo "tab $n $what"
      ;;
    *) fail "tab takes open, list, front, eval, type, shot, close or crash, not ${sub:-nothing}" ;;
  esac
}

net_running() {
  local pid
  pid="$(cat "$1/net.pid" 2>/dev/null)" || return 1
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

net() {
  local mode="${1:-}" d i
  load_state
  d="$(run_dir)"
  case "$mode" in
    offline | slow)
      ! net_running "$d" || fail "a network fault is on already; lift it first: $0 net online"
      : >"$d/net.jsonl"
      nohup node "$LIB/break-cdp.mjs" net "$mode" "$d/net.jsonl" >>"$d/net.err" 2>&1 </dev/null &
      echo $! >"$d/net.pid"
      disown 2>/dev/null || true
      for ((i = 0; i < 50; i++)); do
        grep -q '"ready"' "$d/net.jsonl" 2>/dev/null && break
        net_running "$d" || fail "the network holder exited (see ${d#"$ROOT"/}/net.err)"
        sleep 0.2
      done
      grep -q '"ready"' "$d/net.jsonl" || fail "the network holder did not get ready in 10s (see ${d#"$ROOT"/}/net.err)"
      log_line "net $mode on: $(grep -c '"applied"' "$d/net.jsonl") target(s), $(grep -c '"failed"' "$d/net.jsonl") failed"
      cat "$d/net.jsonl"
      echo "net $mode on. Prove it took before you trust it (the skill's 'Check the fault')."
      ;;
    online)
      net_running "$d" || { echo "no network fault is on"; return 0; }
      kill "$(cat "$d/net.pid")"
      for ((i = 0; i < 25; i++)); do
        net_running "$d" || break
        sleep 0.2
      done
      rm -f "$d/net.pid"
      log_line "net back online"
      tail -1 "$d/net.jsonl"
      echo "net online"
      ;;
    *) fail "net takes offline, slow or online, not ${mode:-nothing}" ;;
  esac
}

check() {
  local guarantee="${1:?check needs a guarantee name}" result="${2:?check needs held, broke, unexercised or could-not-run}" evidence="${3:?check needs the evidence: what the read showed}" d
  case "$guarantee" in *[!A-Za-z0-9_]*) fail "a guarantee name uses letters, digits and _ only, e.g. no_lost_text" ;; esac
  case "$result" in held | broke | unexercised | could-not-run) ;; *) fail "check takes held, broke, unexercised or could-not-run, not $result" ;; esac
  d="$(run_dir)"
  attack_dir "$d" >/dev/null
  evidence="${evidence//$'\t'/ }"
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$(date '+%H:%M:%S')" "$(cat "$d/attack")" "$(cat "$d/attempt")" \
    "$guarantee" "$result" "${evidence//$'\n'/ }" >>"$d/guarantees.tsv"
  log_line "check $guarantee: $result ($evidence)"
  echo "$guarantee: $result on attack $(cat "$d/attack") attempt $(cat "$d/attempt")"
}

# A clean state for the next attempt. verify-app.sh reset restarts Chrome on
# new browser data; the next tab command would adopt its page too, but this
# also lifts a held network fault first and waits for the new workspace.
reset() {
  local d i pages="[]" first=""
  d="$(run_dir)"
  net online >/dev/null
  "$VERIFY" reset >/dev/null
  load_state
  for ((i = 1; i <= 30; i++)); do
    pages="$(tabs_json 2>/dev/null || echo '[]')"
    first="$(node -e 'const p = JSON.parse(process.argv[1]).filter(x => x.url.includes("/workspace/")); console.log(p.length === 1 ? p[0].targetId : "")' "$pages")"
    [ -n "$first" ] && break
    sleep 1
  done
  [ -n "$first" ] || fail "no single workspace page 30s after the reset: $pages"
  printf '1\t%s\n' "$first" >"$d/tabs.tsv"
  printf '%s\n' "$CDP_WS" >"$d/chrome.ws"
  log_line "reset: new browser data and a new local workspace; tab 1 is the new page"
  echo "reset: a new local workspace in tab 1; the other tabs are gone"
}

stop() {
  local d n id
  d="$(run_dir)"
  net online
  load_state
  while IFS=$'\t' read -r n id; do
    [ "$n" = 1 ] && continue
    node "$LIB/break-cdp.mjs" close "$id" >/dev/null 2>&1 && echo "closed tab $n" || true
  done <"$d/tabs.tsv"
  log_line "run stopped"
  echo "run folder kept: ${d#"$ROOT"/}"
}

case "${1:-}" in
  start) start "${2:-}" ;;
  marker) cat "$(run_dir)/marker" ;;
  attack) attack "${2:-}" "${3:-}" ;;
  log) log_line "${2:?log needs text}" ;;
  tab) shift; tab "$@" ;;
  net) net "${2:-}" ;;
  check) check "${2:-}" "${3:-}" "${4:-}" ;;
  tally) node "$LIB/break-tally.mjs" "$(run_dir)/guarantees.tsv" ;;
  reset) reset ;;
  stop) stop ;;
  *)
    sed -n '2,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
