# Charter: #578, journals page opens the day's journal once it loads (2026-12-22)

The first charter for this skill (CLOUD-161). Written on the cloud runner,
which may not start a dev server; the run happens on a laptop.

- **Change:** PR #578 (PERSONAL-526 / PERSONAL-522), merge `ed9322ea`.
  `/journals` now subscribes to the day's journals (`useOpenDayJournal`)
  instead of reading them once, and opens the day's journal whenever it shows
  up. **Base:** `443ec954`, the merge before it.
- **Why this change:** its new path is about another actor. The CLOUD-154
  drive asked "the page now jumps into a day's journal that arrives later
  (sync, another tab): should it?", and saw "No Journal" with a live Create
  button 3 s after a reload while the journal existed, which risks a second
  journal for the day.
- **Stack:** this branch (main `2d6d245e` plus the skill) through
  `verify-app.sh launch`, signed-out local workspace. A4 needs the local
  backend (`debug-local-server.sh up`, Docker) with the dev user signed in and
  the Demo Workspace moved to the cloud; without Docker, A4 is not attempted
  and goes under Setup gaps. No model calls.
- **Approval:** the brief for CLOUD-161 names the two-tabs and offline
  attacks, so A1 to A4 run; everything else below is not attempted.
- **Time estimate:** 45 minutes for A1 to A4, plus about 20 per finding for
  the base check.

## Seams

- **Actors:** tab 1 and tab 2 (each a page with its own `useOpenDayJournal`
  subscription), the SharedWorker holding the doc store, the BroadcastChannel
  per IndexedDB database, `ensureJournalByDate` behind the Create button,
  the weather band (fetches Open-Meteo from the page), and on a cloud
  workspace the sync gateway and an MCP writer.
- **State:** the day's journal doc and its meta (title `YYYY-MM-DD`, journal
  date), the doc list `journalsByDate$` reads, the note's paragraphs.
- **Moments:**
  1. Tab 1 runs `ensureJournalByDate` (`journal.ts:159-165`): it reads
     `journalsByDate$(title).value`, finds none, creates. Tab 2 does the same
     before tab 1's doc reaches its list. Expected: one journal. Forced by
     pressing Create in both tabs back to back.
  2. Tab 2 creates the day's journal while tab 1 shows "No Journal". Expected
     since #578: tab 1 opens it within a few seconds and its Create button is
     gone. On base: tab 1 keeps "No Journal" and a live Create.
  3. Edits typed in two tabs on one journal, each pushed through the worker
     to the other. Expected: both tabs end with every line, same order.
  4. Edits typed while the browser is offline: local workspaces don't sync
     over the network, so nothing should change except the weather band and
     the network status; on a cloud workspace they wait in IndexedDB and are
     pushed when the sync loop (retry every 5 s, `peer.ts:608-653`) gets
     through.

## Hypotheses, worst first

| id  | If (fault)                                                                  | During (moment)                                         | Then after settling (rule)                                                                                   | Starting states                                                         | Attempts |
| --- | --------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | -------- |
| A1  | two tabs type into today's journal in turn (3 rounds, a line each)          | each line pushed through the worker to the other tab    | both tabs list all 7 marker lines in the same order within 10 s, and after reloading both                    | 1, 2: shared worker (default); 3: `disableSharedWorker` in both tabs    | 3        |
| A2  | two tabs press Create Daily Journal for 2027-01-15 back to back             | moment 1, between the check and the create              | exactly one journal titled 2027-01-15, and both tabs show it                                                 | fresh workspace, no journal that day                                    | 2        |
| A2b | tab 2 creates the 2027-01-15 journal                                        | moment 2, tab 1 on "No Journal" for that day             | within 10 s tab 1 shows that journal, no Create button; still one journal                                    | fresh workspace                                                         | 2        |
| A3  | the network drops for 30 s while typing in today's journal (weather on)    | moment 4, lines typed while cut off                      | every line is there, after a reload too; status said offline then online; weather ends shown, not spinning   | local workspace, weather band on (journal.md recipe)                     | 2        |
| A4  | the network drops for 30 s while typing, and MCP appends to the same note  | moment 4 on a cloud workspace                            | the tab and MCP `read_document` both hold the offline lines and the appended line, in the same order          | cloud workspace on the local backend                                    | 2        |

## Guarantees

| name                  | rule                                                                                               | read                                                                                       |
| --------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `no_lost_text`        | every marker line read back as typed is in the note after settling                                 | attacks.md "Reads": marker lines, waiting for N                                            |
| `tabs_agree`          | both tabs list the same marker lines in the same order after settling                              | the same read in tab 1 and tab 2                                                           |
| `survives_reload`     | after reloading, the read returns the same list                                                    | `tab eval <n> 'location.reload(); 1'`, then the read                                       |
| `one_journal_per_day` | one doc titled 2027-01-15 after 10 s                                                               | All docs (`@/all`) rows whose title is `2027-01-15`, in each tab                           |
| `opens_new_journal`   | (A2b) tab 1 leaves "No Journal" for the new journal within 10 s                                    | tab 1 path and whether `confirm-create-journal-button` is present, polled for 10 s         |
| `told_offline`        | the sidebar's network status reads `false` while cut off and `true` within 20 s of reconnecting   | `[data-testid=network-status]` `data-online`                                               |
| `no_stuck_spinner`    | 20 s after reconnecting, the weather band shows the sky or an error, not loading                   | `journal-weather` present, shot read                                                       |
| `all_consumers_agree` | (A4) the tab's marker lines equal those in MCP `read_document` on :3010                           | the read in the tab; `read_document` through curl with the dev user's token                |

Every guarantee is checked on every attempt it applies to, with
`break-app.sh check`; the rest are recorded `unexercised`.

## Considered and skipped

- Close the tab mid-typing, double actions, backend restarted mid-save, lost
  reply on MCP writes, agent runner, automations: not named in this run's
  brief. Recipes are in attacks.md for the next run.
- Two devices offline both creating today's journal (the widest version of
  moment 1): needs two Chrome profiles on a cloud workspace; next run.
- Two browser contexts syncing collections and SVG: covered by
  `tests/notesgraph-cloud/e2e/collaboration.spec.ts`.
- Mobile journals page (#578 changed it the same way): the run drives the
  desktop web app only.
