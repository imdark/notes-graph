---
paths:
  - '**/*.{ts,tsx,mts,cts}'
  - '**/tsconfig*.json'
---

# Typechecking

**Always typecheck with `scripts/typecheck.sh <dir-or-tsconfig>`** — e.g.
`scripts/typecheck.sh packages/frontend/core`. It runs `tsc --noEmit` and prints
a clean pass/fail + error count, and it's allowlisted. Do **not** run raw
`npx tsc --noEmit … | tee … | grep 'error TS'`: the pipe defeats the allowlist
and triggers an approval prompt every time.

`scripts/typecheck.sh --changed <dir>` fails only on errors in files the
branch changed. Main carries a few errors of its own (e.g. one in
`quicksearch/services/cmdk.ts`), so judge a branch by `--changed`.
