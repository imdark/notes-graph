# note-graph: sources

## Code

- `packages/frontend/core/src/desktop/pages/workspace/graph/index.tsx`: the Graph page: header with search and counts, the trash, delete-node, link and create handlers and their confirm dialogs and notices.
- `packages/frontend/core/src/desktop/pages/workspace/graph/use-graph-data.ts`: `useGraphData`: nodes from the notes outside the trash, edges from the index, titles and emoji, link counts, `MAX_GRAPH_NODES` (1500).
- `packages/frontend/core/src/desktop/pages/workspace/graph/graph-view.tsx`: `GraphView`: the canvas, `computeRadialTreeLayout`, `nodeRadius`, paging (`NODE_PAGE_SIZE` 12), search and hover lighting, pan, zoom (`ZOOM_SENSITIVITY`, the 120 clamp) and fit, selection, drag, pin, link, the X badge, placing a new note, keys, the legend and notices.
- `packages/frontend/core/src/desktop/pages/workspace/graph/radial-tree.ts`: `buildBreadthFirstTree`: the spanning tree behind the rings.
- `packages/frontend/core/src/desktop/pages/workspace/graph/use-pinned-positions.ts`: `usePinnedPositions`: reads and writes `graphNodePosition`.
- `packages/frontend/core/src/desktop/pages/workspace/graph/use-graph-viewport.ts`: `useGraphViewport`: reads and writes the `default` row of `graphViewport`.
- `packages/frontend/core/src/desktop/pages/workspace/graph/use-graph-node-pages.ts`: `useGraphNodePages`: reads and writes `graphNodePage`; page index 0 deletes the row.
- `packages/frontend/core/src/desktop/pages/workspace/graph/use-graph-node-sort.ts`: `useGraphNodeSort`: reads and writes `graphNodeSort`.
- `packages/frontend/core/src/desktop/pages/workspace/graph/graph-recommendations.tsx`: `GraphRecommendations`: the "Similar notes" panel; it calls `findMergeablePairs` with its defaults (0.82, 15 pairs) and `mergeDocs`.
- `packages/frontend/core/src/desktop/pages/workspace/graph/graph.css.ts`: styles of the page, legend, notices and panel.
- `packages/frontend/core/src/desktop/workbench-router.ts`: the `/graph` route.
- `packages/frontend/core/src/modules/docs-search/services/docs-search.ts`: `watchAllRefs`: the note-to-note link pairs from the index, without self links and repeats, limit 10000.
- `packages/frontend/core/src/modules/doc/services/docs.ts`: `addLinkedDoc`: the line with a link that drag, the X badge and the plus button add to a note's first note block.
- `packages/frontend/core/src/modules/db/schema/schema.ts`: the `graphNodePosition`, `graphViewport`, `graphNodePage` and `graphNodeSort` tables of the per-person data.
- `packages/frontend/core/src/modules/home-doc/services/home-doc.ts`: `HomeDocService`: `ensureHomeDoc` (adopt the oldest "Home", else create one, the 10 s wait), the `notesgraph:home-doc:<workspace id>` key.
- `packages/frontend/core/src/utils/extract-emoji-icon.ts`: `extractEmojiIcon`: the emoji that starts a title.
- `packages/frontend/core/src/components/root-app-sidebar/index.tsx`: `GraphButton`: the sidebar link to `/graph`.
- `packages/frontend/i18n/src/resources/en.json`: the `com.notesgraph.graph.*` strings.

## Tests

- `packages/frontend/core/src/desktop/pages/workspace/graph/__tests__/radial-tree.spec.ts`: the rings: every note linked to the root on the first ring, shortest distance, leaf counts, a note an earlier tree took is left out.
- `packages/frontend/core/src/utils/__tests__/extract-emoji-icon.spec.ts`: the emoji taken from the start of a title.

## Related specs

- `notes/sidebar-layout`: the sidebar entry "Graph" and where it sits.
- `agents/on-device-ai`: the search for similar pairs and the merge that the "Similar notes" panel calls; the AI backend choice.
- `notes/duplicate-notes`: the Duplicates page, which offers the same content scan with another merge.
- `platform/search-index-and-embeddings`: the index the links are read from.
- `inherited/doc-organization`: the trash a note goes to.
- `inherited/local-first-sync`: how the per-person tables are stored and synced.

## Requirements with no test

- One node per note and one edge per link.
- The header counts notes and links.
- At most 1,500 notes are drawn.
- A node shows the note's title and emoji: only the emoji at the start of a title is tested.
- A node's size follows its number of links.
- Notes sit on rings around the Home note: the tree is tested; the choice of the Home note as centre and the fallback to the most-linked note are not.
- The Home note is found or made.
- Notes with no path to the centre hang from it by a dashed line.
- A node's children are ordered by sort key.
- Children are shown 12 at a time.
- Search and hover light part of the graph.
- Pan and zoom.
- The view is saved and restored.
- Click selects and double-click opens.
- Enter opens the selection and Backspace trashes it.
- Dragging a node pins it.
- Dropping a node on another links the two.
- The X badge trashes one note and keeps its children joined.
- The plus button makes a note and asks where it goes.
- Layout state is kept per person.
- Similar notes panel with the on-device AI.
- Merging a similar pair from the graph.
- Empty graph message and controls legend.

## Open questions

- The Home note has no X badge, "the graph's anchor and can't be deleted" in the code's words, but selecting it and pressing Backspace trashes it like any note. Should the key leave it out too?
- Edges come from one index query limited to 10,000 linking blocks. A workspace with more loses edges with no notice. Should the page say so, as it does for the 1,500 node cap?
- The 1,500 cap keeps the most-linked notes, so the Home note can be left out of a large workspace and the centre is then the most-linked note. Should the Home note always be kept?
- A link by drag or by the plus button is added with no check for a link that is already there, so a repeat adds a second line. Is that intended?
- A link is added to the target's first note block. When the target has none, nothing is added and "Link added" is still shown. Should that report "Couldn't add link"?
- The notices for trashing ("Moved 2 docs to trash"), the confirm questions, the legend, the empty message and the "Similar notes" panel are English text in the code, not translated strings. Should they be translated like the header?
- The child links the X badge adds to the parent are not awaited: a failure is only logged, and the note is trashed all the same. Should the trash wait for them?
- The Home note is kept per device, not per workspace or person, so two devices can hold different Home notes until one adopts the other's by its title. Is one shared Home note intended?
- No capability in the index owns the Home note. This spec states what opening the Graph page does about it; the notes tree in the sidebar also asks for it and marks it. Where should it be specified?
