# note-timeline: sources

## Code

- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/timeline.tsx`: `EditorTimelinePanel`: reads the note's lines and the mentions, picks the block an entry opens, the states and messages, the access check per entry.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/timeline.utils.ts`: `statedDate`, `isEarlierLine`, `buildTimeline`, `groupByDay`, `mentionText`: the date format, earlier values, how a mention is dated, the order, the text of a mention.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/timeline.css.ts`: styles.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/detail-page.tsx`: mounts the `timeline` tab when the flag is on and the page is not a journal.
- `packages/frontend/core/src/modules/docs-search/services/docs-search.ts`: `watchMentionsOf`: the blocks of other notes that link a note (`MENTIONS_LIMIT` 1000), their fields, and the "earlier:" lines under a dated one.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flag `enable_note_timeline`.
- `packages/frontend/i18n/src/resources/en.json`: the `com.notesgraph.timeline.*` strings.
- `packages/backend/server/src/plugins/registry/agent-memory-facts.ts`: the server's writer and reader of the same "(as of …)" and "earlier:" format, which the tab's parser is to stay in step with.

## Tests

- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/timeline.utils.spec.ts`: the stated date and count, dates inside a line, a day that does not exist, the order of facts, earlier values and mentions, how a mention is dated, bare links, the agent's stamp, grouping by day, the text of a mention.
- `packages/frontend/core/src/modules/docs-search/__tests__/watch-mentions.spec.ts`: fields as the web and the phone index give them, the note itself left out, the total, a dated fact's earlier values.
- `tests/notesgraph-local/e2e/note-timeline.spec.ts`: the tab in the app: a person's facts, earlier values and mentions in order, no tab on a journal, a click opens the line, a typed fact joins the timeline, the empty message.

## Related specs

- `agents/agent-memory-and-rules`: the facts agents write with "(as of …)" and "earlier:" lines.
- `platform/search-index-and-embeddings`: the index the mentions are read from.
- `notes/journal`: journal pages, whose day dates a mention and which have no Timeline tab.
- `platform/feature-flags`: how the flag is defined and switched.
- `inherited/accounts-workspaces-sharing`: the read access checked per entry.
- `mcp/mcp-write`: the "Edited via MCP by" stamp an agent's edit leaves.

## Requirements with no test

- A mention in a note the person may not read is hidden.
- Loading, failure and empty states: the loading and failure messages; the empty message is tested.
- At most 1,000 mentions are read: the notice; the count the index gives is tested.
- An entry opens its line: the database and canvas cases.
- A mention names the notes it links: the database name and the titles in the note's own lines.
- The timeline follows edits: the 300 ms wait is not timed by a test.
- Notes have a Timeline tab and journals do not: the flag switched off.

## Open questions

- The "Shows <shown> of <total> mentions." notice compares the mentions kept with the index's count of linking blocks. That count includes blocks of the note itself that link it (a link to one of its own blocks), which are never mentions, so a note that links itself shows the notice with nothing left out. Should the count leave those out?
- An "earlier:" line under a line of the note with no date is dropped from the note's own timeline, as its parent is not a fact; under a mention it would not be read at all. Intended?
- The tab is mounted only on the desktop and web note page. Should the mobile note page have a Timeline too?
- "Shows <shown> of <total> mentions." counts the linking blocks read, including those in trashed notes and bare links that are then not listed, so the number shown can be larger than the entries on screen. Should it count entries?
