# duplicate-notes: sources

## Code

- `packages/frontend/core/src/desktop/pages/workspace/duplicates/index.tsx`: the Duplicates page: group cards with checkboxes, "Combine", "Merge all", their confirm dialogs and notices.
- `packages/frontend/core/src/desktop/pages/workspace/duplicates/use-duplicate-groups.ts`: `useDuplicateGroups`: title normalising, ignored titles, the record notes left out, ordering, the 300 ms debounce.
- `packages/frontend/core/src/desktop/pages/workspace/duplicates/content-duplicates.tsx`: `ContentDuplicates`: the "Similar by content" section, the scan (0.82, 20 pairs) and combining a pair.
- `packages/frontend/core/src/desktop/pages/workspace/duplicates/duplicates.css.ts`: styles.
- `packages/frontend/core/src/desktop/workbench-router.ts`: the `/duplicates` route.
- `packages/frontend/core/src/components/root-app-sidebar/index.tsx`: `DuplicatesButton`: the sidebar entry and its count badge.
- `packages/frontend/core/src/modules/doc/services/docs.ts`: `mergeDocInto`: append the note blocks, join the tags, trash the source.
- `packages/frontend/core/src/modules/doc/utils/merge-content.ts`: `blocksAlreadyIn`: which blocks a merge leaves out, the 10% share (`COPY_NEW_SHARE`), the block kinds that are compared.
- `packages/frontend/core/src/modules/special-tags/services/special-tags.ts`: `recordDocIds$` and `enabled$`: the notes that carry a record tag, and the flag.
- `packages/frontend/core/src/modules/special-tags/constants.ts`: which special tags are records (`isRecord`).
- `packages/frontend/core/src/components/notesgraph/suggest-parent/use-suggest-parent.ts`: `useDuplicateCandidates` and `useCombineWithDuplicate`: near-duplicate titles for the open note and the combine.
- `packages/frontend/core/src/components/notesgraph/suggest-parent/title-words.ts`: `normalizeTitle`, `titleTokens`, `titlesAreNearDuplicate`: the word and typo rules.
- `packages/frontend/core/src/components/notesgraph/suggest-parent/suggested-parent-banner.tsx`: the banner's "Duplicate node? Combine with:" row, its confirm dialog and the dismiss.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/detail-page.tsx`: where the desktop note page shows the banner.
- `packages/frontend/core/src/mobile/pages/workspace/detail/mobile-detail-page.tsx`: where the mobile note page shows the banner.
- `packages/frontend/core/src/modules/ai-local/services/local-embedding.ts`: the model states (`idle`, `loading`, `ready`, `error`) the "Similar by content" section reads.
- `packages/frontend/core/src/modules/ai-local/services/doc-embedder.ts`: `findMergeablePairs`: the content scan the page calls.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flags `enable_special_tags` and `enable_suggest_parent`.
- `packages/frontend/i18n/src/resources/en.json`: the `com.notesgraph.duplicates.*` strings.

## Tests

- `packages/frontend/core/src/modules/doc/__tests__/merge-content.spec.ts`: a second copy adds nothing, a copy with one more file adds the file, a different note is appended whole, links to different notes differ, a database is never dropped.
- `packages/frontend/core/src/components/notesgraph/suggest-parent/title-words.spec.ts`: title words in several scripts, "Anelizing network" against "analyzing networks", near-duplicate Cyrillic titles.

## Related specs

- `agents/on-device-ai`: the on-device embedding model, the notes index, and the search for similar pairs (shortlist, score, threshold) the content scan runs.
- `notes/note-graph`: the graph's "Similar notes" panel, which runs the same scan but merges with the on-device AI's own merge.
- `notes/sidebar-layout`: the rest of the sidebar the Duplicates entry sits in.
- `inherited/doc-organization`: tags and the trash.
- `platform/feature-flags`: how flags are defined and switched.
- `notes/journal`: journal pages, one of the record kinds left out.
- `capture/calendar-integration`: calendar event notes, another record kind.

## Requirements with no test

- Notes with the same title form a group.
- Notes the app makes as records are left out.
- Groups are ordered and follow changes.
- The sidebar shows Duplicates only when there are groups.
- A group lists its notes with checkboxes.
- A group is combined into its oldest checked note.
- Merge all combines every group.
- A merge appends, joins the tags and trashes the source: only the choice of blocks to leave out is tested.
- Similar by content needs the on-device model.
- A content scan lists up to 20 similar pairs.
- A content pair is combined into its first note.
- An open note offers notes with nearly the same title.
- Combining from the banner merges the open note away.

## Open questions

- The Duplicates page merges with `mergeDocInto` (blocks copied as they are, tags joined, copies detected), while the graph's "Similar notes" panel merges with the on-device AI's merge (a divider, a heading and the body as markdown, tags not joined). Two merges for the same action: which should stay?
- The banner's near-duplicate offer does not leave out journal, conversation or calendar notes, although the Duplicates page does. Should it?
- A group is shown under the title of whichever of its notes the note list gives first, not its oldest note, so the heading can differ in case from the note that is kept. Should it show the kept note's title?
- A merge that fails part way through a group or through "Merge all" leaves the earlier merges in place and reports only "Could not combine the notes". Should it say how far it got?
- A note that takes a group's title while the group is on screen is listed unchecked, because the checks are set once when the group first appears. "Merge all" still merges it. Should it start checked?
- The hint "Turn on local AI (Settings → AI)" is also what shows when the model failed to load. Should a failed load say so?
- The banner, its confirm dialog and its notices are English text in the code, not translated strings. Should they be translated like the Duplicates page?
- The parent suggestions in the same banner (current parents, suggested parents, new topics) are not covered by this spec and no capability in the index names them. Where should they be specified?
