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

### Draft the checks

Write the checks before driving. Whoever wrote the change doesn't write its
checks: brief a subagent with the task text, the feature file, and the "Draft
the checks" and "Review the checks" sections only, not the diff or your
reasoning, and drive the checks it returns. When the change edits the feature
file, give it the file as it was before (`git show <base>:<path>`), which
doesn't describe the fix. A check is one behaviour as a person meets it (the
page region, the actions, the end state in UI terms, never a function or a
component), plus these fields:

- `source`: the task note's own words, copied verbatim, that the check was
  read from; the sentence or clause that carries the requirement. A check the
  task doesn't ask for says so instead: `invented: <the assumption>`, for the
  user to correct, or `asked: <question> / <answer>` (see "Read the diff
  once").
- `why`: the bug it would catch, or what goes wrong if the behaviour doesn't
  hold. "A valid selection is thrown away on every load" is a reason; "checks
  that selection works" is the claim again.
- `intent`: `changes` (it proves the change did something) or `preserves` (it
  guards something the change could break; name the changed screen or
  setting that could break it).
- `baseline`: `fail`, `pass` or `unknown`: what the app before the change does
  with it. A `changes` check is normally `fail`, a `preserves` check `pass`.
  Picture last week's app while you fill this in: a free pass shows up now,
  not after the run comes back green. `unknown` is an honest answer.
- `witness`: `success` (something works) or `refusal` (something is rightly
  turned away, hidden, cleared or disabled).
- `needs`: what it relies on besides this checkout's server and Chrome: a
  backend on :3010, a cloud workspace, a server outside the app (weather,
  search), or nothing.
- `proof`: what in the shot or `eval` read shows the check ran in this run:
  the run marker on what it created (write `<marker>` in the actions where
  it is typed; see "Drive them"), a marked attempt the app turned away, or,
  when the check creates nothing, a value read during the run.

### Read the diff once

With the checks drafted, read the diff once (the branch against its
merge-base with stage, uncommitted changes included; for a change already
merged, its merge commit against the first parent), against the task text,
for gaps. List:

- each addition the task never asked for;
- each removal or narrowing: a deleted route, a dropped case, a tighter
  pattern, a reordered rule, a changed default.

Each one is a question for the user, through `mcp__run__ask_user` (a run that
may not ask, such as a worker, puts them in its result): name the change and
ask what the behaviour should be. Never answer it from the code, and never
turn it into a check yourself: a check read off the code agrees with
whatever the code does, so it can't fail. An answer becomes a check with an
`asked:` source and goes through the review below. A question the user waves
off is listed in the PR as not checked.

### Review the checks

Reject a check, and have it rewritten, when it:

- only asserts that something is there (present is not working);
- claims a layout without a geometry assertion (`getBoundingClientRect`);
- names no page region;
- depends on state the run doesn't control (another checkout, prod data, the
  clock);
- uses a selector no `verify-app.sh eval` on the running page has confirmed
  (a guessed `affine-paragraph` matches nothing: blocks are `notesgraph-*`);
- lacks a field, or quotes words the task note doesn't contain (copy the
  words, or relabel the source `invented:`);
- has a `why` that restates the claim;
- is `intent: changes` with `baseline: pass`: it passed before the change
  existed, so it proves nothing;
- creates a note, title or block without the run marker in it.

A selector that exists only once a check has run (a journal's paragraph)
is confirmed on a throwaway copy of that state, then `reset`.

Reject the set, and have checks added, when:

- no check is `intent: changes` with `witness: success`. A set of refusals
  passes on an app that refuses everything; the new thing has to be seen
  working;
- a rule with an on and an off is checked one way only. A check that
  something is cleared, hidden, rejected, disabled or filtered gets its
  opposite: a valid one is kept, shown, accepted, enabled or let through.
  Over-eager code passes the first by accident:

| The task says             | The obvious check         | The one that catches the bug |
| ------------------------- | ------------------------- | ---------------------------- |
| clear a stale selection   | a stale one is cleared    | a valid one survives         |
| hide the panel when empty | an empty one is hidden    | a non-empty one still shows  |
| reject an invalid key     | an invalid key is refused | a valid key still works      |

### Second opinion

Before driving, a session that didn't write the checks and sees only the task
text and the checks attacks them with [reviewer.txt](reviewer.txt). Write its
prompt to a new empty folder (`mktemp -d`): reviewer.txt without its `#`
lines, then `THE TASK:` and the task text verbatim, then `THE CHECKS:` and
the checks with their fields. Run the first of these that answers with JSON
naming every check:

```bash
command codex exec -s read-only --skip-git-repo-check -C <dir> - < <dir>/prompt.txt
command claude -p --safe-mode --tools "" --no-session-persistence --system-prompt "You review verification checks." < <dir>/prompt.txt
```

`command` skips a shell alias of the same name: on the laptop `claude` is an
alias for `wf ai`, which swaps in its own task's prompt, adds tools, writes to
that task and still exits 0. Codex is another vendor, with other blind spots.
For `claude -p`, `--tools ""` leaves it nothing to open, `--system-prompt`
replaces the default prompt that carries the git status, and `--safe-mode`
skips CLAUDE.md. Where neither answers (no Codex, and `claude -p` says "Not
logged in", as on the cloud runner), brief a fresh subagent with the prompt
file's text and tell it to open no files.

Its output is advice. For each check it calls redundant or unreachable, and
each check it says is missing, change the set or keep it and say why. Put the
reviewer's name and verdicts beside the checks table in the PR. With no
reviewer at all, say so: the checks were reviewed only by the session that
wrote them.

### Drive them

Start the evidence run before the first action (`scripts/verify-app.sh run
start [label]`, see Evidence). The run marker is `vfy-` and the run's folder
name: `run .verify/evidence/20261221-153012-tags` gives
`vfy-20261221-153012-tags`. Every note, title or block a check creates
carries the marker; type it into the title or the text. A pass needs the
marker visible in the check's shot, or in the text its `eval` returned, on the
thing the check created. A refusal check sends a marked attempt and shows it
turned away. A check that creates nothing passes on a value read during the
run, quoted with the shot. A status code or the absence of an error is never
evidence. Before a shot or a read, wait in the `eval` for the check's region
to render: straight after a load, the shot can be a blank page.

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
showed. A pass on the second run doesn't cancel a fail on the first: a timing
bug shows on some loads only.

Done when every check has been driven, and each pass shows its proof in a read
shot or `eval` output.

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

The check fields, the rules on the set, the diff read, the run marker and
[reviewer.txt](reviewer.txt) are ported from Opslane Verify
(https://github.com/opslane/verify, `skills/verify/SKILL.md` and
`scripts/prompts/reviewer.txt` at f7ed07b). MIT License, Copyright (c) 2026
Opslane.
