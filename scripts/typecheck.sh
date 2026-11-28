#!/usr/bin/env bash
#
# Type-check a package with tsc and report a clean pass/fail + error count,
# so the loop's "verify types" step is one allowlisted call instead of an
# ad-hoc `npx tsc --noEmit ... | grep -c 'error TS'` pipeline each time.
#
#   scripts/typecheck.sh [--changed] [dir-or-tsconfig]
#
# Arg may be a package directory (uses its tsconfig.json) or a tsconfig path,
# relative to the repo root. Defaults to the root tsconfig.json. Exits non-zero
# if tsc reports any error (so it gates a commit/deploy).
#
# --changed: only errors in files this branch changed (against its merge-base
# with origin/main, plus uncommitted and untracked files) fail the check. Main
# carries some errors of its own; those are counted but not listed.
#
# Before checking, the projects the tsconfig references are brought up to date
# with `tsc -b` (their dist/*.d.ts is what the check reads). That takes about
# 30 s in a fresh worktree and a few seconds after. The target itself is not
# built: `tsc -b` on it would emit its JS and then check it a second time.
#
# tsc on packages/frontend/core peaks at about 2.5-3 GB. Under a smaller
# memory limit (a container's cgroup) it does not fail, it crawls, so the
# script warns up front when it sees one.
set -uo pipefail
cd "$(cd "$(dirname "$0")/.." && pwd)"

changed_only=0
if [ "${1:-}" = "--changed" ]; then
  changed_only=1
  shift
fi

target="${1:-tsconfig.json}"
if [ -d "$target" ]; then
  tsconfig="$target/tsconfig.json"
else
  tsconfig="$target"
fi

if [ ! -f "$tsconfig" ]; then
  echo "no tsconfig at: $tsconfig" >&2
  exit 2
fi

log="$(mktemp -t ng-tsc.XXXXXX)"
trap 'rm -f "$log" "$log.changed"' EXIT

limit_file=/sys/fs/cgroup/memory.max
[ -r "$limit_file" ] || limit_file=/sys/fs/cgroup/memory/memory.limit_in_bytes
if [ -r "$limit_file" ]; then
  limit="$(cat "$limit_file")"
  if [ "$limit" != max ] && [ "$limit" -lt $((4 * 1024 * 1024 * 1024)) ] 2>/dev/null; then
    echo "warning: memory limit is $((limit / 1024 / 1024)) MB; tsc on a large package (core: ~3 GB) will crawl or be killed. Raise the limit; NODE_OPTIONS can't help." >&2
  fi
fi

refs="$(node scripts/lib/tsconfig-references.mjs "$tsconfig")" || exit 2
if [ -n "$refs" ]; then
  # Word splitting is wanted: one tsconfig path per line, none with spaces.
  # shellcheck disable=SC2086
  npx tsc -b $refs >/dev/null 2>&1 || true
fi

npx tsc --noEmit -p "$tsconfig" >"$log" 2>&1
rc=$?
if grep -q 'error TS6305' "$log"; then
  echo "a referenced project did not build; see: npx tsc -b $(printf '%s ' $refs)" >&2
fi

errors="$(grep -c 'error TS' "$log" || true)"
if [ "$rc" -eq 0 ] && [ "$errors" -eq 0 ]; then
  echo "typecheck OK: $tsconfig (0 errors)"
  exit 0
fi

if [ "$changed_only" -eq 1 ] && [ "$errors" -gt 0 ]; then
  base="$(git merge-base HEAD origin/main 2>/dev/null || git merge-base HEAD main)"
  {
    git diff --name-only "$base"
    git ls-files --others --exclude-standard
  } | sort -u >"$log.changed"
  # tsc prints `path/to/file.ts(line,col): error TS...`
  mine="$(grep 'error TS' "$log" | awk -F'(' 'NR==FNR { f[$0]; next } ($1 in f)' "$log.changed" - || true)"
  count="$(printf '%s' "$mine" | grep -c 'error TS' || true)"
  others=$((errors - count))
  if [ "$count" -eq 0 ]; then
    echo "typecheck OK in changed files: $tsconfig ($others errors elsewhere, not from this branch)"
    exit 0
  fi
  echo "typecheck FAILED in changed files: $tsconfig ($count errors; $others more elsewhere)"
  printf '%s\n' "$mine" | head -40
  exit 1
fi

echo "typecheck FAILED: $tsconfig ($errors errors)"
grep 'error TS' "$log" | head -40
exit "$rc"
