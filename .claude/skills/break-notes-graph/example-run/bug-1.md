Two tabs that press "Create Daily Journal" for the same day at the same moment make two journals for that day.

**Wrong:** the sidebar and All docs list "Jan 15, 2027" twice, and each tab stays on its own copy. Opening the day again shows one of them in both tabs; the other can only be reached from the lists, so anything typed there seems to be missing from the day.
**Right:** one journal for the day, shown in both tabs.

**Severity:** low as shown (one person has to press in both tabs within about a tenth of a second). It would be medium if two devices can do it while one is offline, which was not tried.

**Steps** (signed-out local workspace, `scripts/verify-app.sh launch`):

1. Open `/journals?date=2027-01-15` in two tabs. Both say "No Journal".
2. Press Create Daily Journal in both at the same moment (0 to 2 ms apart in these runs).
3. Wait 10 s, then look at the sidebar and All docs in either tab.

Seen on 2 of 2 attempts from fresh browser data, and once more with the script. Pressed 128 ms apart, tab 2 had already opened the new journal and there was one.

**Cause, from the code:** `JournalService.ensureJournalByDate` (`packages/frontend/core/src/modules/journal/services/journal.ts`) reads the day's journals, then creates one if there are none, with no lock across tabs.

**Label:** pre-existing. Same result on 443ec954, the commit before PR #578 (1 of 1). Seen at 00401162 (main 2d6d245e plus the break-notes-graph skill; no app code differs).

**Related:** PERSONAL-530 (Done) suspected a second journal from filing before the journal list loads after a reload. Different trigger, same function.
