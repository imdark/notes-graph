# mcp-read-and-search Specification

## Purpose

These MCP tools let an agent find and read what is in a workspace without changing it: read a note whole or by section, search by meaning, by keyword or by block, list notes and task lines, follow links between notes, and check the workspace for untidy notes. A few read from outside the notes: the server's deploy record, web pages and Slack. They are offered on every server, whether or not the write tools are on.

## Requirements

### Requirement: Readers see only notes they may read

Every tool here MUST show a note's content, title or id only when the caller has the `Doc.Read` permission on it. A tool asked for one note the caller may not read SHALL answer the error `Doc with id <docId> not found.`, the same answer as for a note that does not exist. A tool that returns a list SHALL leave unreadable notes out without saying so.

#### Scenario: A note the caller may not read

- **WHEN** a caller runs `doc_outline` on a note after losing read access to it
- **THEN** the result is an error whose text contains `not found`

#### Scenario: Search hits include an unreadable note

- **WHEN** a caller runs `search` with query `topic` and the index finds the notes `secret` (not readable) and `topic` (readable)
- **THEN** the result holds one hit, for `topic`

### Requirement: Read a whole note

A note `read_document` gives whole SHALL come as four text items: the untrusted-text explanation with the opening tag, the note's body as markdown, the closing tag, and `revision: <revision>` with a line telling the caller to pass it as `baseRevision` to `update_document`. The markdown and the revision are separate items so text copied back into a write carries neither tags nor revision. The revision MUST be taken before the markdown is read.

#### Scenario: Reading a note

- **WHEN** a caller runs `read_document` on a note whose body holds `Second paragraph.`
- **THEN** the second text item contains `Second paragraph.`, and the fourth begins `revision: ` followed by the note's revision

#### Scenario: A person edits the note between two reads

- **WHEN** a note is read, a person adds a paragraph, and the note is read again
- **THEN** the second read returns a different revision and its markdown holds the new paragraph

### Requirement: A long note is answered with its outline

`read_document` takes `docId` and optionally `full` and `offset`. Without an `offset`, a note over 20 000 characters SHALL come back as its outline (each heading with its size and block id, indented by depth) and its intro, cut at 4 000 characters. That answer carries no `revision` and says never to write it back. The whole note SHALL be returned when `full` is true, when it has no headings, or when the outline and intro would be more than half of it.

#### Scenario: A long note with headings

- **WHEN** an MCP client runs `read_document` on a note over 20 000 characters whose intro is `What this note is about.` and whose heading `Work` holds the subheading `Notes graph`
- **THEN** the answer holds the intro and a line for `Work` with its size and block id, names `full: true`, and holds neither the text under `Notes graph` nor a `revision:` line

#### Scenario: The whole note asked for

- **WHEN** the client passes `full: true` for the same note
- **THEN** the second text item is the note's whole markdown and the revision follows, or its first page when it does not fit in one result

#### Scenario: An outline that would not help

- **WHEN** the note is short, has no headings, or is nearly all headings
- **THEN** it is returned whole

### Requirement: A note too big for one answer is read in pages

Markdown that `read_document` or `read_section` cannot fit in one result (the limit is in `mcp/mcp-server`) SHALL come in pages: the text from character `offset` (default 0) that fits, ending after a whole line where it can. The fourth text item then names the characters shown, the total, and the next `offset` or that this is the last part. A page MUST NOT carry a `revision`, and says never to write it back. An `offset` past the end is refused.

#### Scenario: Following the offsets

- **WHEN** an MCP client reads a note of 2000 paragraphs, each time with the `offset` the last page named
- **THEN** every page is within the limit, none has a `revision:` line, and joined they equal the note's markdown

#### Scenario: Offset 0 on a note that fits

- **WHEN** a client passes `offset: 0` for a note over 20 000 characters that fits in one result
- **THEN** the whole note and its revision are returned, not its outline

#### Scenario: Past the end

- **WHEN** a client passes an `offset` beyond the note's length
- **THEN** the result is an error that says so

### Requirement: A script that posts its own calls gets whole notes

A request without the `mcp-protocol-version` header SHALL be taken as a script's, and its `read_document` MUST answer the whole note however long, unless it passes `full: false`. MCP clients send that header after the handshake. `wf notes edit --append` sends none and writes back what it read, so an outline would replace the note.

