#!/usr/bin/env bash
#
# Lint files the way CI's Lint job does (oxlint, ESLint, Prettier) in one
# allowlisted call, with the heap ESLint needs.
#
#   scripts/lint.sh [--fix] [path ...]
#
# With no path it lints what this branch changed: against its merge-base with
# origin/stage (or origin/main), plus uncommitted and untracked files. A path
# may be a file or a directory. --fix applies the linters' fixes and Prettier's
# formatting first, then reports what is left.
#
# Run this instead of `npx eslint ...`. ESLint here is type-aware: one file
# under packages/frontend/core loads the whole project and peaks at about
# 3 GB. Node's default heap is smaller than that wherever memory is limited
# (a container), so a bare `npx eslint` dies with "JavaScript heap out of
# memory" and gets run again by hand with NODE_OPTIONS. This sets the heap
# once: three quarters of the memory limit, 16 GB at most (what `yarn
# lint:eslint` uses).
#
# When a path under openspec/ is among them, it also runs
# scripts/check-specs.sh, and for one under .claude/skills/ it runs
# scripts/check-skills.mjs, as CI's Lint job does.
#
# Exits non-zero when any of them finds a problem.
set -uo pipefail
cd "$(cd "$(dirname "$0")/.." && pwd)"

fix=0
if [ "${1:-}" = "--fix" ]; then
  fix=1
  shift
fi

list="$(mktemp -t ng-lint.XXXXXX)"
trap 'rm -f "$list" "$list.out"' EXIT

if [ "$#" -gt 0 ]; then
  for path in "$@"; do
    if [ ! -e "$path" ]; then
      echo "no such file or directory: $path" >&2
      exit 2
    fi
  done
  printf '%s\n' "$@" >"$list"
else
  base="$(git merge-base HEAD origin/stage 2>/dev/null ||
    git merge-base HEAD origin/main 2>/dev/null ||
    git merge-base HEAD main)"
  {
    git diff --name-only --diff-filter=d "$base"
    git ls-files --others --exclude-standard
  } | sort -u | while IFS= read -r file; do
    [ -f "$file" ] && printf '%s\n' "$file"
  done >"$list"
  if [ ! -s "$list" ]; then
    echo "lint OK: no changed files"
    exit 0
  fi
fi

# For ESLint and oxlint: source files, and directories (theirs to walk).
# Specs under openspec/ are not theirs: scripts/check-specs.sh checks those.
source_file='\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$'
code=""
specs=0
skills=0
while IFS= read -r path; do
  case "${path#./}" in
    .claude/skills | .claude/skills/*)
      skills=1
      ;;
    openspec | openspec/*)
      specs=1
      continue
      ;;
  esac
  if [ -d "$path" ] || printf '%s' "$path" | grep -qE "$source_file"; then
    code="$code$path"$'\n'
  fi
done <"$list"

# Memory: the cgroup's limit in a container, else the machine's.
limit_mb=""
limit_file=/sys/fs/cgroup/memory.max
[ -r "$limit_file" ] || limit_file=/sys/fs/cgroup/memory/memory.limit_in_bytes
if [ -r "$limit_file" ]; then
  limit="$(cat "$limit_file")"
  if [ "$limit" != max ] && [ "$limit" -lt $((64 * 1024 * 1024 * 1024)) ] 2>/dev/null; then
    limit_mb=$((limit / 1024 / 1024))
  fi
fi
heap_mb=16384
if [ -n "$limit_mb" ]; then
  heap_mb=$((limit_mb * 3 / 4))
  [ "$heap_mb" -gt 16384 ] && heap_mb=16384
  if [ "$limit_mb" -lt 4096 ]; then
    echo "warning: memory limit is $limit_mb MB; ESLint on a large package (core: ~3 GB) may be killed. Raise the limit." >&2
  fi
fi

failed=""
run() {
  local name="$1"
  shift
  if "$@" >"$list.out" 2>&1; then
    return 0
  fi
  failed="$failed $name"
  echo "--- $name ---"
  # npm's own config warnings are noise here.
  grep -v '^npm warn' "$list.out" | head -80
  return 1
}

# Word splitting on newlines only: paths may hold spaces.
old_ifs="$IFS"
IFS=$'\n'
# shellcheck disable=SC2206
code_files=($code)
# shellcheck disable=SC2207
all_files=($(cat "$list"))
IFS="$old_ifs"

if [ "${#code_files[@]}" -gt 0 ]; then
  if [ "$fix" -eq 1 ]; then
    npx oxlint --fix "${code_files[@]}" >/dev/null 2>&1 || true
    NODE_OPTIONS="--max-old-space-size=$heap_mb" npx eslint --fix \
      --fix-type problem,suggestion,layout \
      --report-unused-disable-directives-severity=off \
      "${code_files[@]}" >/dev/null 2>&1 || true
  fi
  run oxlint npx oxlint --deny-warnings "${code_files[@]}"
  NODE_OPTIONS="--max-old-space-size=$heap_mb" run eslint npx eslint \
    --max-warnings=0 --report-unused-disable-directives-severity=off \
    --no-warn-ignored "${code_files[@]}"
fi

if [ "$fix" -eq 1 ]; then
  npx prettier --ignore-unknown --write "${all_files[@]}" >/dev/null 2>&1 || true
fi
run prettier npx prettier --ignore-unknown --check "${all_files[@]}"

checks="oxlint, eslint, prettier"
if [ "$specs" -eq 1 ]; then
  run specs scripts/check-specs.sh
  checks="$checks, specs"
fi
if [ "$skills" -eq 1 ]; then
  run skills node scripts/check-skills.mjs
  checks="$checks, skills"
fi

count="${#all_files[@]}"
if [ -z "$failed" ]; then
  echo "lint OK: $count path(s) ($checks)"
  exit 0
fi
echo "lint FAILED:$failed ($count path(s))"
exit 1
