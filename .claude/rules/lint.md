---
paths:
  - '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,css}'
  - '.oxlintrc.json'
  - '.prettierignore'
---

# Linting

**Always lint with `scripts/lint.sh`**: no argument lints what the branch
changed, `scripts/lint.sh <file-or-dir> ...` lints those, `--fix` applies the
fixes first. It runs what CI's Lint job runs (oxlint, ESLint, Prettier) and
prints a pass/fail, and it's allowlisted.

Do **not** run `npx eslint` yourself. ESLint here is type-aware and one file
under `packages/frontend/core` needs about 3 GB, more than Node's default heap
in a container, so it dies with "JavaScript heap out of memory". The script
sets the heap from the memory limit.