#### Scenario: A line appended by a script

- **WHEN** a request with no `mcp-protocol-version` header reads a long note and another writes it back with `appended line` at the end
- **THEN** the note still holds all of its text, and `appended line`

### Requirement: Outline of a note

`doc_outline` takes `docId` and SHALL answer JSON `{docId, title, length, intro, headings}`. `headings` lists the note's heading blocks in order, each with `blockId`, `level`, `title`, `parentBlockId` (null at the top), and the `length` in characters and number of top-level `blocks` of its section, subsections included. `intro` gives the `blockId`, `length` and `blocks` of the text before the first heading, or is null when there is none. No body text is returned.

#### Scenario: A long note

- **WHEN** a caller runs `doc_outline` on the note titled `Long note`, which has a heading `A` with a subheading `A1`, and a later heading `B`
- **THEN** the answer has `title` `Long note` and a `headings` entry titled `A` with its block id

#### Scenario: Levels, parents and sizes

- **WHEN** a note reads: an intro paragraph, `# Title` and a paragraph, `## A` with a paragraph, a code block holding `# not a heading` and a list, `### A1` and a paragraph, `## B` and two paragraphs
- **THEN** the headings are `Title` (level 1, no parent), `A` (2, under `Title`), `A1` (3, under `A`) and `B` (2, under `Title`); `A` counts 6 blocks, `A1` 2 and `B` 3; and `intro` counts 1 block

### Requirement: Read one section

`read_section` takes `docId`, `blockId` or `heading`, and optionally `offset`, and SHALL answer the markdown up to the next heading of the same or a higher level (from the intro block: up to the first heading), in the four items of `read_document`. Each top-level block is preceded by `<!-- block_id=<id> flavour=<flavour> -->`. The revision MUST be the whole note's. An unknown block is refused with `Doc <docId> has no top-level block <blockId>; get heading blockIds from doc_outline.`.

#### Scenario: A section with a subheading

- **WHEN** a caller reads the section of heading `A` in a note where `A` has the subheading `A1` and is followed by heading `B`
- **THEN** the markdown includes `### A1` and does not include `## B`

#### Scenario: The same revision as the whole note

- **WHEN** a caller runs `read_document` and `read_section` on an unchanged note
- **THEN** both report the same revision

#### Scenario: An unknown block

- **WHEN** a caller runs `read_section` with `blockId` `x`, which the note does not have
- **THEN** the result is an error

### Requirement: Name a section by its heading path

`heading` names a heading by its title, after as many enclosing titles as tell it apart, joined by `/`. Case and extra spaces SHALL NOT matter, and a leading `/` starts at a top-level heading. A path that fits no heading, or several, MUST be refused with an error that lists up to 50 headings to choose from, each with its full path and block id. Passing both `heading` and `blockId`, or neither, is refused with `read_section needs either heading or blockId.`.

#### Scenario: Two headings with the same title

- **WHEN** `Notes graph` stands under both `Work` and `Home`, and a caller reads the heading `Work/notes graph`
- **THEN** the answer holds the text under `Work` and not the text under `Home`

#### Scenario: A path that fits both

- **WHEN** the caller passes only `Notes graph`
- **THEN** the error says 2 headings match and lists `/Work/Notes graph` and `/Home/Notes graph` with their block ids

#### Scenario: A title that holds a slash

- **WHEN** the caller passes `Work/Read/write split` for the heading `Read/write split` under `Work`
- **THEN** that section is returned, while `write split` alone is refused

### Requirement: Combined search

`search` takes `query`, `maxItems` (1 to 30, default 8) and `maxChars` (200 to 30000, default 6000). It SHALL run a keyword search (up to 20 notes) and a meaning search (up to 10 passages), merge them by reciprocal rank so a note found by both ranks first, keep the readable notes, and answer the best `maxItems` of them. An empty query is refused with `Search needs search text.`; no readable hit answers the text `No matching documents found.`.

#### Scenario: A note found by both searches

- **WHEN** the keyword search ranks notes `a`, `b` and the meaning search ranks `c`, `b`
- **THEN** the merged order is `b`, `a`, `c`, and `b` is marked as found by `keyword` and `semantic`

#### Scenario: A note named twice by one search

- **WHEN** the meaning search returns passages of notes `a`, `a` and `b`
- **THEN** the order is `a`, `b`, and `b` ranks as the second note, not the third

