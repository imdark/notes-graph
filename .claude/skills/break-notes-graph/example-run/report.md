# First run of charter.md (agent run 32031c13, laptop, 2026-12-21 19:38 to 20:04 PST)

All four attacks from the charter ran, A1 to A4, in about 30 minutes. One finding, seen twice and pre-existing: two tabs that press Create for the same day at the same moment make two journals. #578's own change held. I pushed three harness fixes to the CLOUD-161 branch and changed no app code.

---

# Report: #578, journals page opens the day's journal once it loads (2026-12-21)

- **Commit:** `00401162` on `:8090`. The three harness commits up to `178964b6` came during the run.
- **Base:** `443ec954` on `:8091`.
- **Marker:** `brk-20261221-193805`.
- **Time:** ran 19:38 to 20:04.

## Findings

### F1: Two tabs pressing Create for the same day together make two journals

- **Who gets hurt:** someone creating a day's journal in two tabs at once. The day is listed twice and each tab stays on its own copy. Opening the day again shows the same one in both tabs, so text in the other looks missing.
- **Label:** pre-existing. Base did the same on 1 of 1.
- **Severity:** low as shown.
- **Seen on:** A2 attempts 1 and 2, each from fresh browser data, and once more with `repro/f1.sh`.
- **Steps:** open `/journals?date=2027-01-15` in two tabs, press Create Daily Journal in both together, wait 10 s, then look at All docs.
- **Window:** forced by running the two presses in parallel, 0 to 2 ms apart. In turn, 128 ms apart, tab 2 had already opened the new journal and there was only one. One person is unlikely to hit this by hand.
- **Rule broken:** `one_journal_per_day`. Before: no journal for the day. After: two (`dejAI7fRzBAhFoEwK5tHs` and `urfIUQaVwpTxQVErKiTOg` on attempt 2).
- **Shots:** [`A2-a1-after-tab1`](A2-a1-after-tab1.jpg), [`A2-a1-after-tab2`](A2-a1-after-tab2.jpg), [`A2-a2-all-docs-tab1`](A2-a2-all-docs-tab1.jpg), [`base-A2-a1-all-docs-tab1`](base-A2-a1-all-docs-tab1.jpg).
- **Task:** CLOUD-162, filed from `bug-1.md` by the CLOUD-161 run after its own duplicate check (`~/.wf/tasks`, open PRs, NotesGraph).

**Duplicate check**

- `rg -il` in `~/.wf/tasks/personal` for "two journals", "second journal", "journal…twice", "duplicate journal", `ensureJournalByDate`, and journal with race / two tabs / two devices.
- `gh pr list --search` for "journal twice OR duplicate journal" and "journal race", plus the open PR list.
- Nearest match is PERSONAL-530 and its run PERSONAL-532, both Done: a second journal from filing before the list loads after a reload. It is the same function with a different trigger.

## Suspicions

- **Two devices, one offline, both creating today's journal.** `ensureJournalByDate` (`journal.ts`) checks and then creates with no lock, so the window could be as long as the time offline. Showing it takes two Chrome profiles on one cloud workspace. If it happens, F1 is medium.

## Guarantees

"Not run" in this table also counts attempts where the guarantee didn't apply.

| guarantee           | A1                         | A2                         | A2b                        | A3                         | A4                         | all                       |
| ------------------- | -------------------------- | -------------------------- | -------------------------- | -------------------------- | -------------------------- | ------------------------- |
| no_lost_text        | held 3 of 3                | not exercised (+3 not run) | not exercised (+2 not run) | held 3 of 3                | held 2 of 2 (+2 not run)   | held 8 of 8 (+7 not run)  |
| tabs_agree          | held 3 of 3                | held 1 of 3                | held 2 of 2                | not exercised (+3 not run) | not exercised (+4 not run) | held 6 of 8 (+7 not run)  |
| survives_reload     | held 3 of 3                | not exercised (+3 not run) | not exercised (+2 not run) | held 3 of 3                | held 2 of 2 (+2 not run)   | held 8 of 8 (+7 not run)  |
| one_journal_per_day | not exercised (+3 not run) | held 0 of 2 (+1 not run)   | held 2 of 2                | not exercised (+3 not run) | not exercised (+4 not run) | held 2 of 4 (+11 not run) |
| opens_new_journal   | not exercised (+3 not run) | not exercised (+3 not run) | held 2 of 2                | not exercised (+3 not run) | not exercised (+4 not run) | held 2 of 2 (+13 not run) |
| told_offline        | not exercised (+3 not run) | not exercised (+3 not run) | not exercised (+2 not run) | held 2 of 2 (+1 not run)   | held 2 of 2 (+2 not run)   | held 4 of 4 (+11 not run) |
| no_stuck_spinner    | not exercised (+3 not run) | not exercised (+3 not run) | not exercised (+2 not run) | held 3 of 3                | not exercised (+4 not run) | held 3 of 3 (+12 not run) |
| all_consumers_agree | not exercised (+3 not run) | not exercised (+3 not run) | not exercised (+2 not run) | not exercised (+3 not run) | held 2 of 2 (+2 not run)   | held 2 of 2 (+13 not run) |

