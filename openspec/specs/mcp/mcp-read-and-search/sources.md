# mcp-read-and-search: sources

## Code

- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: every tool in this spec: its arguments and limits, the `Doc.Read` checks and where they come after a cut, the answers and error texts, the 20 000-row cap on index reads, the wiring of search, graph, health, deploy, page and Slack helpers.
- `packages/backend/server/src/plugins/copilot/mcp/outline.ts`: the outline of a note, section boundaries and sizes, the block-id comments, heading paths, and when a long note is answered with its outline.
- `packages/backend/server/src/plugins/copilot/mcp/result-cap.ts`: the size of a page and where it ends.
- `packages/backend/server/src/plugins/copilot/mcp/controller.ts`: the `mcp-protocol-version` header that tells an MCP client from a script.
- `packages/backend/server/src/plugins/copilot/mcp/rrf.ts`: reciprocal rank fusion (k = 60), which search supplies a hit's title and passage, and the item and character budget of `search`.
- `packages/backend/server/src/plugins/copilot/search-query.ts`: the filter syntax inside a search query, date ranges, the word match, the search text left over.
- `packages/backend/server/src/plugins/copilot/search-filter.ts`: turning filters into the set of notes to search, the 10 000-block read for each filter, the fourfold fetch, the error when a filter needs the indexer and there is none.
- `packages/backend/server/src/plugins/copilot/mcp/graph.ts`: the link graph: neighbours, shortest path, hubs, the text of `query_graph` and its cut.
- `packages/backend/server/src/plugins/copilot/mcp/links-as-of.ts`: the links of a past day: which version of a note answers, and when none does.
- `packages/backend/server/src/models/history.ts`: the query for the notes changed since a day and the version each had then.
- `packages/backend/server/src/plugins/copilot/mcp/notes-health.ts`: orphans, broken links, title grouping, copies, stubs, stale facts and their defaults.
- `packages/backend/server/src/plugins/copilot/mcp/deploy-info.ts`: the `deploy_info` answer, the 30-number list, the `live` values.
- `packages/backend/server/src/core/config/deploy-info.ts`: reads the running build's deploy record.
- `packages/backend/server/src/plugins/copilot/mcp/read-url.ts`: the page reader call, its limits and 45-second timeout, the text layout, where the reader's address comes from (`NOTESGRAPH_LINK_CARD_URL`, else the app address, else a local port in development).
- `packages/backend/server/src/plugins/copilot/mcp/slack.ts`: the Slack search calls, the fields of a message and a file, the 600-character cut, error messages, the wrapping of the result.
- `packages/backend/server/src/plugins/copilot/mcp/untrusted.ts`: the tags the results are wrapped in.
- `packages/backend/server/src/plugins/indexer/service.ts`: the search index queries behind the listing, block, link and keyword tools, and their default order.
- `packages/backend/server/src/plugins/copilot/context/service.ts`: the passage search by meaning behind `semantic_search` and `search`.
- `packages/backend/server/src/core/doc/reader.ts`: reads a note's content and markdown.
- `packages/backend/server/src/core/doc/revision.ts`: the revision returned with a read.
- `packages/backend/server/src/core/doc/writer.ts`: reads the query boards of a note for `get_board`.
- `packages/common/native/src/doc_parser/read/mod.rs`: the markdown a note reads as, and the block-id comments of a section read.
- `packages/common/native/src/doc_parser/read/org_task.rs`: the status a task line is indexed with (`todo`, `in-progress`, `done` or a custom keyword).

## Tests