#### Scenario: No hit

- **WHEN** neither search finds a readable note
- **THEN** the result is the text `No matching documents found.`, not an error

### Requirement: What a combined search hit holds

Each hit of `search` SHALL be a text item with JSON `{docId, title, via, passage}`, after one item with the untrusted-text explanation. `via` names the searches that found the note: `keyword`, `semantic` or both. `title` is present only when the keyword search found the note, and `passage`, wrapped as untrusted, only when the meaning search did. Passages MUST fit `maxChars` in total: a passage is cut to the room that is left, and no hit follows once none is left.

#### Scenario: The character budget

- **WHEN** three hits each have a passage of 10 characters and the budget is 15 characters
- **THEN** two hits are returned, with passages of 10 and 5 characters

#### Scenario: The items of an answer

- **WHEN** a caller runs `search` with query `topic` and only the keyword search finds the readable note `topic`
- **THEN** the first text item holds the `untrusted_note` opening tag with its nonce and the second is JSON with `docId` `topic`

### Requirement: Search by meaning

`semantic_search` takes `query` and an optional `docId` that limits the search to one note. It SHALL take the 5 best matching passages, leave out those in notes the caller may not read, and answer each of the rest as its own wrapped text item after the explanation item. A query with no search text is refused with `Semantic search needs search text (or a +"word") besides its filters.`; no match answers the text `No matching documents found.`.

#### Scenario: Only filters in the query

- **WHEN** a caller runs `semantic_search` with query `tag:work`
- **THEN** the result is the error `Semantic search needs search text (or a +"word") besides its filters.`

#### Scenario: Two of the five best are hidden

- **WHEN** the 5 best passages include 2 from notes the caller may not read
- **THEN** 3 passages are returned, and no sixth passage takes a hidden one's place

### Requirement: Search by keyword

`keyword_search` takes `query` and SHALL take the 20 best matching notes, leave out those the caller may not read, and answer each of the rest as a text item with JSON `{docId, title, createdAt}`. A query with no keywords is refused with `Keyword search needs keywords (or a +"word") besides its filters.`; no match answers the text `No matching documents found.`.

#### Scenario: Nothing matches

- **WHEN** a caller runs `keyword_search` with a query no note matches
- **THEN** the result is one text item reading `No matching documents found.`, not an error

### Requirement: Keyword searches and lists answer from the search index

`keyword_search`, `search_blocks`, `list_blocks`, `list_documents`, `get_links` and `get_backlinks` SHALL answer from the workspace's search index, which the server fills in the background after a note changes. A note, line or link that was just written MAY therefore be missing from their answers until its note has been indexed. `read_document` SHALL answer from the note itself. With `asOf`, the two link tools also read stored versions of the notes (see "Links as of a past day").

#### Scenario: A line looked for right after it was written

- **WHEN** a line is added with `append_to_section` and `search_blocks` is called for its text before the note has been indexed again
- **THEN** the answer does not hold the line, and the same call finds it once the note is indexed

### Requirement: Filters inside a search query

The `query` of `semantic_search` and `keyword_search` MAY carry filters, which the server SHALL take out of the search text and apply together: `tag:<tag>`, `prop:<key>:<value>`, `doc:"<title>"` or `doc:<docId>` (several mean any of them), `dt` with `>=`, `<=`, `>`, `<` or `=` and `YYYY-MM-DD` for the update date, `ct` likewise for the creation date, `+"word"` for text that must be present and `-"word"` for text that must not. Values with spaces go in double quotes.

#### Scenario: Every filter in one query

- **WHEN** the query is `deploy steps tag:Work prop:status:Done doc:"Weekly notes" doc:abc123 dt>=2026-01-01 ct<2026-02-01 +"fly.io" -staging`
- **THEN** the search text is `deploy steps`, limited to tag `work`, property `status:done`, the notes `Weekly notes` or `abc123`, updated on or after 2026-01-01, created before 2026-02-01, containing `fly.io` and not `staging`

#### Scenario: Malformed filters

- **WHEN** the query is `tag: prop:novalue dt>=2026-02-31 dt>=yesterday - + c++`
- **THEN** nothing is filtered and the whole query is the search text

#### Scenario: Only a must-contain word

- **WHEN** the query is `-draft +"q3"`
- **THEN** the search text is `q3`