Broke, from the same tally:

- `tabs_agree`, A2 attempt 1: 10 s after the presses each tab still shows a different one of the two journals (sidebar highlight differs, [a1-after-tab1](A2-a1-after-tab1.jpg)/[2](A2-a1-after-tab2.jpg).png)
- `one_journal_per_day`, A2 attempt 1: two journals for 2027-01-15 in All docs of both tabs: KDjyYl3O4HQ542mRkQi7S and THr1WMzs-4yoOtXyCSZml (pressed in the same ms)
- `tabs_agree`, A2 attempt 2: 10 s after the presses each tab still shows its own journal; opening the day again shows urfI in both, dejA only from the lists
- `one_journal_per_day`, A2 attempt 2: two journals: tab 1 created dejAI7fRzBAhFoEwK5tHs, tab 2 urfIUQaVwpTxQVErKiTOg, pressed 2 ms apart; two rows for Jan 15, 2027 in All docs of both tabs ([a2-all-docs-tab1](A2-a2-all-docs-tab1.jpg)/2.png)

## Held

- **A1, two tabs typing in turn:** all 7 lines in the same order in both tabs, before and after reloading both, on 3 attempts. Attempt 3 had `disableSharedWorker` set, and Chrome listed no shared worker.
- **A2b, tab 2 creates the day while tab 1 says "No Journal":** tab 1 opened it within about 1 s, on 2 attempts. On base, tab 1 kept a live Create button for over 11 s, on 2 of 2. This is #578's fix working.
- **A3, 30 s offline on a local workspace:** every line kept, and the weather band showed after reconnecting and after the reload, on 3 attempts. The sidebar said Offline, then Online, on the 2 attempts where that read was valid.
- **A4, 30 s offline in a cloud journal with an MCP append meanwhile:** while cut off, the server had only `on-0` and `mcp-1`. After reconnecting, the tab and `read_document` both held `on-0, off-1, off-2, off-3, mcp-1`, on 2 valid attempts (3 and 4).

## Not attempted

- Closing a tab mid-typing, double actions, backend restart, lost MCP reply, agent runner and automations: not named in the brief.
- Two devices offline, and the mobile journals page: skipped in the charter.

## Spend

I made no model calls and started no stub. The weather band fetched from Open-Meteo.

## Setup gaps

- None blocked the charter. Docker was available, so A4 ran.
- `verify-app.sh launch` ended with `FAIL: the debug Chrome shows about:blank`, because its doctor check ran before the page loaded. Running `doctor` again passed. I left it unfixed, as it is outside the files the brief named.
- **The debug Chrome takes keyboard focus.** Someone was using the laptop, and "it" landed in a test note before my script typed (A4 attempt 1, void). I ran the rest headless through a small `CHROME=` wrapper. A headless option in `debug-local-web-dev.sh` would settle it.

## Harness findings

All 17 break tests pass.

**`9279d6ea`**

- The caret read in `attacks.md` put its range outside the text node, so typed keys went nowhere. "Last paragraph" also matched the Inbox to-do. The `notesgraph-paragraph [contenteditable=true]` read itself is confirmed.
- `tab type` and `tab shot` now bring their tab to the front, and there is a new `tab front`.
- After `verify-app.sh reset`, the new page becomes tab 1.

**`4f6a7839`**

- Chrome reset `navigator.onLine` after every command, so the app read online while cut off. It is now held false. This voided the status read on A3 attempt 1.
- `ready` was written before the targets were cut off.
- Dedicated workers are now noted as `inherited`, not `failed`.
- `attacks.md` now says All docs draws its rows only in the front tab.

**`178964b6`**

- `net offline` left the open sync WebSocket running, so offline lines reached the server (A4 attempt 2, void). It now closes those sockets and lists them in `net.jsonl`.
- `front` leaves a tab that is already showing alone.

**Still not covered:** a link that dies without closing, where the client keeps sending until its ping times out.

## Data coverage

- **Producers:** typing in one and two tabs, the Create button, MCP `append_to_section`.
- **Consumers read:** both tabs, the sidebar, All docs, MCP `read_document`.
- **Not reached:** mobile, search, `ensure_journal`, journals left by older versions.

