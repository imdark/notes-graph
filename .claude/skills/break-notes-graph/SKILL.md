---
name: break-notes-graph
description: Try to break a notes-graph change the way the real world will, on this checkout's local stack (two tabs on one doc, the network gone mid-edit, a tab closed mid-typing, a reply lost after an MCP write, an agent run that ends badly, an automation cut off mid-run), and report what broke with a reproduction. Maps the seams, writes a charter and stops for approval, counts every guarantee as "held N of M", reproduces each finding twice and labels it new or pre-existing against base. Report-only; never fixes. Use after verify-notes-graph passes, or when asked to attack, stress or break a change.
---

# Break a change on the local stack

verify-notes-graph asks "does the change do what the task said?". This skill
asks the opposite: "how does it fail once it meets two tabs, a flaky network,
a restart, a model that ends badly, and the other actors that touch the same
data?". Run it after a verify drive passes, on the same stack.

It is not a hunt for odd input. Long titles, CJK and empty fields belong to
explore-notes-graph and unit tests, unless a real producer sends them: a model
filling in MCP tool arguments is one, so an empty or odd-but-valid value it
writes is in scope here. The bugs this skill looks for exist only when the
whole system runs:

- **Network and infrastructure:** the backend slow, refusing or hanging; a
  reply lost after the write committed; the backend or the agent runner
  restarted mid-job.
- **People:** two tabs, a double click, back, a reload mid-flow, closing the
  tab mid-typing, coming back after something changed.
- **Actors at once:** the browser, the sync gateway, an agent run writing
  through MCP, an automation on a schedule and the job lease reaper, all on
  the same note at the same moment.

Ported from Opslane Verify's `/break` skill (MIT, credit at the end). The
tools are `scripts/verify-app.sh` (launch, doctor, open, eval, type, shot,
reset, cleanup), `scripts/break-app.sh` (run folder, tabs, network faults,
guarantee checks), `scripts/debug-local-server.sh` (the local backend on
:3010) and two helpers in `scripts/lib`: `lost-reply-proxy.mjs` and
`model-stub.mjs`. [attacks.md](attacks.md) holds the seam map and the attack
recipes for notes-graph.

## Hard rules

- **Report only.** Never fix what you break, in app code or anywhere else.
  A harness fix (this skill's scripts) is the one exception, and it goes in
  the report.
- **Only the local stack.** This checkout's app from `verify-app.sh launch`,
  in a signed-out local workspace or signed in to the local backend on :3010
  as its dev user. Never prod, never app.notesgraph.com with cookies, never
  another checkout's server, never a shared database. Never docker-compose:
  the backend's containers come from `debug-local-server.sh`.
- **No dev server where the host forbids it.** With `NOTESGRAPH_NO_DEV_SERVER`
  set (the cloud runner shares the production host), nothing here can run.
  Write the seams and the charter, then hand the run to a machine that can
  (a laptop agent run) and say so.
- **Stubs for models.** Every model call goes to `model-stub.mjs`. A real,
  paid call happens only when the charter lists it with its cost and the user
  says yes.
- **A stub accepts anything.** When the change alters what is sent to a model
  (a tool schema, a prompt field), check the request against the provider's
  published schema or a free validation endpoint. That is not a paid call.
- **A finding is something you made happen on the running system.** Something
  you can only argue from the code is a *suspicion*: list it apart, with what
  it would take to show it.
- **Every finding is seen twice**, on two attempts from a clean state with
  the same steps, before it is reported.
- **A broken harness is not a finding.** When the fault you injected also
  broke what you observe with (the CDP session, the console hook, the proxy),
  say so and fix the harness, not the verdict.
- **Never sign in to anything but the local backend**, and only as
  `dev@notesgraph.com` (password `dev`).

## Before you start

1. Launch, as verify-notes-graph does, and see the doctor's three `ok` lines:

   ```bash
   scripts/verify-app.sh launch
   ```

   When it ends on `FAIL: the debug Chrome shows about:blank`, the doctor
   ran before the page loaded: run `scripts/verify-app.sh doctor` again. On a
   machine someone is using, the debug Chrome's window takes the keyboard and
   their typing lands in your test notes (the first run lost an attempt to
   it). Run Chrome headless there: point `CHROME=` at a small script that
   execs Chrome with `--headless=new` and the arguments it was given.

2. For seams that need a server (cloud sync, MCP writes, the agent runner,
   automations), start the local backend **before** `launch`, so the page's
   API calls go to it:

   ```bash
   scripts/debug-local-server.sh up
   ```

   It needs Docker. Without it, the cloud seams can't be attacked: list them
   under **Setup gaps** and carry on with the signed-out local workspace.

3. Start a run. It records the page `verify-app.sh` drives as tab 1 and makes
   the run's marker:

   ```bash
   scripts/break-app.sh start [label]   # .verify/breaks/<time>[-label]/, marker brk-<time>
   ```

   Everything you write goes in that folder. Weave the marker into every
   note title, line and MCP argument you create, so a read can't be fooled by
   leftovers.

4. Find the change: the task note, the PR, the diff. Unlike verify, this skill
   reads code: the task says what should happen, and only the code shows
   where it can fail (what calls the changed code, what it trusts, where it
   gives up). Code is for **aiming**. Judging comes from the running system.

5. Read the seam map in [attacks.md](attacks.md). Use only the slice the
   change touches, open each cited line you rely on, and drop entries the code
   no longer supports. Entries are leads, not proof.

### Reaching the state under test

A fresh workspace holds a Getting Started note and nothing mid-flight.
Getting to the state you want to attack is most of the work, so do it
cheaply:

- The product's own doubles first: the signed-out local workspace, the agent
  runner's `FakeNotesGraph` and `scriptedQuery` (`tools/agent-runner/src/__tests__`).
- `model-stub.mjs` for any model call, so you choose the bad answer.
- An expensive upstream stage (a real agent run) may be seeded through the
  MCP endpoint or SQL on the local Postgres, writing what the real code
  writes. Say so in the report.
- Give each attack its own note (and on the backend, its own workspace when
  it changes workspace state), so one attack's leftovers don't decide the
  next one's outcome. `break-app.sh reset` gives a new local workspace and
  keeps the run (`verify-app.sh reset` alone would leave the run's tabs
  pointing at the old browser).

When the stack is missing something (Docker, a config key, a dependency),
work around it and list it under **Setup gaps**.

## 1. Map the seams

A seam is anywhere the change hands work or state to something else. Write
`seams.md` in the run folder, one short entry per seam:

- **Actors** that touch the changed state: the page in each tab, the shared
  worker and IndexedDB, the sync gateway, MCP tools, the agent runner and its
  lease, automation crons and retries, the job reaper. Include actors the
  diff didn't touch that read or write the same data. They are where the
  collisions come from.
- **State** each one reads or writes: a doc (Y updates), a doc's meta (title,
  journal date), a registry job row, an automation run row, a file.