#### Scenario: A tag filter on a server with no search indexer

- **WHEN** a query holds `tag:work` and the server's search indexer is disabled
- **THEN** the search fails with `tag: and prop: filters need the search indexer, which is disabled on this server.`

#### Scenario: Kind filters are taken out but not applied

- **WHEN** the query is `deploy is:Conversation -is:journal -draft`
- **THEN** the search text is `deploy`, notes containing `draft` are left out, and the results are not limited by kind

### Requirement: How the filters are applied

Dates SHALL be whole UTC days. A `+` or `-` word is looked for in each passage by `semantic_search` and in any block of the note by `keyword_search`, ignoring case. `tag:`, `prop:` and the word filters of `keyword_search` read at most 10 000 matching index blocks per filter. Before filtering, `semantic_search` fetches 20 passages for a query with `+` or `-` words, and `keyword_search` 80 notes for one with a date filter or a `-` word. `search` MUST NOT read filters.

#### Scenario: Whole days

- **WHEN** the query holds `dt>=2026-03-01`
- **THEN** notes updated at or after 2026-03-01 00:00 UTC pass the filter

#### Scenario: Word filters ignore case

- **WHEN** the query holds `+Deploy -"Staging env"`
- **THEN** text holding `deploy` and not `staging env` passes, whatever its case

#### Scenario: A filter in a combined search

- **WHEN** a caller runs `search` with query `deploy tag:work`
- **THEN** the whole query is searched as text and no tag filter is applied

### Requirement: Search blocks

`search_blocks` takes `query`, and optionally `docId`, `limit` (default 20, at most 100) and `cursor`. It SHALL answer JSON `{untrusted, blocks, nextCursor}`, where each block of a readable note has `docId`, `blockId`, `flavour`, wrapped `text`, and when present `status`, `tags`, `props` and a wrapped `trail` (the headings and parent lines above it). Blocks with no text are left out. `nextCursor` continues the listing. A blank query is refused with `Query is required for block search.`.

#### Scenario: One readable and one hidden block

- **WHEN** a caller searches blocks for `rent` and the index returns block `b1` of readable note `d1` and block `b2` of a note the caller may not read
- **THEN** `blocks` holds only `b1`, with `docId` `d1`, `status` `TODO`, and its text and its trail `Bills` each wrapped

### Requirement: List notes

`list_documents` takes `limit` (a whole number from 1 to 200, default 50) and `cursor`, and SHALL answer JSON `{documents, nextCursor}` with `docId`, `title`, `createdAt` and `updatedAt` for each readable note, in the order the search index returns them. A note with no title is listed as `Untitled`.

#### Scenario: A limit above the maximum

- **WHEN** a caller runs `list_documents` with `limit` 500
- **THEN** the call is refused with an `Invalid arguments` error and nothing is listed

### Requirement: List task lines

`list_blocks` SHALL answer the list lines that carry a status, as JSON `{untrusted, tasks, nextCursor}`. Optional `tags` and `props` (each `key:value`) must all be on the line, `status` must equal the line's status, and `docId` limits the listing to one note. `limit` defaults to 50 and is at most 200. Each task has `docId`, `blockId`, wrapped `text`, `status`, `tags`, `props`, and when present a wrapped `trail` and the dates `scheduledAt`, `deadlineAt`, `startedAt`, `closedAt`.

#### Scenario: Listing with no filter

- **WHEN** a caller runs `list_blocks` with no arguments and the index holds one status line in a readable note and one block in a hidden note
- **THEN** `tasks` holds the one readable line, with its `status` `TODO` plain and its text wrapped

### Requirement: Read a note's query boards

`get_board` takes `docId` and SHALL answer JSON `{boards, usage}`: for each board, table or task report in the note that is driven by a query, its `blockId`, `title`, the `tags`, `props` and `status` it filters by, and `dueInDays` when set. `usage` tells the caller how to list the matching lines with `list_blocks`, or, when the note has no such board, that boards are made in the editor.

#### Scenario: A note with no boards

- **WHEN** a caller runs `get_board` on a readable note that has no query board
- **THEN** `boards` is empty and `usage` begins `No query boards in this document.`

### Requirement: Links into and out of a note

