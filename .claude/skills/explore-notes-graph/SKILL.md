---
name: explore-notes-graph
description: Exploratory QA on this checkout's notes-graph app - looks for bugs nobody has claimed, in a time box (3 min quick, 15 min full). Writes a charter per behaviour from the feature files, runs one probe at a time with a written hypothesis, tries hard data (long titles, CJK and RTL text, emoji, 500 blocks, an empty workspace), replays each failure from a new workspace, and reports. A claim that a control did nothing needs a before and an after shot. Report-only; files each confirmed bug as a task, and puts each product call (works as built, still confusing) to the user as 2-4 behaviour options. Use when asked to explore, QA, smoke-test or look for bugs in the app or a route.
---

# Explore the app for bugs

verify-notes-graph proves the claims a change makes. This skill goes looking
for the bugs nobody claimed. It changes no code: it writes a report, files
each confirmed bug as a task with its shots, asks the user to choose a
behaviour for each product call, and writes the feature files for routes
that have none. A normal fix run takes it from there.

It runs on `scripts/verify-app.sh` (launch, doctor, open, eval, type, shot,
reset, cleanup; see the verify-notes-graph skill) and adds
`scripts/explore-app.sh` for the time box, the probe log, console errors and
replay. Method adapted from gstack `/qa` (MIT): its exploratory method, issue
taxonomy and worst-case values.

## Rules

- **Time box.** Quick: 3 minutes. Full: 15. The clock starts at `start`,
  after launch. When `left` says the time is over, stop probing and write
  the report; never start a second clock for the same run.
- **One probe at a time.** A probe is one `verify-app.sh` command plus its
  checks, run through `explore-app.sh probe '<hypothesis>' ...`. The
  hypothesis is written to the log before the command runs. Never batch two
  actions into one probe's `eval`.
- **Prove the normal path first.** In each charter, the first probe shows the
  behaviour working with ordinary input. Then break one thing at a time.
- **Check the check.** When a probe's selector matched nothing, or the shot
  caught a page mid-load, the probe observed nothing: `unclear`, and fix the
  probe before blaming the app.
- **Read the shot.** Each probe takes a shot. Open the PNG with Read before
  you call it pass or fail, then `observe pass|fail|unclear '<what it shows>'`.
  The next `probe` or `replay` refuses until the last one has its observation.
