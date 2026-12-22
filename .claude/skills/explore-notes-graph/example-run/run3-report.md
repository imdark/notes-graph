# Explore report: explore-20261222-073247 (quick)

2026-12-22, commit d4b587eb, web app from this checkout (:8090), signed out,
local workspace, API app.notesgraph.com without cookies. 7 probes and a
replay of 3 ([run3-probes.md](run3-probes.md)), 07:32:47 to 07:35:04: 137 s
of 180, stopped when the charter was met.

## Charters

| #   | Contract                                                                     | Risk                                               | Entrypoint                          | Isolation                                                        | Exit condition                                                                    | Outcome                                                                      |
| --- | ---------------------------------------------------------------------------- | -------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| C1  | Share opens a menu; its Copy Link shows the "Copied link to clipboard" toast | medium: no way to tell whether the link was copied | the Share button on Getting Started | overwrites the system clipboard; writes nothing to the workspace | Copy Link and one control that shows nothing, each as a plain probe and as a pair | pass, once clicked with a real mouse event; PC1 on what the link is good for |

## Findings

No app bug. The one failure, P03, came from the harness (below).

### The selected Share tab stays as it is (P05, P06): expected

- P05, a plain probe ([run3-p05.jpg](run3-p05.jpg)): `observe pass` with
  "did nothing" was noted unclear, with the hint to rerun as a pair.
- P06, the pair: before [run3-p06-before.jpg](run3-p06-before.jpg), the menu
  on its Share tab; after [run3-p06.jpg](run3-p06.jpg), the same. The two
  PNGs are byte-identical.
- The press does reach the tabs: P07 sent the same event to Export, and the
  tab switched ([run3-p07-before.jpg](run3-p07-before.jpg),
  [run3-p07.jpg](run3-p07.jpg)).

## Harness findings (fixed on this branch, or noted)

### An eval's click made Copy Link look broken

- P02, a plain probe ([run3-p02.jpg](run3-p02.jpg)): no toast in the shot.
  The "did nothing" claim was noted unclear.
- P03, the pair: before [run3-p03-before.jpg](run3-p03-before.jpg) and after
  [run3-p03.jpg](run3-p03.jpg) both show the menu and no toast appeared. The
  replay gave the same ([run3-r03-before.jpg](run3-r03-before.jpg),
  [run3-r03.jpg](run3-r03.jpg)).
- Cause: the console had `NotAllowedError: Failed to execute 'writeText' on
'Clipboard': Document is not focused`. P04 showed the page had no focus and
  no user gesture. `use-share-url.ts:159-163` shows the toast only when the
  write succeeds.
- With a real mouse click the toast shows: before
  [run3-fix-p02-before.jpg](run3-fix-p02-before.jpg), after
  [run3-fix-p02.jpg](run3-fix-p02.jpg) (new workspace, commit dcc3f97f).
- Fixed: `explore-app.sh click`, and the skill's Copy Link example uses it.
- Not explained: P02 and R02, the first eval click in each workspace, logged
  no error either.

So a confirmed pair and a replay prove what the screen showed, not whose
fault it was.

### The report check flagged a product call's own options

`check` failed on PC1's "Leave it" option, worded as in the skill's own
sample. Fixed: numbered options under Product calls are proposals and
are skipped; the section's other lines are still checked.

### Noted, not changed

- `verify-app.sh reset` failed once: Chrome's log held non-text bytes, so the
  `grep` in `debug-local-web-dev.sh:161` (`capture_ws`) printed "Binary file
  ... matches" and that was saved as the WebSocket address. Every later
  command then failed with "Invalid URL". A second reset worked. `grep -a`
  would fix it.

## Product calls

### PC1: Copy Link on a local workspace reports success for a link that opens for nobody else

The person copies a link to send and sees "Copied link to clipboard". The
link is the page's own address, with the id of a workspace that exists only
in this browser. Checked after the time box: the copied link, opened in a new
browser profile, shows "Sorry, you do not have access or this content does
not exist".

- Code: `share-page.tsx:53` puts Copy Link in the local Share page, under the
  line "Sharing doc requires NotesGraph Cloud."
- Evidence: the toast [run3-fix-p02.jpg](run3-fix-p02.jpg), the link
  elsewhere [run3-pc1-link-elsewhere.jpg](run3-pc1-link-elsewhere.jpg). Seen
  once, on the dev server; not replayed.
- To ask (recommended first): what should a person see?
  1. The toast says the link opens only in this browser (Recommended): the
     smallest change, and the link stays useful to its owner.
  2. No Copy Link until Cloud is on: nobody sends a dead link, and the owner
     loses a quick way to copy the address.
  3. Copy Link offers to turn on Cloud first: leads to a link that works, and
     adds a step for someone who only wanted the address.
  4. Leave it: no change, and people keep sending links that don't open.
- Answer: not asked: worker run
- Task or feature file: none

## Calibration of the 2 s (after the run, in its own run)

A timer on the page, started by the probe's own click and read in the after
shot. The target range was 1.5 to 3 s, so `PAIR_AFTER_MS` and `PAIR_LATE_MS`
stay as they are.

| Shot                             | Click to capture | Pair line in probes.md                                            |
| -------------------------------- | ---------------- | ----------------------------------------------------------------- |
| [run3-cal-1.jpg](run3-cal-1.jpg) | 2104 ms          | The command took 0.2 s; the after shot began 2.0 s after it began |
| [run3-cal-2.jpg](run3-cal-2.jpg) | 2099 ms          | the same                                                          |
| [run3-cal-3.jpg](run3-cal-3.jpg) | 2136 ms          | the same                                                          |

## Not checked

- Enable NotesGraph Cloud, the Copy Link arrow menu (page, edgeless, block)
  and the exports.
- What the clipboard held after the toast: it is the system clipboard, so it
  was not read. PC1's link was caught in the page instead.
- P02 and P05 ended unclear, and their pairs P03 and P06 answered them.

## Feature files

None written: the Share menu is part of the note page, not a route.