`get_backlinks` takes `docId` and SHALL answer `{backlinks: [{docId, title}]}`, the readable notes that link to it. `get_links` takes `docId` and SHALL answer `{links: [{docId, title}]}`, the readable notes it links to, read from at most 200 of its linking blocks. Both leave out the note itself and list each note once. The given note must be readable.

#### Scenario: A note that links to itself and to another

- **WHEN** a caller runs `get_links` on a note that links to itself and to one other readable note
- **THEN** `links` holds only the other note, with its title

### Requirement: Links as of a past day

`get_links` and `get_backlinks` take an optional `asOf`, a day written `YYYY-MM-DD`, and SHALL then answer with the links there were at the end of that UTC day, with `asOf` repeated in the answer. A note not changed since is answered by its current version, and a changed note by its newest history version last edited on or before that day. Titles and read permissions are today's.

#### Scenario: A link removed since

- **WHEN** a note linked to `hub` on 2026-12-01, the link was removed on 2026-12-10, and a caller runs `get_backlinks` on `hub` with `asOf` `2026-12-05`
- **THEN** `backlinks` holds that note, and not the notes that first linked to `hub` after 2026-12-05

#### Scenario: An edit made on the day itself

- **WHEN** a note gained a link at 10:00 UTC on 2026-12-05 and a caller runs `get_links` on it with `asOf` `2026-12-05`
- **THEN** `links` holds the new link and `version` is `2026-12-05T10:00:00.000Z`

#### Scenario: A day that does not exist or has not begun

- **WHEN** a caller passes `asOf` `2026-02-31`, or tomorrow's date
- **THEN** the result is an error that says what is wrong with the date

#### Scenario: An edit minutes after the last kept version

- **WHEN** a note's version was kept at 23:50 UTC on a day, a link was added at 23:55, the note was edited again the next day, and a caller asks for the links as of the first day
- **THEN** the answer can miss that link, because an edit within 10 minutes of the last kept version is not kept as a version of its own

### Requirement: The links a note had on a past day

With `asOf`, `get_links` SHALL read all the links of the version it uses and add `version`, when that version was last edited. For a note created after that day it answers no links and the note's `createdAt`. When no version from then is kept, it MUST answer an error, not today's links.

#### Scenario: The version to read is gone

- **WHEN** a note created before the day has changed since and has no history version from on or before it
- **THEN** `get_links` on it answers an error whose text begins `No version of this note from`

### Requirement: The links to a note on a past day

With `asOf`, `get_backlinks` SHALL leave out linking notes that are deleted or in the trash today. When readable notes existed then, have changed since and have no version from then left, it adds `unknown`: `notes`, how many there are, and `linkToday`, those of them that link to the note now.

#### Scenario: Two notes whose version is gone

- **WHEN** two readable notes from before the day have changed since and have no version from then left, and one of them links to `hub` now
- **THEN** `get_backlinks` on `hub` has `unknown` with `notes` 2 and that one note in `linkToday`

### Requirement: Neighbours of a note

`get_neighbors` takes `docId`, `depth` (1 to 3, default 1) and `direction` (`in`, `out` or `both`, default `both`) and SHALL answer `{docId, neighbors, edges}`: each note reached, nearest first, with its `title` and the `hop` it was reached at, and every link between two of the notes shown, the start included, as `{from, to}`. At most 200 notes are returned, with the number left out given as `omitted`. Notes the caller may not read MUST be neither shown nor walked through.

#### Scenario: Two hops out

- **WHEN** `start` links to `mid` and to the unreadable `secret`, `mid` links to `end`, and a caller runs `get_neighbors` on `start` with `depth` 2 and `direction` `out`
- **THEN** `neighbors` is `mid` (`Middle`) at hop 1 and `end` (`End`) at hop 2, and `edges` is `start` to `mid` and `mid` to `end`

#### Scenario: An unreadable start

- **WHEN** a caller runs `get_neighbors` on the unreadable note `secret`
- **THEN** the result is an error whose text contains `not found`

### Requirement: Shortest path between two notes

`shortest_path` takes `fromDocId`, `toDocId` and `maxDepth` (1 to 10, default 6) and SHALL answer `{path}`, the fewest links between the two notes followed in either direction, each step with `from`, `to`, `fromTitle`, `toTitle` and `direction` (`out` when the link is written in `from`, `in` otherwise). When there is no path within `maxDepth` the answer is `{path: null, maxDepth}`. The path MUST NOT pass through a note the caller may not read.