- **"Nothing happened" needs a pair.** An observation that a control did
  nothing, showed no feedback or left the screen unchanged needs a before
  shot and an after shot about 2 s after the action (`probe --pair`), and
  you read both. Without them it is `unclear`. A still pair can't prove a
  timing claim (it was slow, it flickered, a spinner came and went): those
  stay `unclear` too. See [Claims that nothing happened](#claims-that-nothing-happened).
- **Replay before reporting.** A failure is a bug only after `replay <from>
<to>` shows it again from a new workspace, with the same commands. Another
  input, or a test, is not that replay. A failure the time box stopped you
  from replaying is reported as unconfirmed, not filed.
- **Nothing passes by default.** Missing prerequisites (needs a cloud
  workspace), no stated expectation, no observation, a timeout or a refusal
  is `unclear`, never `pass`.
- **A product call is not a bug.** When the app does what its code was
  written to do and a person would still be stuck or confused, don't file a
  bug and don't pick a fix: the user chooses the behaviour (step 7).
- **Report-only.** Don't edit app code in an explore run.
- **Never sign in or out**, and never point the app at prod data: the run
  uses the signed-out local workspace or a local backend on :3010.

## 1. Launch

```bash
scripts/verify-app.sh launch          # or: launch mobile
```

Done when it ends with the doctor's three `ok` lines. The time box has not
started yet.

## 2. Charters

Pick the routes to explore: the ones the user named, else the ones a recent
change touched, else the routes in
[features/README.md](../verify-notes-graph/features/README.md) that have no
file. Read each route's feature file.

Write one charter per behaviour into the report (the template has the
table). Five fields, from the feature file:

| Field          | Says                                                                                  |
| -------------- | ------------------------------------------------------------------------------------- |
| Contract       | what the behaviour promises, in UI terms ("a new note shows in All docs")             |
| Risk           | what would hurt if it broke, and its severity if it did                               |
| Entrypoint     | the route and the first command                                                       |
| Isolation      | what state it needs and what it leaves behind (a new note, a reset)                   |
| Exit condition | when the charter is done: the normal path seen, plus N hard-data probes, or the clock |

Quick: one or two charters. Full: as many as fit, most risky first. Write
the charters before `start`; they don't count against the clock.

## 3. Start the clock

```bash
scripts/explore-app.sh start quick    # or: start full
```

It makes `.verify/explore/<run>/` with `probes.md`, `probes.cmd` and
`report.md`, and installs a console hook in the page.

## 4. Probe

```bash
scripts/explore-app.sh probe 'New note opens with the caret in the title' \
  eval "(async () => { document.querySelector('[data-testid=sidebar-new-page-button]').click(); await new Promise(r => setTimeout(r, 1500)); return location.pathname; })()"
scripts/explore-app.sh observe pass 'shot: an empty note, caret in the title; sidebar shows it under Inbox'
scripts/explore-app.sh probe 'A 300-character title wraps and stays readable' type "$(printf 'Customer Experience and Platform Reliability Engineering %.0s' 1 2 3 4 5)"
```

`probe` refuses once the clock runs out (exit 3). Each probe prints the
command's output, the shot's path (also in `probes.md`) and the console
errors since the last probe. A probe can also run this script's own commands:

- `click '<css>' ['<text>']`: a real mouse click on the first visible match
  whose text starts with `<text>`. It clicks nothing, and says why, when the
  match is missing, disabled or covered. Prefer it to an eval's `.click()`.
- `paste '<text>'` or `lines 500`: text into the focused editor in one step
  (typing 500 blocks would use the whole box), as in
  `probe '500 pasted lines make 500 blocks' lines 500`.

On each screen, check:

1. **States**: empty, loading, error, and full/overflow (long text, many
   items). Text cut off with no way to see the rest is a bug.
2. **Console**: the `console` line after each probe. Any new error or 4xx/5xx
   is a finding, even when the screen looks right. The hook is a page hook:
   it misses errors during a page load and in workers, and says
   `reinstalled` when a reload dropped it.
3. **Controls**: each button and menu on the screen does what its label says.
4. **Navigation**: the route in and out, back, and a reload keeps the state.
5. **Persistence**: what you typed is still there after a reload.

The hard data is in [hard-data.md](hard-data.md). Pick per field, one value
per probe, so a failure points at one input.

Done when each charter's exit condition is met or the clock runs out.

### Claims that nothing happened

One shot can't show that a control did nothing: the answer may come after
the shot, or where the shot didn't look. So when the point of a probe is
whether anything happens, run it as a pair:

```bash
scripts/explore-app.sh probe 'Share on a local workspace opens its menu' \
  click '[data-testid=local-share-menu-button] button'
scripts/explore-app.sh observe pass 'shot: the Share menu with Enable NotesGraph Cloud and Copy Link'
scripts/explore-app.sh probe --pair 'Copy Link shows "Copied link to clipboard"' \
  click '[data-testid=local-share-menu] button' 'Copy Link'
scripts/explore-app.sh observe pass 'before: the Share menu, no toast; after: the same menu and the toast at the bottom right'
```

`--pair` shoots just before its command and again 2 s after the command
began, with no wait for the page in between. The command's own overhead
comes first, so the after shot lands about 2 s after the action, inside the
3 s a toast stays up (`toast.ts`). The log gives both paths.

- Read both shots, then write the observation with `before:` and `after:`,
  saying what each shows. `observe` refuses an absence claim on a pair
  without them.
- On a probe with no pair, `observe` notes the claim `unclear` and says to
  rerun the action with `--pair`. Use `--pair` from the start when you expect
  nothing might happen.
- Give a pair the action alone: a click or a key, no waits in the eval. When
  the after shot began more than 2.5 s after the command, the pair is late
  and the claim stays `unclear`.
- Check the check before blaming the app. Menus here are Radix menus
  (`packages/frontend/component/src/ui/menu/desktop/root.tsx`), which open on
  `pointerdown`: an eval's `.click()` on a menu trigger does nothing,
  whatever the app does. An eval's `.click()` also has no user gesture and
  doesn't focus the page, so the browser refuses a clipboard write: run 3
  saw Copy Link show no toast that way, twice, and show it with `click`.
  Rerun an absence with `click` before you call it a failure.
- A still pair can't show how long something took or what came and went
  between the shots ("slow", "it flickered", "the spinner never stopped").
  Note those `unclear`, or measure in the eval (`performance.now()` before
  and after) and cite the number.

`scripts/lib/explore-claims.mjs` holds the wording `observe` and `check`
catch: did nothing, nothing happened, no feedback, no visible change, didn't
respond, stayed the same, no toast appeared, and their variants. The rule is
about the claim, not the words: rephrasing "did nothing" past the check
doesn't make one shot enough.

## 5. Replay each failure

```bash
scripts/explore-app.sh replay 3 6     # reset, then P03..P06 again as R03..R06
```

Pick the range from the probe that set up the starting state to the probe
that failed. `replay` resets the browser (a new local workspace) and reruns
those exact commands, with shots. A probe that named a docId or workspace id
won't replay: write probes with `@/` paths and testids. Read the R shots: the
failure is confirmed when the same wrong state shows again. Its `before-1` is
the P shot and its `before-2` the R shot. A pair probe replays as a pair, so
a claim that nothing happened is confirmed by both R shots of its pair.

The replay counts against the clock; when it runs out first, the finding is
unconfirmed.

## 6. Report

Fill in `.verify/explore/<run>/report.md`: the charters with their outcome,
the findings with severity and evidence, what was not checked and why.
Severity:

| Severity | In notes-graph                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------ |
| critical | data loss (note text, blocks or links gone or garbled), a blank or crashed page, editing blocked |
| high     | a feature broken with no workaround                                                              |
| medium   | works, with a visible problem and a workaround                                                   |
| low      | cosmetic                                                                                         |

Category, from gstack's taxonomy: visual, functional, UX, content,
performance, console, accessibility.

Then run `scripts/explore-app.sh check`. It lists each report line that
claims nothing happened, outside Charters and Not checked, whose section
names no pair's `-before` shot. Name the pair, or move the claim to Not
checked as `unclear`.

## 7. Bug or product call

A confirmed finding takes one of two paths.

- **Bug:** the app breaks its own promise: the feature file's contract, the
  control's label, or what its code is trying to do (an exception, a handler
  that fails, a state its own logic calls wrong). Data loss, a crash and a
  console error are always bugs. File it (step 8).
