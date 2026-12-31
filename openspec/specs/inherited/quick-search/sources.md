# quick-search: sources

## Code

- `packages/frontend/core/src/components/hooks/use-register-workspace-commands.ts`: `registerCMDKCommand`, the `$mod+K` binding that toggles the palette.
- `packages/frontend/core/src/modules/quicksearch/services/cmdk.ts`: `CMDKQuickSearchService.toggle`: the nine sources of the palette and what picking each kind of row does.
- `packages/frontend/core/src/modules/quicksearch/entities/quick-search.ts`: `QuickSearch`: `show`, `setQuery`, `hide`, `submit`.
- `packages/frontend/core/src/modules/quicksearch/views/container.tsx`: `QuickSearchContainer`: groups rows and orders groups and rows by score.
- `packages/frontend/core/src/modules/quicksearch/views/cmdk.tsx`: `CMDK`: the list, the text box, the selected row, key binding labels.
- `packages/frontend/core/src/modules/quicksearch/views/modal.tsx`: `QuickSearchModal`: the dialog, and the return of focus on close.
- `packages/frontend/core/src/modules/quicksearch/utils/editor-focus.ts`: `rememberEditorFocus`, which gives the editor its selection back.
- `packages/frontend/core/src/modules/quicksearch/impls/recent-docs.ts`: `RecentDocsQuickSearchSession`: recent notes for an empty query.
- `packages/frontend/core/src/modules/quicksearch/services/recent-pages.ts`: `RecentDocsService`: the `recent-pages` list in workspace local state, limit 3.
- `packages/frontend/core/src/modules/quicksearch/impls/docs.ts`: `DocsQuickSearchSession`: the 500 ms throttle, the quoted phrase, server or local search, the "Search locally" row, `suggestSimilarDocs`.
- `packages/frontend/core/src/modules/quicksearch/utils/fuzzy.ts`: `suggestSimilarTitles` and `editDistance` (threshold 0.4, limit 3).
- `packages/frontend/core/src/modules/docs-search/utils/search-query.ts`: `parseSearchQuery` and the date and word filter checks.
- `packages/frontend/core/src/modules/docs-search/services/docs-search.ts`: `DocsSearchService.search$`: applies the filters, `SEARCH_LIMIT` 50, the filter-only listing.
- `packages/frontend/core/src/modules/quicksearch/impls/creation.ts`: `CreationQuickSearchSession`: the `creation:create-page` and `creation:create-edgeless` rows.
- `packages/frontend/core/src/modules/quicksearch/impls/commands.ts`: `CommandsQuickSearchSession`: command filtering by context, the `Selection` group score.
- `packages/frontend/core/src/components/hooks/notesgraph/use-register-selection-edit-commands.tsx`: the `editor:selection` commands and the capture of the selection when the palette opens.
- `packages/frontend/core/src/modules/quicksearch/impls/links.ts`: `LinksQuickSearchSession`: a pasted note link.
- `packages/frontend/core/src/modules/quicksearch/impls/tags.ts`: `TagsQuickSearchSession`: tags by name.
- `packages/frontend/core/src/modules/quicksearch/impls/collections.ts`: `CollectionsQuickSearchSession`: collections by name.
- `packages/frontend/core/src/modules/quicksearch/impls/virtual-items.ts`: `VirtualItemsQuickSearchSession`: virtual view items by title, limit 20.
- `packages/frontend/core/src/modules/quicksearch/impls/ask-graph.ts`: `AskGraphQuickSearchSession`: the `?` prefix, `LEARNING_TAGS`, 8 rows per group, the "Ask the agent" row.
- `packages/frontend/core/src/utils/ask-agent.ts`: `askAgent`, which leaves the question for AI chat to pick up.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flags `enable_cmdk_ask_agent`, `enable_ai`, `enable_battery_save_mode`.

## Tests

- `tests/notesgraph-local/e2e/quick-search.spec.ts`: open and close by key, the `/404` page, focus of the text box, create a note with and without text, search by title and by content with scroll to the block, the recent list, commands by keyboard, trash and restore commands.
- `tests/notesgraph-local/e2e/blocksuite/selection-cmdk.spec.ts`: the `Selection` group on top, turn-into and format commands on a selection, hidden with no selection.
- `tests/notesgraph-local/e2e/blocksuite/palette-agent-selection.spec.ts`: the selection, caret and block selection are kept when the palette closes; a note created from the palette takes the focus.
- `packages/frontend/core/src/modules/docs-search/__tests__/search-query.spec.ts`: the filter parser, date ranges and word filters.
- `packages/frontend/core/src/modules/quicksearch/impls/ask-graph.spec.ts`: the "Ask the agent" row, its flags, and silence without the `?` prefix.

## Related specs

- `platform/search-index-and-embeddings`: the local and server indexes the palette searches.
- `inherited/doc-organization`: tags, collections, the trash, and the special tags behind `is:` filters.
- `inherited/edgeless-canvas`: the edgeless document mode that gates the `New "<text>" edgeless` row.
- `inherited/block-editor`: the editor's selection, the `@` link menu, and the scroll to a block when a note opens at one.
- `agents/ai-chat`: the `/chat` page that takes the question from "Ask the agent".
- `capture/virtual-views`: the items listed from virtual views and how one opens.
- `mcp/mcp-read-and-search`: the server's copy of the filter syntax used by its search tools.
- `platform/feature-flags`: how the flags named here are turned on and off.

## Requirements with no test

- A quoted query matches the exact phrase: no test.
- Search uses the server index when there is one, with a local fallback: no test; the e2e suite runs on a local workspace only.
- A query with no match offers the closest titles: no test of the palette or of the title matching.
- A pasted note link offers the note: no test of a link typed in the palette.
- Tags, collections and virtual view items are found by name: no test.
- Filter words narrow the search: the parser is tested; applying the filters to results, and the `is:` kinds, have no test here.
- A query starting with ? asks the graph: the agent row is tested; the learnings and related groups and their limit of 8 are not.

## Open questions

- The header comment of `packages/frontend/core/src/modules/docs-search/utils/search-query.ts` lists the `is:` kinds as journal, conversation and calendar, but `idea` is also a kind in the special tags constants.
- The same comment says the server keeps an identical copy of the parser at `packages/backend/server/src/plugins/copilot/search-query.ts`; nothing checks that the two stay the same.
- `tests/notesgraph-local/e2e/quick-search.spec.ts` marks "can use cmdk to export png" as `fixme` with the note that the command runs but never downloads. The export command is listed in the palette all the same.
- The recent list is filled only where a note's page is opened on desktop (`detail-page.tsx`); nothing found adds to it from the mobile pages. Is the mobile palette meant to have recents?
- The palette's journal and external link sources (`impls/journals.ts`, `impls/external-links.ts`) are not part of the Cmd/Ctrl+K palette; they serve the editor's link picker and are not specified here.