- `packages/backend/server/src/__tests__/copilot/mcp-outline.spec.ts`: outline of a long note with its levels, parents and block counts, section reads, the intro, unknown blocks and notes, `doc_outline` and `read_section` through the provider, an unreadable note.
- `packages/backend/server/src/__tests__/copilot/mcp-long-notes.spec.ts`: a long note's outline and intro, `full: true`, notes returned whole, heading paths and their errors, a script's append to a long note.
- `packages/backend/server/src/__tests__/copilot/mcp-result-cap.spec.ts`: a note and a section read whole in pages, `offset: 0`, an `offset` past the end, a script's whole read of a note over the limit.
- `packages/backend/server/src/__tests__/copilot/mcp-stale-write.spec.ts`: the revision returned by `read_document` changes after a person's edit; `read_section` reports the same revision in a four-item answer.
- `packages/backend/server/src/__tests__/copilot/mcp-untrusted.spec.ts`: the four-item answer of `read_document` and its wrapping.
- `packages/backend/server/src/__tests__/copilot/mcp-untrusted-blocks.spec.ts`: `search_blocks` and `list_blocks` answers, hidden notes left out.
- `packages/backend/server/src/__tests__/copilot/mcp-graph.spec.ts`: `get_neighbors`, `shortest_path`, `query_graph` and `search` through the provider with an unreadable note in the graph.
- `packages/backend/server/src/__tests__/models/mcp-links-as-of.spec.ts`: `get_links` and `get_backlinks` with `asOf` through the provider, on real note versions in a database, with a stand-in search index: days around each edit, lost versions, hidden and trashed notes, another workspace's notes, bad dates.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/graph.spec.ts`: neighbourhoods, cycles, path directions, a path from a note to itself, hubs and the 99th percentile, the text and its cut.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/rrf.spec.ts`: fusion order, duplicates inside one list, the budget.
- `packages/backend/server/src/plugins/copilot/__tests__/search-query.spec.ts`: every filter, quoted values, malformed filters, `is:` tokens, date ranges, word filters.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/notes-health.spec.ts`: orphans, broken links, duplicate titles, dates in titles, copies, stubs, "as of" dates, stale facts, project boards.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/deploy-info.spec.ts`: no record, the record and its flags, the 30-number list, asked-about pull requests.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/read-url.spec.ts`: page order, failed pages, a cut page with no title, when the result is an error, a reader that does not answer, the reader's address.
- `packages/backend/server/src/__tests__/copilot/mcp-read-url.spec.ts`: `read_url` through the provider against a stand-in reader.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/slack.spec.ts`: messages and files, the bot-token and rate-limit messages, error codes, Slack markup made plain.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/untrusted.spec.ts`: Slack results wrap message text and file titles, not ids or links.

## Related specs

- `mcp/mcp-server`: the endpoint, sign-in, the untrusted wrapping and its nonce, the unknown-argument refusal, aborted requests, the list of tools offered with the write switch off.
- `mcp/mcp-write`: `update_document` and its `baseRevision`, which the revision of a read feeds.
- `mcp/mcp-comments`: `read_comments`.
- `mcp/mcp-create-content`: `read_canvas` and `capture_canvas`.
- `mcp/mcp-agent-control`: `list_agent_runs` and `automation_run_status`, which are also offered with the write tools off.
- `platform/search-index-and-embeddings`: how notes and blocks get into the search index and how passages are embedded.
- `notes/note-graph`: the links between notes as the app shows them.
- `notes/duplicate-notes`: the Duplicates page that `duplicatesPath` points to.
- `notes/task-lines`: task lines, their statuses, tags and properties.
- `notes/projects-and-boards`: the query boards `get_board` reads.
- `notes/journal`: journal days, which the health report treats apart.
- `capture/link-cards`: the page reader and its `/clip/read` route, which `read_url` calls, and the service whose address `NOTESGRAPH_LINK_CARD_URL` sets.
- `automations/workspace-secrets`: the `SLACK_TOKEN` secret.
- `platform/release-and-deploy`: the deploy record `deploy_info` reads.
- `inherited/accounts-workspaces-sharing`: the `Doc.Read` and `Workspace.Settings.Read` permissions.

## Requirements with no test

- Read a whole note: a missing or empty note answering `not found` is not tested.
- What a combined search hit holds: the budget and the item layout are tested; a hit with no `title` or no `passage` is not.
- Search by meaning: not tested through the tool.
- Search by keyword: not tested through the tool.
- Keyword searches and lists answer from the search index: the moment between a write and its indexing is not tested.
- Filters inside a search query: the parsing is tested; applying the filters to a search, and the indexer error, are not.
- How the filters are applied: date ranges and the word match are tested in the parser; the 10 000-block read, the larger fetch and the difference between the two tools are not.
- Search blocks: the blank-query refusal, `limit`, `cursor` and the dropping of blocks with no text are not tested.
- List notes: not tested.
- List task lines: the `tags`, `props`, `status` and `docId` filters and the date fields are not tested.
- Read a note's query boards: the tool is not tested; the native reading of board scopes is.
- Links into and out of a note: tested only beside `asOf`, with a stand-in index; the 200-block limit is not.
- Links as of a past day: the 10 minutes in which an edit is not kept as its own version are not tested here.
- Neighbours of a note: the 200-note cap and `omitted` are not tested.
- Graph walks stay small: the hub rule and the cut are tested; the 20 000-row read is not.
- Workspace health report: the tool's wiring (readable notes only, `notesChecked`, the row cap) is not tested; the report logic is.
- Search Slack: the permission check and the secret lookup are not tested.

## Open questions

- `is:<kind>` and `-is:<kind>` tokens are taken out of a `semantic_search` or `keyword_search` query, and the test of the parser expects them to be filters, but the server never applies them. Should the MCP searches filter by kind, or leave the token in the text?
- The description of `list_documents` says "newest-updated first". The tool passes no order and takes the index's default (best match, then last update), which for this query should come to the same; nothing checks it.
- `search_blocks` and `list_blocks` accept any number as `limit`, including zero and negatives, where `list_documents` accepts only 1 to 200.
- A script that sends the `mcp-protocol-version` header and writes back what `read_document` gave it, without `full: true`, replaces a long note with its outline. Only the text of the answer warns against it.
- `semantic_search` and `keyword_search` cut to 5 and 20 results before the read-permission check, so a caller who cannot read some hits gets fewer results although more readable ones may exist. `search` checks permission before its cut.
- A `search` hit that only the meaning search found carries no `title`, because only the keyword search supplies titles.
- The descriptions of `semantic_search` and `keyword_search` give one filter syntax, but a `+` or `-` word is checked per passage in the first and per note in the second.
- `get_links` reads at most 200 linking blocks and has no cursor, so a note with more is cut short without a sign. The graph tools and `notes_health` stop at 20 000 index rows in the same silent way.
- `list_blocks` and `search_blocks` filter each index page after reading it, so a page can hold fewer items than `limit`, or none, while `nextCursor` still continues.
- The description of `list_blocks` tells the caller to change a task with `read_document` and `update_document`; `get_board` and the write tools point to `update_task`.
- Mismatch with `workflow: notes/notes-cli`: `semantic_search` answers plain wrapped passages with no `docId` or title, while `wf notes find --semantic` lists only JSON objects that have a `docId`, so it always prints nothing. Should the passages name their note?
- Mismatch with `workflow: notes/notes-cli`, `notes/skills-from-notes`, `notes/debt-ledger`, `notes/journal-tasks` and `runner/agent-rules`: wf looks a note up by its exact title with `keyword_search`, which reads parts of a title such as `tag:x` or `-word` as filters, takes 20 hits before the permission check and may not have indexed a new note yet, so an existing note can be missed and a second one made. Should there be a lookup by title?
- Mismatch with `workflow: notes/notes-cli`: `wf notes file` and folder paths take `get_links` for all the links of a note, but it reads at most 200 linking blocks from the index, so a link already there can be added again.