- **Moments between steps.** For each changed write, every actor that can
  read or change the same state before the next write. Write the exact
  interleaving you would force ("tab 1 checks the day has no journal, tab 2
  creates it, tab 1 creates one too") and what each actor should do. These
  are your best attacks.

### Other producers

For every function, query or check the change edits, list what already flows
through it on the base commit, not only what the task mentions. For each
piece of data the change consumes:

1. **List the producers:** older app versions, the server (MCP writes,
   `ensure_journal`, `wf task create`), the agent runner, automations,
   people (an import, a paste from Word), and failures (a write cut short,
   a retry, an update delivered twice).
2. **List the shapes each producer leaves**, with a source for each, never
   "some sample data". Include one that contradicts the task's own example.
3. **Produce each shape the cheapest honest way**: the real producer when you
   can (an MCP call, the old commit), else the shape written directly, and
   say so.

Skip this for data the change doesn't consume.

### Other consumers

For each piece of data the change produces or changes the meaning of, find
everything else that reads it: the other tab, the sidebar and All docs, MCP
`read_document` and search, the agent runner, notifications, the mobile app.
When it ends up in a prompt, the model is a consumer too. After each attack,
read the data through every consumer and check they agree.

If the map is empty (no second actor, no gap in time, no outside call), say
so and stop. A copy or styling change usually ends here.

## 2. Write the charter, then stop

### Which attacks apply

| If the change                                            | Try                                                                                                                   |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| edits a note or its meta                                 | two tabs on it; offline mid-edit, then reconnect; close the tab mid-typing                                            |
| checks, then writes (a "create if missing")              | two tabs or two devices doing it at once; a double click                                                              |
| saves through the backend                                | the backend restarted mid-save; the reply lost after the write                                                        |
| adds or changes an MCP tool                              | the reply lost, then a retry; odd but valid arguments a model would send                                              |
| runs in the agent runner or acts on what a run returns   | the model and agent attacks below                                                                                     |
| has an automation, cron or retry                         | a poison run, the runner killed mid-run (lease), two runs at once                                                     |
| calls an outside service (weather, GitHub, a model)      | it down, slow or hanging                                                                                              |
| reads a setting or feature flag                          | the shipped defaults: flag off, setting unset                                                                         |
| adds a rule that decides (a filter, a detector, a limit) | both directions: it fires when it shouldn't, and stays quiet when it should fire                                      |

When the task states a goal ("one journal per day") as well as a mechanism
("subscribe to the day's journals"), attack the goal.

### Starting states

Run each attack from the states that apply, not only a clean default:

- tabs: one tab, and the same note already open in another
- sync: online, and offline with edits waiting
- retries: the first attempt, and the last before the job gives up
- data age: fresh, and data left by an older version or a crashed run
- config: default, and the other value (e.g. `localStorage.disableSharedWorker`)

Name the state in the charter and how you reached it.

### Check a guard before building on it

When the code reading says a write has no guard, open the code and confirm
it before planning around it. Reading gets these wrong.

### Hypotheses

Each reads:

> If **\<fault\>** happens during **\<moment\>**, then after the system
> settles, **\<settled-state rule\>** still holds.

Rank them by the worst outcome for a real user. Write `charter.md` in the run
folder ([report-template.md](report-template.md) has its shape): the change
and its base, the stack, the hypotheses in order, the guarantees with their
reads (section 3), the attempts per attack, a time estimate, and every attack
you considered and skipped with a one-line reason ("no second actor writes
this"). A single-flow change gets two or three attacks; a change to sync, the
runner or automations gets the full list. Skip an attack the change's own
e2e test already ran, and name that test.

**Then stop.** Show the charter to the user with `mcp__run__ask_user`
(options: go, change it, stop) and wait. A run that may not ask the user (a
worker under another agent's brief) runs only the attacks its brief names and
lists the rest as not attempted.

### The attack list

1. **Poison item.** One input that always fails, however often it is retried
   (an automation that throws, a job whose setup fails). Count retries and
   runs, and check the work around it still finishes.
2. **Lose the reply after the write.** Let the write commit, then drop the
   reply (`lost-reply-proxy.mjs`). Retry as the real client would. Count
   results against the promise: exactly one note, or one per call.
3. **Real network faults, not clean errors.** `break-app.sh net offline` or
   `slow`, the backend stopped (refused), Postgres paused with
   `docker pause ng-local-pg` (hanging). A clean 500 is the easy case.
4. **Two at once.** Two tabs on one note, a double click, two tabs pressing
   the same button, an MCP write while the person types, two runner jobs.
5. **Restart mid-flight.** Stop and start the backend or the runner while
   work is in progress. The lease reaper and migrations run again.
6. **Change state between two steps.** Between the moments from section 1,
   let another actor act: the other tab deletes the note, an agent appends
   to it, the note is moved to trash.
7. **Crash at every commit point.** For each write in the changed flow, cut
   the process right after it (`break-app.sh tab crash`, killing the backend
   or the runner) and check the rules. One commit point per attempt.
8. **Prod parity.** Compare the env vars, flags and defaults the change needs
   with what prod's config provides (`packages/backend/server` config,
   `tools/agent-runner/Dockerfile`).

### Model and agent attacks

A model returns well-formed things the code around it can mishandle. Nothing
crashes, so the attacks above miss them. Use these when the change runs an
agent, or acts on what one returns. The stub goes under the agent runner
through its Headroom route ([attacks.md](attacks.md), "Agent runner").

1. **Every way a run can end.** Finished, hit a limit (turns, budget, time),
   cut off mid-answer, refused, empty, errored, hanging. Produce each with
   the stub's script. Only "finished" may become a result; the others must
   each land as a run status the person can tell apart. Streamed endings
   too: a stop reason repeated (`dup-stop`) or a stream cut short (`cut`).
2. **Checks on answers, both ways.** A wrong answer that passes the format
   check (claims a PR it didn't open, cites a note that doesn't exist), and a
   right answer the check rejects, built from real material (the exact text
   `wf done` prints, real note titles). Follow each rejected answer to where
   it ends up.
3. **Tool trouble.** An MCP tool errors, returns nothing, returns something
   huge, hangs, returns plausible but wrong data, or returns text holding
   instructions. The run should fail honestly, not reach a confident answer.
   The other way too: arguments empty, missing, extra, or naming a note that
   doesn't exist. The tool should refuse clearly, not fail the whole run.
4. **Loop control.** The agent repeats a tool call forever (`tool:<name>` as
   the stub's last step), stops early, or calls its final tool twice. Check
   the turn limit and `maxBudgetUsd` stop it before the next call, and what
   the wrap-up turns do.
5. **What the model is shown.** Complete: what it needs for the decision
   reaches the prompt at real sizes (a real journal, a long task note), not
   cut off. True: for each input shape from "Other producers", the prompt
   doesn't mislead. The stub's log holds each call's last user turn.
6. **Retries around a model.** Claude Code retries a 500 or 529 itself with
   backoff; the runner, the lease and an automation's `maxRetries` sit
   around it. Count stub calls per turn and runs per job: retries multiply.
7. **Same input, several runs.** Run one decision three times. Every
   guarantee must hold on every run.
8. **One bad answer, one bad item.** One malformed output fails its own job,
   never the runner's other jobs or the batch it came in.

### Widening a race window

Real races are narrow. Force the interleaving you wrote in section 1, as long
as production can reach it:

- Pause a container at the moment you care about (`docker pause ng-local-pg`
  or `ng-local-redis`), let the other actor run, then `docker unpause`.
- Hold one tab offline (`net offline` covers the whole browser; for one
  device of two, use a second Chrome profile) while the other writes.
- Move a lease or schedule into the past with SQL on the local Postgres
  (`docker exec ng-local-pg psql -U notesgraph`), so the reaper or cron acts
  now. Moving time is fair; writing a status the code never writes is not.
- Run two commands together with `&` and `wait`, and record the gap between
  them from the action log.

Check the first write landed before you release the competing actor. Record
in the finding how you widened the window and what makes the same
interleaving happen in production (a slow network, a laptop lid closed, a
runner killed by a deploy). A state production can't reach is not a finding.

### Optional: randomise the timing

Forcing the moment is the main tool. A random sweep (20 or more attempts,
each from the same starting state, the fault at a random time inside a named
window, a short timeline saved per attempt) finds moments you didn't think
of. Re-running at a failing attempt's time usually, not always, repeats it;
say so.

## 3. Guarantees

Name each guarantee (`no_lost_text`, `tabs_agree`, `one_journal_per_day`,
`one_note_per_write`, `run_ends_honestly`) and give it the read that checks
it: an `eval` in each tab, an MCP `read_document`, a SQL count. Write them
**before** attacking, in data terms, from the task and from common sense about
the product, never from what the code happens to do.

Check every guarantee on every attempt, not only the one the attack aims at,
and record each with:

```bash
scripts/break-app.sh check no_lost_text held 'tab 1 and tab 2 both list brk-…-1..6 in order'
scripts/break-app.sh check tabs_agree broke 'tab 2 lacks brk-…-4 after 10 s'
scripts/break-app.sh check one_note_per_write unexercised 'the backend was down, no write happened'
scripts/break-app.sh tally     # held N of M per guarantee and attack
```

Only `held` and `broke` count as attempts. `unexercised` and `could-not-run`
are listed apart, and a guarantee no attempt exercised says so. "Held on 6 of
6" is evidence; "held on 5 of 6" tells the reader how often a user hits it.

`all_consumers_agree` is always one of them when the change stores data
others read: both tabs, the sidebar, MCP `read_document` and the server's
copy agree on what the note holds.

Check two things: what each actor saw on the way (an error toast, a spinner,
a console error, a run status), and the state left after a stated recovery
deadline. A final note can look fine while the person saw "Sync failed".
Write each workflow's permitted end states first:

- Each item reaches a permitted end state, or is still active with a live
  owner and deadline (a running job with a fresh lease).
- For each side effect, what the product promises (at most once, at least
  once, exactly once) and what makes two of them "the same". Count against
  that promise; keep attempts, committed effects and model calls apart.
- Good data survives. A later failure never overwrites an earlier success.
- Only a finished run is a result. A run that stopped any other way writes
  none, and its status says how it ended.
- The person was told the truth: no error for a normal action, no success
  shown for a failure, no spinner that never ends.
- The views agree once sync has caught up: what each tab shows, what MCP
  returns and what the server holds. Capture anything wrong shown before then.

## 4. Attack

Go through the charter in order. For each hypothesis:

```bash
scripts/break-app.sh attack A1 'If <fault> happens during <moment>, then after the system settles, <rule> still holds'
```

1. Record the steady state (every guarantee's read) before touching anything.
2. Inject the fault at the moment named.
3. Remove it and wait for the system to settle, with a deadline: a polling
   `eval` loop, not one sleep. Give sync its retry time (the sync loop
   retries every 5 s, a reconnect after 3 s; `attacks.md` cites the lines).
   A missed deadline is inconclusive until you show recovery can't happen.
4. Run every guarantee's read again and record it with `check`.
5. `break-app.sh attack A1` again for the next attempt.

`break-app.sh` writes each command and what came back to
`attacks/<id>/log.txt` with times; reproductions come from that log. Add your
own steps with `break-app.sh log '<what you did>'`. Take a `tab shot` at each
step that shows a state, and read the PNG before you call it.

**Check the fault.** Before trusting a fault, prove it took: after
`net offline`, a `fetch('/info')` in each tab must fail and `net.jsonl` must
list every tab and worker; a target it couldn't reach is written there. If an
edit typed offline shows up on the server before you reconnect, the fault
didn't hold: fix the harness, don't record a verdict.

Don't tweak an attack until it breaks something. A hypothesis that holds,
holds; move on.

While a second tab is open, drive every tab through `break-app.sh tab`:
`verify-app.sh eval`, `type` and `shot` take whichever page on the port
Chrome lists first.

## 5. Confirm each finding

Before a break becomes a finding:

- **See it again** from a clean state (`break-app.sh reset`, a new note),
  with the same steps and the same forced interleaving, as a new attempt of
  the same attack. A failure seen on several random attempts counts, with
  their timelines.
- **Cut it down** to the fewest steps that still cause it.
- **Check it against base.** Run the same attack on the base commit: a
  worktree at the base (`git worktree add --detach <dir> <base>`), this
  branch's `scripts/break-app.sh`, `scripts/verify-app.sh` and `scripts/lib`
  copied in (they are tooling, not the app), `scripts/worktree-setup.sh`, then
  `launch` there on its own port. Label the finding `new` (the change brought
  it), `not fixed by the change` (the old behaviour survives where the task
  promised a fix), `pre-existing` (it shows on base too), or `base not
  checked` with the reason.
- **Name who gets hurt and how.** Severity comes from that: lost or wrong
  note text and model-call loops are high; a confusing message with a
  working retry is low.

## 6. Report

Fill in `report.md` in the run folder from [report-template.md](report-template.md),
in plain language:

- **Findings**, worst first: a one-line headline, who gets hurt, a runnable
  reproduction under `repro/` (the `break-app.sh` commands from the log), the
  steps in words, how any window was widened and why production reaches it,
  the rule it broke with the read before and after, `new` or `pre-existing`,
  severity.
- **Suspicions**: what you believe from the code but couldn't make happen,
  with what it would take.
- **Guarantees**: `break-app.sh tally`, pasted.
- **Held**: every attack that broke nothing, one line each. This is what makes
  an empty findings list believable.
- **Not attempted**: each skipped hypothesis and why.
- **Spend**: model calls made (the stub's log count) and paid calls (none
  without a yes).
- **Setup gaps** and **Harness findings**: what the stack or these scripts
  lacked, and what you fixed in the scripts.
- **Data coverage**: the producers and shapes you produced, the consumers you
  read, and the ones you couldn't.

## 7. File confirmed findings

For each finding seen twice, unless the user asked for a report only:

1. Check it isn't filed: `rg -il '<two words from the title>' ~/.wf/tasks`
   (every project: personal on a laptop, cloud on the runner), the open PRs
   (`gh pr list --search '<words>'`) and NotesGraph (`keyword_search`). If it
   is, add your reproduction to that task instead.
2. Upload the shots with `mcp__run__upload_artifact` when that tool is
   loaded.
3. Write the description to `bug-<n>.md` in the run folder (the wrong state
   and the right one in UI terms, severity, the reproduction, the label, the
   commit), then
   `wf task create --type Bug --repo notes-graph --description "$(cat <run>/bug-<n>.md)" '<title>'`.
4. Put the task key next to the finding in the report.

Suspicions and findings seen once go in the report only. A worker run whose
brief leaves filing to the agent that started it returns the drafts instead.

## 8. Cleanup

```bash
scripts/break-app.sh stop             # network back, extra tabs closed
scripts/verify-app.sh cleanup
scripts/debug-local-server.sh stop    # if you started it; the data stays
```

`.verify/` goes away with the worktree: upload the shots, and put the report
in the PR or the task note that asked for the run.

## Changing this skill

After changing this file, `attacks.md`, `scripts/break-app.sh` or the helpers
in `scripts/lib`, run their tests (`node --test scripts/lib/break-*.test.mjs
scripts/lib/lost-reply-proxy.test.mjs scripts/lib/model-stub.test.mjs`) and
one attack end to end, and keep its report. The first charter and run are in
[example-run/](example-run/).

## Credit

Adapted from the `/break` skill in Opslane Verify,
https://github.com/opslane/verify/blob/main/skills/break/SKILL.md (upstream
commit 5f813b4), under the MIT License:

> Copyright (c) 2026 Opslane
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to
> deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
> sell copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in
> all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
> FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
> IN THE SOFTWARE.
