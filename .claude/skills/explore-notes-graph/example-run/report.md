# Explore report: two quick runs, 2026-12-15

The first runs of this skill, kept as an example. Web app from this checkout
(:8091), signed out, local workspace, API app.notesgraph.com without cookies.

- Run 1 `explore-20261215-191701`, commit 87b8b631: 9 probes and a replay of
  2, 19:17:01 to 19:18:53 (under the 3 min box).
- Run 2 `explore-20261215-192029`, commit 304c0911 (after the script fixes
  run 1 led to): 5 probes, about 60 s, stopped when its charter was met.

## Charters

| #          | Contract                                                                                                                     | Risk                              | Entrypoint                                 | Isolation                                       | Exit condition                                      | Outcome  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------ | ----------------------------------------------- | --------------------------------------------------- | -------- |
| C1 (run 1) | A note with a hard title (long German compound, accents) and a CJK + RTL body keeps its text, and All docs lists it readably | medium: unreadable or lost titles | sidebar New note, then `@/all`             | new notes in the local workspace; replay resets | normal path seen, 2+ hard-data probes, or the clock | fail: F1 |
| C2 (run 1) | Trash with nothing deleted shows an empty state                                                                              | low: a blank page                 | `@/trash`                                  | none                                            | one look                                            | pass     |
| C3 (run 2) | A note with 500 blocks pastes, survives a reload, keeps all 500                                                              | critical if blocks are lost       | `explore-app.sh lines 500` in an open note | adds 500 blocks to the open note                | count after reload                                  | pass     |

## Findings

### F1: "Create new parent" offers "Bersicht", a piece of the word "übersicht"

- Severity / category: low / content
- Right state: whole words, or nothing for a one-word title
- Steps from a new workspace: P01 to P02 of run 1
- Evidence: before-1 [run1-p02-before-1.jpg](run1-p02-before-1.jpg),
  before-2 [run1-r02-before-2.jpg](run1-r02-before-2.jpg) (the replay after a
  browser reset); no console errors
- Confirmed by replay: yes
- Cause (code read, not tested): ASCII-only word patterns in
  `use-suggest-parent.ts` lines 241, 291, 293
- Task: PERSONAL-519

### Unconfirmed: first letter of a new note's title lost

Run 1 P02 typed `Benachrichtigungs…` 1.5 s after New note and the title came
out `enachrichtigungs…`. The replay R02 kept the B. Likely the title takes
focus after the first key arrives. Not filed: it did not replay.

## Harness findings (fixed in this PR, or noted)

- P04's shot was a blank page taken mid-reload
  ([run1-p04-blank-mid-reload.jpg](run1-p04-blank-mid-reload.jpg)). `probe`
  now waits for the page before its shot; run 2 P03 shows the loaded note
  ([run2-p03-after-reload.jpg](run2-p03-after-reload.jpg)).
- P04's observation was written after P05 ran, so it sits under P05 in the
  log. `probe` now refuses until the last probe has an observation (run 2:
  refused with "observe the last probe first").
- The log showed non-ASCII commands as escaped bytes (`printf %q`). It now
  shows them as typed.
- `type` sends one UTF-16 unit per key: 👩‍👩‍👧‍👦 arrived as U+FFFD marks.
  That's `scripts/lib/cdp-type.mjs`, not the app; hard-data.md says to paste
  emoji. Not changed here.
- Two of my eval selectors matched nothing (`page-list-item`, the All docs row
  click); the shots carried those probes. all-docs.md now says rows have no
  such testid.
- Run 2 P01's observation was written before its shot was read; it says the
  text went on its own line, but P03 shows it joined the line the caret was
  on ("Notizen für Zoë500 blocks"). The log is left as written.

## Not checked

- Emoji in titles (the tool limit above).
- RTL text in a title, CJK titles in parent suggestions (P08/P09: the chips
  were below the panel's fold).
- An empty workspace's All docs (Getting Started was not deleted).
- Console errors during page loads and in workers (the hook is a page hook).

## Feature files

Written: `verify-notes-graph/features/all-docs.md`, `trash.md`, with their
rows in `features/README.md`.

## Shots

| Shot                                                           | Shows                                              |
| -------------------------------------------------------------- | -------------------------------------------------- |
| [run1-p02-before-1.jpg](run1-p02-before-1.jpg)                 | the "Bersicht" chip; title missing its B           |
| [run1-r02-before-2.jpg](run1-r02-before-2.jpg)                 | the replay: "Bersicht" again; the B is there       |
| [run1-p04-blank-mid-reload.jpg](run1-p04-blank-mid-reload.jpg) | the blank shot that led to the reload wait         |
| [run2-p02-500-lines.jpg](run2-p02-500-lines.jpg)               | Line 480 to Line 500 as paragraphs after the paste |
| [run2-p03-after-reload.jpg](run2-p03-after-reload.jpg)         | the note after a reload, Line 1 onward             |
