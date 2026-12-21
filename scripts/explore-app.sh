#!/usr/bin/env bash
#
# Time-boxed exploratory QA on this checkout's app, on top of
# scripts/verify-app.sh (which launches the app, checks it is this checkout's
# and takes the shots). The explore-notes-graph skill
# (.claude/skills/explore-notes-graph/SKILL.md) says how to use it.
#
#   scripts/explore-app.sh start quick|full        # new run: time box (3 / 15 min) and report folder
#   scripts/explore-app.sh left                    # seconds left; exits 3 when the time box is over
#   scripts/explore-app.sh probe '<hypothesis>' <command> [args...]
#                                                  # one probe: log the hypothesis, run it, shot, console;
#                                                  # <command> is verify-app.sh open|eval|type|shot|reset, or paste|lines
#   scripts/explore-app.sh observe pass|fail|unclear '<what the output and shot show>'
#   scripts/explore-app.sh replay <from> <to>      # reset, then rerun probes <from>..<to> exactly
#   scripts/explore-app.sh paste '<text>'          # paste plain text into the focused editor
#   scripts/explore-app.sh lines <n> [prefix]      # paste n numbered lines (n blocks)
#   scripts/explore-app.sh errors                  # console errors and failed requests since last asked
#   scripts/explore-app.sh status                  # the run folder, probes so far, time left
#
# A run lives in .verify/explore/<run>/: probes.md (the probe log, written
# before each probe runs), probes.cmd (each probe's exact command, for
# replay) and report.md (from the skill's template). Shots go where
# verify-app.sh puts them, .verify/evidence/<run>-p<NN>.png.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT"

VERIFY="$ROOT/scripts/verify-app.sh"
# Probes are not a verify check's commands, which compare replays.
export VERIFY_NO_RECORD=1
BASE="$ROOT/.verify/explore"
CURRENT="$BASE/current"
TEMPLATE="$ROOT/.claude/skills/explore-notes-graph/report-template.md"

fail() { echo "FAIL: $*" >&2; exit 1; }

run_dir() {
  [ -f "$CURRENT" ] || fail "no explore run here (run: $0 start quick)"
  local d
  d="$(cat "$CURRENT")"
  [ -d "$d" ] || fail "the run folder $d is gone (run: $0 start quick)"
  printf '%s' "$d"
}

seconds_left() {
  local d deadline
  d="$(run_dir)"
  deadline="$(cat "$d/deadline")"
  echo $((deadline - $(date +%s)))
}

# Errors the page saw: window errors, unhandled rejections, console.error and
# fetches that failed or answered 4xx/5xx. A page hook, so it misses what
# happens before it is installed (a page load) and anything in workers.
HOOK_JS='(() => {
  if (window.__explore) return "ok";
  const e = (window.__explore = { errors: [], seen: 0 });
  const text = x => {
    if (x && x.stack) return String(x.stack).split("\n").slice(0, 2).join(" | ");
    if (x && typeof x === "object") { try { return JSON.stringify(x).slice(0, 300); } catch { return String(x); } }
    return String(x);
  };
  const push = (kind, msg) => e.errors.push({ at: new Date().toISOString().slice(11, 19), kind, msg: String(msg).slice(0, 500) });
  const ce = console.error.bind(console);
  console.error = (...a) => { push("console.error", a.map(text).join(" ")); ce(...a); };
  addEventListener("error", ev => push("error", ev.message ? ev.message + " (" + (ev.filename || "") + ":" + (ev.lineno || "") + ")" : "failed to load " + ((ev.target && (ev.target.src || ev.target.href)) || "a resource")), true);
  addEventListener("unhandledrejection", ev => push("unhandledrejection", text(ev.reason)));
  const f = window.fetch.bind(window);
  window.fetch = async (...a) => {
    const url = String((a[0] && a[0].url) || a[0]).slice(0, 200);
    try {
      const r = await f(...a);
      if (r.status >= 400) push("http " + r.status, url);
      return r;
    } catch (err) {
      if (!(err && err.name === "AbortError")) push("fetch failed", url + " " + text(err));
      throw err;
    }
  };
  return "installed";
})()'

READ_JS='(() => {
  const e = window.__explore;
  if (!e) return { hook: "gone" };
  const fresh = e.errors.slice(e.seen);
  e.seen = e.errors.length;
  return { hook: "ok", errors: fresh };
})()'