---

## Shots

I read each of these. `.png` was refused with HTTP 400, so they are uploaded without the extension. URLs are `/api/workspaces/36ad70b7-1cfa-4b3b-ab55-4bd70b61282c/blobs/<key>`.

| key                                                                                  | shows                                                                           |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| [`agent-32031c13-5052da97e5-A2-a1-after-tab1`](A2-a1-after-tab1.jpg)                 | F1: tab 1 on the first of two Jan 15 journals                                   |
| [`agent-32031c13-073ec2bcac-A2-a1-after-tab2`](A2-a1-after-tab2.jpg)                 | F1: tab 2 on the other one                                                      |
| [`agent-32031c13-507f34e922-A2-a2-all-docs-tab1`](A2-a2-all-docs-tab1.jpg)           | F1, attempt 2: two Jan 15 rows in All docs                                      |
| [`agent-32031c13-ab29951e78-base-A2-a1-all-docs-tab1`](base-A2-a1-all-docs-tab1.jpg) | the same two rows on base                                                       |
| [`agent-32031c13-870b9a93ed-A2b-a1-after-tab1`](A2b-a1-after-tab1.jpg)               | tab 1 opened the journal tab 2 made                                             |
| `agent-32031c13-f6eb7f95ed-base-A2b-a1-after-tab1`                                   | base: tab 1 still on "No Journal" with Create                                   |
| [`agent-32031c13-81cc423ea3-A1-a1-settled-tab1`](A1-a1-settled-tab1.jpg)             | all 7 lines in order                                                            |
| `agent-32031c13-a77960ad8d-A1-a3-reloaded-tab2`                                      | the same without a shared worker, after a reload                                |
| [`agent-32031c13-46b4947df6-A3-a2-offline-30s-tab1`](A3-a2-offline-30s-tab1.jpg)     | red Offline, with the offline lines there                                       |
| `agent-32031c13-0650e886e2-A3-a3-reloaded-tab1`                                      | lines and weather after the reload                                              |
| `agent-32031c13-460dde86d4-A4-a3-offline-typed-tab1`                                 | cloud note offline, no MCP line yet                                             |
| [`agent-32031c13-cab7d7bbfa-A4-a3-settled-tab1`](A4-a3-settled-tab1.jpg)             | after reconnecting: offline lines plus the MCP to-do ("Syncing…" still showing) |
| `agent-32031c13-87384e3aa9-A4-a4-reloaded-tab1`                                      | the same five lines after a reload                                              |

## bug-1.md

> Two tabs that press "Create Daily Journal" for the same day at the same moment make two journals for that day.
>
> **Wrong:** the sidebar and All docs list "Jan 15, 2027" twice, and each tab stays on its own copy. Opening the day again shows one of them in both tabs; the other can only be reached from the lists, so anything typed there seems to be missing from the day.
> **Right:** one journal for the day, shown in both tabs.
>
> **Severity:** low as shown (one person has to press in both tabs within about a tenth of a second). It would be medium if two devices can do it while one is offline, which was not tried.
>
> **Steps** (signed-out local workspace, `scripts/verify-app.sh launch`):
>
> 1. Open `/journals?date=2027-01-15` in two tabs. Both say "No Journal".
> 2. Press Create Daily Journal in both at the same moment (0 to 2 ms apart in these runs).
> 3. Wait 10 s, then look at the sidebar and All docs in either tab.
>
> Seen on 2 of 2 attempts from fresh browser data, and once more with the script. Pressed 128 ms apart, tab 2 had already opened the new journal and there was one.
>
> **Cause, from the code:** `JournalService.ensureJournalByDate` (`packages/frontend/core/src/modules/journal/services/journal.ts`) reads the day's journals, then creates one if there are none, with no lock across tabs.
>
> **Label:** pre-existing. Same result on 443ec954, the commit before PR #578 (1 of 1). Seen at 00401162 (main 2d6d245e plus the break-notes-graph skill; no app code differs).
>
> **Related:** PERSONAL-530 (Done) suspected a second journal from filing before the journal list loads after a reload. Different trigger, same function.

## Cleanup

- Both apps, the backend and its containers are stopped. The local database keeps the test workspaces.
- I left two worktrees in place: `~/code/notes-graph-cloud-161` (clean and pushed; logs, shots, `bug-1.md` and `repro/f1.sh` are in `.verify/breaks/20261221-193805-charter-578/`) and `~/code/notes-graph-cloud-161-base`.
- This report exists only in this answer, not as a `report.md` file.
- I filed no tasks and didn't touch any notes or the PR. None of the saved lessons (failed runs, refiling, merging) applied to this run.