- **Product call:** the app does what its code was written to do, and a
  person would still be stuck or confused: a guard that stops them with no
  reason shown, a control that is off with no hint, a default that
  surprises. There is no one right fix, and choosing is the user's call. Don't
  file a bug, and don't pick a fix.

To tell them apart, read the code that handles the action and write one
line, from the code, on what the person tried and what stopped them. When
the code doesn't settle it, treat it as a product call and say so in the
question.

For a product call, upload the before-1 and before-2 shots, then ask the
user with `mcp__run__ask_user` (`AskUserQuestion` outside NotesGraph):

1. The one line on what the person tried and what stopped them, with the
   file and line.
2. Two to four behaviours, each leading to different code, each with its
   cost in plain words. Ask what the person should see, not how to build it.
   Put your pick first, ending in "(Recommended)", and say what it rests on.

The shape, with a made-up finding:

> Clicking X does nothing while Y is empty: `x-button.tsx:40` returns early
> and shows nothing. What should a person see?
>
> - Say why, in place (Recommended): clicking X says Y is needed. The
>   smallest change, and the rule stays.
> - Turn X off until Y is filled, with the reason on hover.
> - Drop the rule, so X works without Y: simplest for the person; check
>   what reads Y later.
> - Leave it: no change, and the next person gets stuck the same way.

Wait for the answer. Write it under Product calls in the report. Then,
after the duplicate check in step 8, file the chosen behaviour as a task,
not a bug (`wf task create --type Task --repo notes-graph ...`), saying
what was chosen and why. When the user keeps things as they are, write that into the
route's feature file as decided behaviour, so later runs don't ask again. In
a run that may not ask the user (a worker run), put the question and its
options under Product calls for the agent that started you, and file
nothing.

## 8. File confirmed bugs

For each confirmed bug (replayed, and not a product call), unless the user
asked for a report only:

1. Check it isn't filed: `rg -il '<two words from the title>' ~/.wf/tasks`
   (every project) and the open PRs (`gh pr list --search '<words>'`). If it
   is, add your shots to that task instead.
2. Upload the before-1 and before-2 PNGs with `mcp__run__upload_artifact`
   when that tool is loaded.
3. Write the description to `.verify/explore/<run>/bug-<n>.md`: the wrong
   state and the right one in UI terms, severity, the probe commands from the
   starting state, the shot links, the commit. Then
   `wf task create --type Bug --repo notes-graph --description "$(cat .verify/explore/<run>/bug-<n>.md)" '<title>'`.
4. Put the task key next to the finding in the report.

Unconfirmed findings go in the report only.

## 9. Feature files

For each route explored that has no file in
`.claude/skills/verify-notes-graph/features/`, write one in the same shape as
the others: the route, how to reach each screen, what works signed out and
what needs a cloud workspace, dated ("checked 2026-12-15"). Add its row to
`features/README.md` and take its name out of the "no file yet" list. Fix a
file whose steps turned out wrong.

## 10. Cleanup

```bash
scripts/verify-app.sh cleanup
```

`.verify/` goes away with the worktree: upload the report's shots, and put the
report in the PR or the task note that asked for the run.

## Changing this skill

After changing this file, `scripts/explore-app.sh` or the template, do one
quick run and keep its report and shots. The first two runs are in
[example-run/report.md](example-run/report.md): a filled-in report, a
finding confirmed by replay and one that wasn't. Run 3,
[example-run/run3-report.md](example-run/run3-report.md), has the pair
probes: a claim refused, one that stood, and one the harness caused.