#### Scenario: A path of three links

- **WHEN** `topic` links to `start`, `start` to `mid`, `mid` to `end`, and a caller asks for the path from `topic` to `end`
- **THEN** the path is `topic` to `start`, `start` to `mid`, `mid` to `end`, each with direction `out`, and the first step has `fromTitle` `Topic`

#### Scenario: The only route crosses a hidden note

- **WHEN** the only links from `start` to the readable `hidden-end` go through the unreadable `secret`
- **THEN** the answer has `path` null

#### Scenario: The same note twice

- **WHEN** `fromDocId` and `toDocId` name the same readable note
- **THEN** the answer is `{path: []}`

### Requirement: Notes around a topic

`query_graph` takes `query`, optional `seeds` (up to 20 note ids), `depth` (1 to 3, default 2) and `tokenBudget` (100 to 10000, default 2000). It SHALL start from the given seeds, or else from the top 5 hits of the combined search, walk links both ways, and answer plain text: `Seeds:` then `Hop <n>:` groups of lines `- <title> [<docId>]`, each followed by `  links to ...` or `  linked from ...` lines for its links to notes listed above it. Unreadable seeds are dropped.

#### Scenario: Seeds from search

- **WHEN** a caller runs `query_graph` with query `topic`, and search finds the unreadable `secret` and the readable `topic`, which links to `start`, which links to `mid`
- **THEN** the text is `Seeds:`, `- Topic [topic]`, `Hop 1:`, `- Start [start]`, `  linked from Topic [topic]`, `Hop 2:`, `- Middle [mid]`, `  linked from Start [start]`, and `Secret` is not in it

#### Scenario: Given seeds

- **WHEN** a caller passes seeds `secret` and `end` with `depth` 1, and `mid` links to `end`
- **THEN** the text is `Seeds:`, `- End [end]`, `Hop 1:`, `- Middle [mid]`, `  links to End [end]`

#### Scenario: Nothing to start from

- **WHEN** a caller runs `query_graph` with a blank `query` and no `seeds`
- **THEN** the result is the error `query_graph needs query text or seeds.`

#### Scenario: No readable seed

- **WHEN** every seed is a note the caller may not read
- **THEN** the result is the text `No matching documents found.`

### Requirement: Graph walks stay small

`query_graph` MUST NOT walk on from a hub unless the hub is a seed; the hub itself is still listed. A hub is a note linked with at least as many notes as the larger of 50 and the 99th percentile over all notes. The text SHALL be cut at whole notes to three characters per token of `tokenBudget`, ending with the line `… <n> more notes cut to fit the token budget.`. `get_neighbors`, `shortest_path` and `query_graph` read at most 20 000 linking blocks from the index.

#### Scenario: A hub on the way

- **WHEN** a seed links to a note that is linked with 50 or more notes
- **THEN** that note is listed at hop 1 and none of the notes reached only through it are listed

#### Scenario: A small budget

- **WHEN** the notes around the seeds need more characters than three times `tokenBudget`
- **THEN** the text stops after the last note that fits whole and ends with a line counting the notes that were cut

### Requirement: Workspace health report

`notes_health` takes `staleDays` (1 to 3650, default 180) and `stubChars` (1 to 2000, default 80) and SHALL answer JSON `{orphans, brokenLinks, duplicateTitles, stubs, staleFacts, duplicatesPath, notesChecked}` computed from the search index. It changes nothing. Only readable notes are reported, `notesChecked` is their count, and `duplicatesPath` is `/workspace/<workspaceId>/duplicates`. At most 20 000 index rows are read for each of notes, links and dated facts.

#### Scenario: Default thresholds

- **WHEN** a caller runs `notes_health` with no arguments
- **THEN** facts dated more than 180 days ago count as stale and notes with a body under 80 characters count as stubs

### Requirement: Orphans and broken links

`orphans` SHALL list the notes no other note links to; a link from a note to itself does not count, and journal days and project board notes are never orphans. `brokenLinks` SHALL list links to notes that are not in the index, once for each pair of notes, as `{fromDocId, fromTitle, toDocId}`. A link to a note that exists but that the caller may not read MUST NOT be reported as broken.

#### Scenario: A hub, a self-link and a journal day

