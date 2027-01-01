# Working in this repo

## Deploys ship only what is merged to main

Merge first: PR into `stage`, then `scripts/release.sh` fast-forwards `main`
and deploys it. Deploy nothing from a task branch, a worktree or an
uncommitted tree (prod and APK alike); the `deploy-prod` and
`deploy-android-apk` skills have the details.

## One command, one operation

Run each script or meaningful operation as its **own** Bash invocation. Do
**not** bundle several into a single command.

- ❌ chaining unrelated steps: `scripts/foo.sh; scripts/bar.sh`, `a && b && c`
- ❌ mixing a script with other logic: `grep … ; python3 - <<'EOF' … EOF`
- ❌ piping one script's output into another script
- ✅ one call per step: run `scripts/foo.sh`, see the result, then run `scripts/bar.sh`
- ✅ a simple read-only pipe is fine: `grep … | head`, `… | sort | uniq`

Why: bundled commands (especially with `;`, `&&`, background `&`, or inline
`<<EOF` heredocs) trigger extra approval prompts and defeat the per-command
allowlist in `.claude/settings.json`. Keeping each operation separate keeps
the allowlist matching and the loop prompt-free.

If a recurring multi-step operation keeps needing a bundled command, make it a
**script** under `scripts/` and allowlist that one script instead — e.g.
`scripts/task-git.sh` (branch/commit), `scripts/deploy-bg.sh` (detached
deploy), `scripts/add-i18n.mjs` (add an i18n key), `scripts/build-android.sh`.

## Searching the code — use ripgrep

Reach for **ripgrep (`rg`)** or the built-in **Grep tool** (which is ripgrep
under the hood) for code search — **not** `grep -r`. `rg` is far faster on this
monorepo, respects `.gitignore`/`.ignore` (so it skips `node_modules`, `dist`,
build output by default), and has cleaner multiline/glob support.

- ✅ `rg -n "pattern" packages/frontend/core/src` — recursive, gitignore-aware
- ✅ the **Grep tool** — prefer it for exploratory searches; no Bash approval,
  and it won't dump build artifacts at you
- ✅ scope with `-g '!**/dist/**'` / `-g '*.ts'` instead of long `--include`/prune
- ❌ `grep -rn … .` — slow here, walks `node_modules`/`dist`, noisy

`grep` is still allowlisted and fine for a quick read-only pipe on a file or a
command's output (`… | grep foo | head`); just don't use it as the _recursive
codebase search_ tool — that's `rg`'s job.

Start with `rg` for text. For a symbol, ask `node scripts/code-graph.mjs`: `def`,
`callers` and `callees` take a name or `Class/member`, `importers` a file or
module, `outline` a file. It leaves out other classes' methods of the same name
and lists the calls it can't settle apart. An agent run has the same answers as
its `code_def`, `code_callers`, `code_callees`, `code_importers` and
`code_outline` tools.

To link the code a note mentions, run `wf notes read <docId> | node
scripts/code-mentions.mjs` (`code_mentions` in an agent run) and pass its `links`
to NotesGraph's `link_code_mentions`. It links a name only when one declaration or
file fits.

Before you rename or delete, get the exact references:
`node scripts/code-refs.mjs DocsService/createDoc`. It takes about 20 s and up to
5 GB of memory, so run it on a local computer only, one at a time.

That script also renames a symbol (`--rename addDoc` prints the diff,
`--rename addDoc --write` applies it) and says whether one can be deleted
(`--unused`: "Yes", "No" with the references, or "Not certain" with what to
check). Read the places a rename lists as left alone, then typecheck.

## Rules for some files: `.claude/rules/`

Claude Code loads each of these when you read a file its `paths:` match. If
yours didn't, read the file before you do what it covers:

- `typecheck.md`: typecheck with `scripts/typecheck.sh --changed <dir>`, never
  raw `tsc`.
- `lint.md`: lint with `scripts/lint.sh`, never raw `eslint`.
- `feature-flags.md`: a new feature ships behind a flag, stamped with the
  commit that added it.

Put a rule that only matters for some files there, not here.

## Specs

What the system does is specified in `openspec/specs`, one folder per
capability. `openspec/README.md` lists them and says how they are written.

- A PR that changes behaviour updates the matching `spec.md` in the same PR,
  and its `sources.md` when files move. A new capability gets a new folder.
- Specs say what the code does: add no requirement the code does not meet.
- A small change edits the spec directly. A large feature can start with
  `/opsx:propose`.
- Check with `scripts/check-specs.sh`. `scripts/lint.sh` runs it when a file
  under `openspec/` changed, and so does CI's Lint job.

## Working in a git worktree

Start a task with `wf start <KEY> --base stage --worktree`. PRs go into
`stage`, and the main checkout often has uncommitted files (e.g.
`i18n-completenesses.json`), so leave its branch alone. `wf start` fetches
`stage` first, and from an agent's shell it makes a worktree anyway.

Run `scripts/worktree-setup.sh` once in a fresh worktree (`wf start` does it
when it creates one). Do **not** symlink main's `node_modules` into the
worktree: workspace packages then resolve to main's sources, so vitest tests
main's `@notesgraph/plugin-sdk`, tsc reports main's blocksuite exports, and
`yarn notesgraph server genconfig` writes into main. The script gives every
`node_modules` (root, `tools/agent-runner`, `packages/backend/server`, ...) its
own directory with third-party packages linked to main and workspace packages
pointing at the worktree. It also links main's built native addon and the
generated edgeless templates, and copies the Android `local.properties` and
`google-services.json`.

- Run vitest from the repo root, e.g. `npx vitest run tools/agent-runner`;
  the root config holds the setup files and aliases.
- The first `scripts/typecheck.sh` builds the referenced projects' `dist`
  (about 45 s for core on a Mac, then about 3 s). Use `--changed`. tsc on
  core needs about 2.5 GB of memory: under a smaller container limit it
  crawls, and `NODE_OPTIONS=--max-old-space-size` makes that worse.
- The native addon is main's build: rebuild it in the worktree if the branch
  changes Rust code.

## Other allowlisted verify/loop scripts

- `scripts/verify-app.sh` — this checkout's own app on its own port and Chrome,
  checked against `/__checkout` before each step; the `verify-notes-graph`
  skill says how to prove a UI change with it. Use it from a worktree.
- `scripts/break-app.sh`: on top of `verify-app.sh`, a second tab, the
  network offline or slow, and guarantee checks counted "held N of M"; the
  `break-notes-graph` skill says how to attack a change with it.
- `scripts/debug-local-server.sh` — local backend on :3010 (`up`/`token`/
  `workspace`/`stop`): Postgres + Redis in Docker, migrations, the server.
  Use it, not `yarn notesgraph server init`, which hangs at a prompt.
- `scripts/debug-local-web-dev.sh` — local web dev server + a scripted debug
  Chrome (`up`/`inspect`/`eval`/`type`/`shot`) for CDP verification without the
  interactive MCP. It serves this checkout only: when another checkout holds
  :8080 it says so and fails, and `DEV_PORT=8081 ... up` serves beside it. Defaults to the shared :8080 and :9333.
- `scripts/mac-tests.sh` (`unit`/`e2e`/`package`, or all): the desktop app's Mac
  checks. CI doesn't run them. Run it only when the user asks: `e2e` opens
  windows on their screen.
- `scripts/check-syntax.sh` — quick syntax check.
- `scripts/deploy-watch.sh` — stream deploy milestones (use with the Monitor tool).
- `scripts/mobile-emulator.sh` — Android emulator up/install/shot.

Prefer these allowlisted scripts over ad-hoc piped commands so the loop stays
prompt-free.