# Prints the new errors as JSON; reinstalls the hook when a reload dropped it.
errors() {
  local out
  out="$("$VERIFY" eval "$READ_JS")"
  if [ "$(printf '%s' "$out" | jq -r '.hook')" = gone ]; then
    "$VERIFY" eval "$HOOK_JS" >/dev/null
    echo '{"hook":"reinstalled: the page reloaded, so errors during its load were not seen","errors":[]}'
  else
    printf '%s\n' "$out" | jq -c '.'
  fi
}

start() {
  local mode="${1:-quick}" budget
  case "$mode" in
    quick) budget=180 ;;
    full) budget=900 ;;
    *) fail "start takes quick or full, not $mode" ;;
  esac
  "$VERIFY" doctor >/dev/null || fail "the app is not this checkout's; run scripts/verify-app.sh launch and doctor first"
  local run d
  run="explore-$(date +%Y%m%d-%H%M%S)"
  d="$BASE/$run"
  mkdir -p "$d"
  echo $(($(date +%s) + budget)) >"$d/deadline"
  printf '%s\n' "$mode" >"$d/mode"
  : >"$d/probes.cmd"
  printf '# Probes: %s (%s, %ss)\n\nCommit %s. Written before each probe runs.\n' \
    "$run" "$mode" "$budget" "$(git rev-parse --short HEAD)" >"$d/probes.md"
  [ -f "$TEMPLATE" ] && sed "s/{{RUN}}/$run/g; s/{{MODE}}/$mode/g" "$TEMPLATE" >"$d/report.md"
  printf '%s\n' "$d" >"$CURRENT"
  "$VERIFY" eval "$HOOK_JS" >/dev/null
  echo "run $run: $mode, ${budget}s from now"
  echo "folder .verify/explore/$run (probes.md, report.md)"
}

# A probe that reloads the page would otherwise be shot blank mid-load.
wait_ready() {
  local i ready
  sleep 0.5 # let a reload the probe started take the old page down first
  for ((i = 1; i <= 15; i++)); do
    ready="$("$VERIFY" eval "document.readyState === 'complete' && document.body.innerText.trim().length > 0" 2>/dev/null || true)"
    [ "$ready" = true ] && { sleep 0.5; return 0; }
    sleep 1
  done
}

next_number() {
  local d="$1"
  echo $(($(wc -l <"$d/probes.cmd") + 1))
}

# The command as a person would type it (printf %q escapes non-ASCII bytes).
shown() {
  local a q="'" out=""
  for a in "$@"; do
    if [[ "$a" =~ ^[A-Za-z0-9@/._=-]+$ ]]; then out+=" $a"; else out+=" '${a//$q/$q\\$q$q}'"; fi
  done
  printf '%s' "$out"
}

# An observation is owed on the last probe: the next one waits for it.
need_observed() {
  [ ! -f "$1/pending" ] || fail "observe the last probe first: read its shot, then $0 observe pass|fail|unclear '<what it shows>'"
}

# Runs one verify-app.sh command as probe <label>, logging it to probes.md.
run_probe() {
  local d="$1" label="$2" hypothesis="$3"
  shift 3
  local cmd out code=0 shotname run
  run="$(basename "$d")"
  case "$1" in
    paste | lines) cmd="scripts/explore-app.sh$(shown "$@")" ;;
    *) cmd="scripts/verify-app.sh$(shown "$@")" ;;
  esac
  : >"$d/pending"
  printf '\n## %s (%s, %ss left)\n\nHypothesis: %s\n\nCommand: `%s`\n' \
    "$label" "$(date +%H:%M:%S)" "$(seconds_left)" "$hypothesis" "$cmd" >>"$d/probes.md"
  case "$1" in
    paste | lines) out="$("$0" "$@" 2>&1)" || code=$? ;;
    *) out="$("$VERIFY" "$@" 2>&1)" || code=$? ;;
  esac
  printf '\nOutput (exit %s):\n\n```\n%s\n```\n' "$code" "$(printf '%s' "$out" | head -c 2000)" >>"$d/probes.md"
  printf '%s\n' "$out"
  [ "$code" = 0 ] || echo "exit $code"
  shotname="$run-$(printf '%s' "$label" | tr '[:upper:]' '[:lower:]')"
  wait_ready
  if [ "${1:-}" != shot ] && "$VERIFY" shot "$shotname" >/dev/null 2>&1; then
    printf '\nShot: .verify/evidence/%s.png\n' "$shotname" >>"$d/probes.md"
    echo "shot .verify/evidence/$shotname.png"
  fi
  local errs
  errs="$(errors 2>&1 || true)"
  printf '\nConsole: %s\n' "$errs" >>"$d/probes.md"
  echo "console $errs"
}