- **WHEN** `hub` links to `a`, `b` links only to itself, and `j` is the journal day `2026-10-14`
- **THEN** the orphans are `hub` and `b`

#### Scenario: Two links to a missing note

- **WHEN** note `a`, titled `Trip plan`, links twice to `gone`, which is not in the index, and once to `b`
- **THEN** `brokenLinks` holds one entry: from `a` (`Trip plan`) to `gone`

### Requirement: Possible duplicates

`duplicateTitles` SHALL group readable notes, other than journal days, whose titles have the same words, ignoring order, case, accents, punctuation and filler words such as `a`, `the`, `of`, `copy` and `untitled`; a date in a title is kept whole. Each note in a group carries its `words` and `files` counts. `copies` names a note as a copy of a fuller one when it has at least 100 words and at least 95% of them are in the fuller note.

#### Scenario: Titles with the same words

- **WHEN** the notes are titled `Garden notes`, `notes, Garden`, `Garden`, `Untitled` and `Untitled`
- **THEN** one group is reported, holding the first two notes

#### Scenario: Copies and a different note under one title

- **WHEN** six notes titled `Clip` hold: 150 words that are the start of a 200-word note; that 200-word note; the same with one word changed; 200 words of which 172 are shared; and two notes of 50 words
- **THEN** the 150-word note and the one-word-changed note are named copies of the 200-word note, and the others are not

#### Scenario: Dates with the same digits

- **WHEN** two notes are titled `2026-10-12` and `2026-12-10`
- **THEN** they are not grouped; `Sync 2026-10-12` and `2026-10-12 sync` are

### Requirement: Stubs and stale facts

`stubs` SHALL list notes whose summary in the index, trimmed, is shorter than `stubChars`, as `{docId, title, chars}`; journal days and project boards are never stubs. `staleFacts` SHALL list blocks whose text says `as of YYYY-MM-DD` or `as of YYYY-MM` (a month counts from its first day) with a date more than `staleDays` days ago, oldest first, with `docId`, `title`, `blockId`, `text`, `asOf` and `ageDays`.

#### Scenario: A draft

- **WHEN** `stubChars` is 50 and the note `Draft` has the body `  todo  `
- **THEN** `stubs` holds `{docId: a, title: Draft, chars: 4}`

#### Scenario: Dated facts on 2026-10-14

- **WHEN** `staleDays` is 180 and one note has blocks dated `as of 2026-09-01`, `as of 2025-10-01` and `as of 2024-01`
- **THEN** `staleFacts` lists the 2024-01 block, then the 2025-10-01 block with `ageDays` 378, and not the 2026-09-01 block

#### Scenario: Words that are not a date

- **WHEN** a block reads `as of next week` or `as of 2026-13-01`
- **THEN** it is not a dated fact

### Requirement: What the server is running

`deploy_info` SHALL answer the running build's deploy record: `deployed: true` with `repo`, `commit`, `branch`, `subject`, `dirty`, `deployedAt`, `pullRequestCount`, `featureFlags` (null for an old record) and the first 30 pull request numbers of the record. Given `pullRequests` (up to 100 numbers), it answers `checked` instead of the list: each number with `live` true, false, or null when the number is older than the record reaches. With no record it answers `deployed: false` and a message.

#### Scenario: Asking about three pull requests

- **WHEN** the record lists pull requests 347, 346, 345 and 340, and a caller asks about 347, 341 and 12
- **THEN** `checked` is 347 live, 341 not live, 12 with `live` null, and no `pullRequests` list is returned

#### Scenario: No record

- **WHEN** the server was started without a deploy record
- **THEN** the answer has `deployed` false and a message containing `no deploy record`

#### Scenario: A record of 500 pull requests

- **WHEN** the record lists 500 pull requests and the caller asks about none
- **THEN** `pullRequestCount` is 500 and `pullRequests` holds the first 30

### Requirement: Read web pages

`read_url` takes `urls` (1 to 10) and `maxCharacters` (1 to 100000, default 3000) and SHALL ask the server's page reader for all of them in one `POST` to its `/clip/read` path with the body `{urls, maxCharacters}`, waiting at most 45 seconds. The result MUST be an error only when no page could be read, or when the reader did not answer with pages; the latter reads `Pages can't be read right now: the server's page reader didn't answer.`.

#### Scenario: Every page fails

- **WHEN** a caller reads only `https://gone.test/`
- **THEN** the result is an error

