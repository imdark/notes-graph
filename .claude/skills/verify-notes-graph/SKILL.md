---
name: verify-notes-graph
description: Prove a notes-graph change in the real app. Launches this checkout's own web app on its own port, checks the app it drives is built from this checkout, drives it, and keeps a screenshot per claim. Use before calling a UI or app-behaviour change done, and to reproduce a UI bug before and after its fix.
---

# Verify a change in this checkout's app

`scripts/verify-app.sh` runs this checkout's own app: its own dev-server port
(from 8090 up), its own Chrome profile and CDP port, its own `.verify/` folder.
The server on :8080 and the debug Chrome on :9333 belong to whoever started
them; this skill works only with the ones it launched.

Run the five steps in order. Each ends on the line that says when it is done.

## 1. Launch

```bash
scripts/verify-app.sh launch          # or: launch mobile
```

The first build takes about a minute. The page's API calls go to a backend on
:3010 when one answers there; otherwise to app.notesgraph.com without cookies,
which gives a signed-out app with a local workspace ("Demo Workspace" with a
"Getting Started" note). `DEV_API_TARGET=<url>` picks another server.

Done when launch ends with three `ok` lines (the doctor's).

## 2. Doctor

```bash
scripts/verify-app.sh doctor
```

It asks the server's `/__checkout` route which checkout it runs from and
compares that with this one, then checks the debug Chrome's page is on that
port. `open`, `eval`, `type` and `shot` run the same checks and refuse on a
mismatch. A `FAIL` stops the run: `cleanup`, then `launch` again.

Done when it prints three `ok` lines. Run it again after any restart.

## 3. Drive

Find the feature in [features/README.md](features/README.md): one file per
feature, with its route, the steps to reach each screen, and what needs a
cloud workspace.

Write the checks before driving: for each claim, the page region, the actions
and the end state in UI terms. Whoever wrote the change doesn't write its
checks: brief a subagent with the task text and the feature file only, not the
diff or your reasoning, and drive the checks it returns.

Reject a check, and have it rewritten, when it:

- only asserts that something is there (present is not working);
- claims a layout without a geometry assertion (`getBoundingClientRect`);
- names no page region;
- depends on state the run doesn't control (another checkout, prod data, the
  clock);
- uses a selector no `verify-app.sh eval` on the running page has confirmed
  (a guessed `affine-paragraph` matches nothing: blocks are `notesgraph-*`).

```bash
scripts/verify-app.sh open @/journals            # @/ = the current workspace
scripts/verify-app.sh eval "document.querySelector('[data-testid=sidebar-new-page-button]').click()"
scripts/verify-app.sh type "Title{Enter}A line"  # real key events; {Enter} {Backspace} {Tab} {Space}
scripts/verify-app.sh reset                      # new browser data: a new local workspace
```

`eval` awaits a promise and prints the JSON result, so one call can click,
wait and read back the state. List the `data-testid`s on a screen with
`eval "[...document.querySelectorAll('[data-testid]')].map(e => e.dataset.testid)"`.

A screen that needs a cloud workspace can't be reached signed out. Say "UI not
verified: needs a cloud workspace" in the task note and PR, next to the
tests that cover it.

When a screen has no feature file, or a file's steps are wrong, write or fix
the file in the same change.

When a check fails, decide whether the check or the product is wrong. The check
is wrong when fewer actions ran than it planned, it slid down to "is visible",
or 5 or more clicks made no progress: fix the check and run it once more. A concrete
observation of the app (a wrong value on screen, an error in the console) means
the product is wrong. Two runs per check, then stop and report what each run
showed.

Done when every claim the change makes has been looked at on screen.

## 4. Evidence

```bash
scripts/verify-app.sh run start [label]    # .verify/evidence/<time>[-label]/
scripts/verify-app.sh shot <name> [path]   # <run>/NNN-<name>/: <name>.png, .html, .console.json
scripts/verify-app.sh run pass             # or: run fail [step], keeps that step and one either side
```

One screenshot per claim. Each shot's folder also holds the page's HTML and
the console errors since the previous shot (`[]` when none). `shot` adds a
line to the run's `index.tsv` (time, step, commit, URL, error count); the
commit reads `<sha>+uncommitted` when the tree had changes, so commit before
the final shots. A shot with no run going starts one. Read each PNG and write
what it shows; an unread screenshot is not evidence.

`.verify/` goes away with the worktree. Keep the evidence with the run: upload
each claim's PNG with `mcp__run__upload_artifact` when that tool is loaded,
and list each shot (name, what it shows) in the task note and the PR
description. The HTML stays on this machine: it can hold tokens and note
text, so never upload, attach or paste it (the cloud runner's
`upload_artifact` refuses it).

**A bug** needs four shots:

1. Name the right end state and the wrong one in UI terms ("the moved item
   shows under Inbox" / "the item is gone").
2. Before the fix, see the wrong state twice through the real UI, with `reset`
   between: `before-1`, `before-2`.
3. After the fix, see the right state twice the same way: `after-1`, `after-2`.

A unit test or a plausible diff is not after-evidence. When the wrong state
won't reproduce, the fix is unproven: say so.

Done when each claim has a read screenshot and the shots are uploaded or
listed.

## Bank a passing drive

Before Cleanup, while the server still runs: when the drive passed and no
smaller test covers it, turn it into a spec in `tests/notesgraph-local/e2e`
and run it with `scripts/verify-app.sh e2e <spec>`. [bank.md](bank.md) has
when to bank, how a drive step becomes a spec line, and the three runs to do.

Done when the spec is committed with its runs, or the PR says why the drive
was not banked.

## 5. Cleanup

```bash
scripts/verify-app.sh cleanup
```

Stops this checkout's Chrome and dev server (only processes started from this
directory), removes the Chrome profile and the port choice, and keeps
`.verify/evidence`.

Done when it prints no warning about the port.

## Changing this skill

A skill never executed is a draft. After changing this file,
`scripts/verify-app.sh` or a feature file, run Launch to Cleanup once and keep
the shots.
