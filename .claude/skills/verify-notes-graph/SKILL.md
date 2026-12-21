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
  clock).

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
scripts/verify-app.sh run start [label]    # .verify/evidence/<time>[-label]/, then its precheck
scripts/verify-app.sh check <id>           # the commands that follow drive check <id>
scripts/verify-app.sh shot <name> [path]   # <run>/NNN-<name>/: <name>.png, .html, .console.json
scripts/verify-app.sh run pass             # or: run fail [step], keeps that step and one either side
scripts/verify-app.sh report               # the verdicts; also written to <run>/report.md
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

### Precheck

`run start` probes the parts a check can depend on into `<run>/precheck.json`
(each part's log in `prechecks/`): `server` (this checkout's server answers
`/__checkout` with this checkout), `chrome` (the debug Chrome shows that
server) and `backend` (a backend on :3010, or `DEV_API_TARGET`, answers
`/info`; signed out against app.notesgraph.com counts as down). Every check
needs the server and Chrome, and `backend` too when its `needs` says so. A
down part makes only the checks that need it "could not run", never failed.
A part no probe covers (a cloud workspace, a server outside the app) goes
under Not checked, and a fail on a check that needs it is marked as maybe
environmental. After a restart, run `scripts/verify-app.sh precheck` again.

### Report

Before each check's first action, run `check <id>`: the commands up to the
next `check` are recorded in `<run>/drive.jsonl`, which compare replays.
After driving, write three files in the run folder:

- `checks.json`: one entry per check. `needs` names `backend`,
  `cloud-workspace` or an outside server, or is empty. Other fields of the
  check may go in too.
- `claims.json`: each check id with the changed files it covers.
  `scripts/verify-app.sh coverage` lists the changed files (the diff
  against the merge-base with origin/stage, uncommitted and untracked files
  included, tests left out) and the checks that claim each.
- `results.json`: one entry per check. `outcome` is `pass`, `fail` or
  `could-not-run`; `proofSeen` says the check's proof is in its shot or
  `eval` read; `evidence` names files in the run folder. List each skipped
  screen and each question the user waved off under `notChecked`.

```jsonc
// checks.json
{ "checks": [{ "id": "C1", "title": "…", "intent": "changes", "needs": ["backend"] }] }
// claims.json
{ "C1": ["packages/frontend/core/src/desktop/pages/workspace/detail-page/journal-weather-band.tsx"] }
// results.json
{
  "results": [
    { "id": "C1", "outcome": "pass", "observed": "…", "proofSeen": true, "evidence": ["003-after-1/after-1.png"] }
  ],
  "notChecked": [{ "what": "…", "why": "…" }]
}
```

`scripts/verify-app.sh report` prints one line per check, then four answers
kept apart:

- Proven: passes whose evidence file exists in the run, with `proofSeen`. A
  pass naming no file, or a file that is missing (`run fail` prunes steps),
  is not proven; a fail needs its file too.
- Behaviour: passes and fails as reported.
- Ran: the checks, and how many could not run (reported so, stopped by a
  down part, or with no result).
- Covered: changed files no check claims.

Then Not checked, printed even when empty: your `notChecked`, the changed
files with no check, parts no probe covers, and claims by an id that is no
check. The report starts with `PASS` only when every check is proven. Paste
it into the task note and the PR.

### Compare against base

When a check fails and nobody can tell whether the change broke it or the
check, the harness or an older bug did, run the same checks on the
merge-base. Only by hand, never as a routine step:

```bash
scripts/verify-app.sh compare up             # the merge-base in its own worktree, port and Chrome
scripts/verify-app.sh compare run [id ...]   # replays the recorded checks; shots in <run>/base/
scripts/verify-app.sh compare report         # once <run>/base/results.json is written
scripts/verify-app.sh compare down
```

Read the base shots and `<run>/base/drive.log`, and write
`<run>/base/results.json` the same way. Each check gets a label: regression
(passes on base, fails here), pre-existing (fails on both), proves nothing
(a `changes` check that passes on base too), intended (a `changes` check
that fails on base), held (a `preserves` check that passes on both), fixed
(a `preserves` check that fails on base), or no conclusion (either side
could not run or is not proven). A base that could not come up concludes
nothing: say so. `scripts/verify-app.sh --base <command>` runs any drive
command on the base app. Put `<run>/compare.md` in the PR beside the report.

The precheck, the verdicts, coverage and compare are ported from Opslane
Verify (https://github.com/opslane/verify at f7ed07b:
`pipeline/src/lib/verdict.ts`, `changed-files.ts`, `scripts/precheck.sh`,
`scripts/compare.sh` and the report and compare sections of
`skills/verify/SKILL.md`). MIT License, Copyright (c) 2026 Opslane.

Done when each claim has a read screenshot, the shots are uploaded or
listed, and the report (with `compare.md` when compare ran) is in the task
note and the PR.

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