probe() {
  local hypothesis="${1:?probe needs a hypothesis, then a verify-app.sh command}"
  shift
  [ $# -gt 0 ] || fail "probe needs a verify-app.sh command after the hypothesis"
  case "$1" in
    open | eval | type | shot | reset | paste | lines) ;;
    *) fail "a probe runs verify-app.sh open, eval, type, shot or reset, or this script's paste or lines; not $1" ;;
  esac
  local d left n
  d="$(run_dir)"
  left="$(seconds_left)"
  [ "$left" -gt 0 ] || { echo "time box over: stop probing and write the report" >&2; exit 3; }
  need_observed "$d"
  n="$(next_number "$d")"
  printf '%q ' "$@" >>"$d/probes.cmd"
  printf '\n' >>"$d/probes.cmd"
  run_probe "$d" "$(printf 'P%02d' "$n")" "$hypothesis" "$@"
}

observe() {
  local verdict="${1:?observe needs pass, fail or unclear}" text="${2:?observe needs what you saw}"
  case "$verdict" in pass | fail | unclear) ;; *) fail "observe takes pass, fail or unclear, not $verdict" ;; esac
  local d
  d="$(run_dir)"
  [ -f "$d/pending" ] || fail "no probe is waiting for an observation"
  printf '\nObserved (%s): %s\n' "$verdict" "$text" >>"$d/probes.md"
  rm -f "$d/pending"
  echo "noted on the last probe: $verdict"
}

wait_workspace() {
  local i ws
  for ((i = 1; i <= 30; i++)); do
    ws="$("$VERIFY" eval "(location.pathname.match(/^\\/workspace\\/([^/]+)/) || [])[1] || ''" 2>/dev/null | jq -r '.' 2>/dev/null || true)"
    [ -n "$ws" ] && return 0
    sleep 1
  done
  fail "no workspace page 30s after reset"
}

replay() {
  local from="${1:?replay needs the first probe number}" to="${2:?replay needs the last probe number}"
  local d left n line
  d="$(run_dir)"
  left="$(seconds_left)"
  [ "$left" -gt 0 ] || { echo "time box over: the replay did not run, so the finding stays unconfirmed" >&2; exit 3; }
  [ "$to" -ge "$from" ] && [ "$to" -le "$(wc -l <"$d/probes.cmd")" ] || fail "no probes $from..$to in this run"
  need_observed "$d"
  printf '\n## Replay of P%02d..P%02d from a new workspace\n' "$from" "$to" >>"$d/probes.md"
  "$VERIFY" reset >/dev/null
  wait_workspace
  "$VERIFY" eval "$HOOK_JS" >/dev/null
  for ((n = from; n <= to; n++)); do
    line="$(sed -n "${n}p" "$d/probes.cmd")"
    local -a args
    eval "args=($line)"
    run_probe "$d" "$(printf 'R%02d' "$n")" "replay of P$(printf '%02d' "$n")" "${args[@]}"
  done
}

# A synthetic paste: the editor's paste handler turns each line into a block.
paste_text() {
  local js
  js="(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return 'nothing focused: click into the note first';
    const dt = new DataTransfer();
    dt.setData('text/plain', $(printf '%s' "$1" | jq -Rs '.'));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    return 'pasted ' + $(printf '%s' "$1" | jq -Rs 'length') + ' chars';
  })()"
  "$VERIFY" eval "$js"
}

lines() {
  local n="${1:?lines needs a count}" prefix="${2:-Line}" i text=""
  for ((i = 1; i <= n; i++)); do text+="$prefix $i"$'\n'; done
  paste_text "${text%$'\n'}"
}

status() {
  local d
  d="$(run_dir)"
  echo "run $(basename "$d") ($(cat "$d/mode")): $(wc -l <"$d/probes.cmd" | tr -d ' ') probes, $(seconds_left)s left"
  echo "folder ${d#"$ROOT"/}"
}

case "${1:-}" in
  start) start "${2:-quick}" ;;
  left)
    s="$(seconds_left)"
    if [ "$s" -gt 0 ]; then echo "${s}s left"; else echo "time box over $((-s))s ago"; exit 3; fi
    ;;
  probe) shift; probe "$@" ;;
  observe) observe "${2:-}" "${3:-}" ;;
  replay) replay "${2:-}" "${3:-}" ;;
  paste) paste_text "${2:?paste needs text}" ;;
  lines) lines "${2:-}" "${3:-Line}" ;;
  errors) errors ;;
  status) status ;;
  *)
    sed -n '3,25p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