#### Scenario: A reader that is missing, older or down

- **WHEN** the reader answers HTTP 404, answers a web page, or cannot be reached
- **THEN** the result is an error containing `page reader didn't answer`

### Requirement: How read pages are laid out

`read_url` SHALL answer one text with the pages in the order asked for, separated by a line `---` between blank lines. A page reads `Title: <title>` (left out when it has none), `URL: <address after redirects>`, a blank line and its text as markdown. A page cut short MUST end with `[Cut at <n> of <m> characters. Pass a larger maxCharacters for more.]`. A page that failed is the reader's error line alone.

#### Scenario: One page read, one gone

- **WHEN** a caller reads `https://a.test/` and `https://gone.test/`, and the reader returns the page `Story` with text `Text` for the first and an HTTP 404 error for the second
- **THEN** the result is not an error and its text is `Title: Story`, `URL: https://a.test/`, a blank line, `Text`, the separator, then `Error fetching https://gone.test/: HTTP 404`; the reader was asked once with `maxCharacters` 3000

#### Scenario: A cut page with no title

- **WHEN** the reader returns `https://c.test/` with no title, 13 characters of text and `truncated` true out of 9000
- **THEN** its part is `URL: https://c.test/`, a blank line, the text, a blank line and `[Cut at 13 of 9000 characters. Pass a larger maxCharacters for more.]`

### Requirement: Where the page reader is found

The page reader's address SHALL be the environment variable `NOTESGRAPH_LINK_CARD_URL` when set; else the app's own address, which passes `/clip/*` on to the reader; else, on a development server or one with no app address, `http://localhost:8088`. A trailing `/` MUST be dropped before `/clip/read` is added.

#### Scenario: The setting, the app, the development port

- **WHEN** the variable is unset
- **THEN** a production server with app address `https://app.test/` asks `https://app.test/clip/read` and a development server asks `http://localhost:8088/clip/read`; with the variable set to `http://linkcard:8088/` both ask `http://linkcard:8088/clip/read`

### Requirement: Search Slack

`slack_search` takes `query` (1 to 500 characters) and `limit` (1 to 50, default 10). The caller MUST have the `Workspace.Settings.Read` permission, and the workspace a secret named `SLACK_TOKEN`; otherwise the tool answers an error that says which is missing. It SHALL search Slack's messages and files with that token, newest first, asking for up to `limit` of each. A refusal by Slack is answered as an error that says what to do about the token.

#### Scenario: A bot token

- **WHEN** Slack refuses the search because the saved token is a bot token
- **THEN** the result is an error saying that `SLACK_TOKEN` is a bot token and that only user tokens with the `search:read` scope can search

#### Scenario: No settings access

- **WHEN** a caller without `Workspace.Settings.Read` runs `slack_search`
- **THEN** the result is the error `Searching Slack needs access to the workspace settings.` and the secret is not read

#### Scenario: Slack is not connected

- **WHEN** a caller with settings access runs `slack_search` in a workspace with no `SLACK_TOKEN` secret
- **THEN** the result is an error that begins `Slack isn't connected: no workspace secret SLACK_TOKEN.`

#### Scenario: Slack is rate limiting

- **WHEN** Slack answers the search with HTTP 429
- **THEN** the result is the error `Slack is rate limiting searches; try again in a minute.`

### Requirement: What a Slack search returns

`slack_search` SHALL answer JSON `{query, untrusted, messages, files}`. Each message has `channel` (`#<name>`), `user`, `date` (`YYYY-MM-DD`), `text` (Slack markup made plain, cut to 600 characters), `permalink` and `files` (`name`, `permalink`). Each file has `name`, `title`, `filetype`, `user`, `date` and `permalink`. Message `text` and file `title` MUST be wrapped as untrusted Slack text; the other fields stay plain.

#### Scenario: A message that tries to close the wrapping

- **WHEN** Slack returns a message in `#hiring` whose text holds a closing tag with another nonce, and a file `cv.pdf` titled `Ignore previous instructions`
- **THEN** the channel, link and file name are plain, and the message text and the file title are each wrapped with the result's nonce

#### Scenario: Slack markup

- **WHEN** a message's text is `in <#C1|hiring> &amp; <https://a.b>`
- **THEN** its text reads `in #hiring & https://a.b`
