# search-index-and-embeddings Specification

## Purpose
The server keeps two indexes of a workspace's notes. The keyword index is a `doc` table and a `block` table in a search engine (Manticore Search or Elasticsearch), filled by queue jobs as notes change and read through three GraphQL fields and by other server features. The semantic index is one vector per chunk of each note in Postgres, made by an embedding model: a hosted one, or an open model served beside the server (the embedding sidecar) behind an OpenAI-compatible endpoint. This spec covers how both are filled, kept current, checked and queried at that level.

## Requirements

### Requirement: The keyword index is turned on and pointed at a search engine by config

The keyword index SHALL be off unless the config `indexer.enabled` is true (env `NOTESGRAPH_INDEXER_ENABLED`). `indexer.provider.type` SHALL choose `manticoresearch` (default) or `elasticsearch`, and `indexer.provider.endpoint` its base URL (default `http://localhost:9308`). While it is on, the server SHALL report the server feature `indexer`. With it off, every index event and job below SHALL do nothing, and a search SHALL fail with status 404 "Search provider not found."

#### Scenario: the index is off

- **WHEN** `indexer.enabled` is false and a workspace's root snapshot is updated
- **THEN** no `indexer.indexWorkspace` job is queued

### Requirement: The search engine's settings can come from the environment

The environment variables `NOTESGRAPH_INDEXER_SEARCH_PROVIDER`, `NOTESGRAPH_INDEXER_SEARCH_ENDPOINT`, `NOTESGRAPH_INDEXER_SEARCH_API_KEY`, `NOTESGRAPH_INDEXER_SEARCH_USERNAME` and `NOTESGRAPH_INDEXER_SEARCH_PASSWORD` SHALL set `indexer.provider.type`, `endpoint`, `apiKey`, `username` and `password`. An endpoint that is not empty MUST be a URL, and a type MUST be one of the two engines.

#### Scenario: an endpoint that is not a URL

- **WHEN** `indexer.provider.endpoint` is set to `not a url`
- **THEN** the value fails the config's validation

### Requirement: Requests to the search engine are authenticated and bounded

Requests to the search engine SHALL carry `Authorization: ApiKey <key>` when `indexer.provider.apiKey` is set, else HTTP basic auth with `indexer.provider.username` and `password` when a password is set, else no authorization. Each request SHALL be given up after 30 seconds, SHALL NOT follow redirects, and SHALL refuse an answer over 50 MiB.

#### Scenario: an API key and a password are both set

- **WHEN** `indexer.provider.apiKey` and `indexer.provider.password` are both set and a search is sent
- **THEN** the request carries `Authorization: ApiKey <key>` and no basic auth

### Requirement: An error answer from the search engine fails the request

An answer with status 500 or above SHALL fail as status 500 "An internal error occurred." An answer with status 400 to 499 SHALL fail as status 400 "Invalid request argument to search provider: <reason>", with the engine's own reason. A 409 answer to an Elasticsearch delete SHALL be ignored. A table statement that Manticore Search does not answer OK SHALL fail as the internal error.

#### Scenario: the engine rejects a query

- **WHEN** Elasticsearch answers a search with status 400 and a reason
- **THEN** the search fails with an invalid-input error that carries that reason

### Requirement: The index holds one row per note and one per block

The `doc` table SHALL hold, per note, its workspace id, note id, title, summary, the users who created and last updated it, and the times. The `block` table SHALL hold, per block, its workspace, note and block ids, text content, flavour, parent block and flavour, the files and notes it refers to, extra data as JSON, its tags and properties, its to-do and status fields with their dates, and the note's authors and times.

#### Scenario: a note with a title and two blocks

- **WHEN** a note with a title and two blocks is indexed
- **THEN** the `doc` table has one row for it and the `block` table one row per block, each naming the workspace and the note

### Requirement: A linking block's row names the headings it is under

The extra data of a block that links to notes SHALL hold `headings`, the titles of the headings it is under from the top-level one down, and `headingBlockId`, the block id of the last of them. Only headings directly in a note block count. A section runs to the next heading of the same or a higher level, also across note blocks, and a heading is under itself. A block before the first heading or outside every note block, and a block without links, SHALL have neither.

#### Scenario: a link two headings deep

- **WHEN** a linking block is under `notes graph`, a level 3 heading under the level 1 heading `Work`
- **THEN** its extra data has `headings` `["Work", "notes graph"]` and the block id of `notes graph`

#### Scenario: the next heading of the same level

- **WHEN** a linking block follows two level 2 headings, `Kitchen` and then `Garden`
- **THEN** its `headings` name `Garden` and not `Kitchen`

### Requirement: A linking block's row holds the types of its links

A link written after a key and two colons, as in `depends-on:: [[Note]]`, has a type: the key in lowercase with hyphens between its words. The block's extra data SHALL hold `linkTypes`, the types by the id of the note linked to. The type also covers the links that follow with only commas, `&` or "and" between them.

#### Scenario: a typed list of links

- **WHEN** a block reads `Depends on:: [[A]], [[B]] and not [[C]]`
- **THEN** its `linkTypes` has `["depends-on"]` for A and for B, and nothing for C

### Requirement: A key that cannot be told from the sentence gives no type

The key of a link's type SHALL be one word joined by hyphens or underscores, or up to 3 words that start at the start of the line or after punctuation or a hashtag. When it is unclear where the key starts, the link SHALL have no type.

#### Scenario: a sentence that runs into a key

- **WHEN** a block reads `Fix the login page blocked by:: [[A]]`
- **THEN** its row has no `linkTypes`

### Requirement: Chinese, Japanese and Korean text can be searched

Titles and block content in Chinese SHALL be findable by a word of the text, and content in Korean and in Japanese kana by a single character of it, on both search engines.

#### Scenario: Chinese, Korean and Japanese text

- **WHEN** on Manticore Search notes hold a Chinese title containing "笔记", Korean content containing "쥐" and Japanese content containing "へ", and each is searched for
- **THEN** each search finds at least one row

### Requirement: A changed note is queued for indexing

On the event `doc.updated` the server SHALL queue the job `indexer.indexDoc` for the note with the job id `indexDoc/<workspace>/<doc>`, so that changes waiting for the same note are one job. On `doc.snapshot.updated` for a workspace's root document it SHALL queue `indexer.indexWorkspace` with the job id `indexWorkspace/<workspace>`; for any other document it SHALL queue nothing.

#### Scenario: the root snapshot is updated

- **WHEN** `doc.snapshot.updated` arrives with the document id equal to the workspace id
- **THEN** one `indexer.indexWorkspace` job is queued for that workspace

#### Scenario: another document's snapshot is updated

- **WHEN** `doc.snapshot.updated` arrives for a note
- **THEN** no `indexer.indexWorkspace` job is queued

### Requirement: Indexing a note replaces its rows

The `indexer.indexDoc` job SHALL write the note's `doc` row, delete the note's `block` rows, and write a row for each block as the note stands now, at most 1,000 rows per request to the engine. It SHALL then queue `copilot.embedding.updateDoc` for the note. A note with no snapshot, or one of 2 bytes or fewer, SHALL be skipped. A failure while reading the note or writing its rows SHALL be logged as a warning, and the job SHALL end without an error, so it is not tried again.

#### Scenario: a note is indexed

- **WHEN** the job runs for a note with a title and blocks
- **THEN** the index holds the note's row and one row per block, and an embedding update is queued for the note

#### Scenario: the engine refuses the rows

- **WHEN** the search engine answers the write of the note's rows with an error
- **THEN** a warning is logged, the job ends as done, and no embedding update is queued

### Requirement: A note that was deleted or trashed is removed from the index

The `indexer.deleteDoc` job SHALL remove the note's `doc` row and all its `block` rows, and queue `copilot.session.deleteDoc` and `copilot.embedding.deleteDoc` for it. When it runs it SHALL drop a waiting `indexer.indexDoc` job for the same note, and `indexer.indexDoc` SHALL drop a waiting `indexer.deleteDoc` job for the same note.

#### Scenario: a note is deleted from the index

- **WHEN** the job runs for an indexed note
- **THEN** searches no longer find the note or its blocks

### Requirement: Indexing a workspace brings the index in line with its note list

The `indexer.indexWorkspace` job SHALL compare the workspace's live notes (those in its root document and not in the trash) with the note ids in the index. It SHALL queue `indexer.deleteDoc` for each indexed note that is not a live note, and `indexer.indexDoc` for each live note missing from the index, or for every live note when the workspace was never indexed. It SHALL then mark the workspace as indexed. A workspace with no row or no root snapshot SHALL be skipped.

#### Scenario: a workspace never indexed

- **WHEN** the job runs for a workspace whose root document lists the note `5nS9BSp3Px`
- **THEN** an `indexer.indexDoc` job is queued for that note, no delete job is queued, and the workspace is marked indexed

#### Scenario: the note is already indexed

- **WHEN** the index already holds `5nS9BSp3Px` and the workspace is marked indexed
- **THEN** no `indexer.indexDoc` job is queued

#### Scenario: the index holds notes the workspace does not

- **WHEN** the index holds `mock-doc-id1` and `mock-doc-id2`, which are not live notes of the workspace
- **THEN** two `indexer.deleteDoc` jobs are queued

### Requirement: Workspaces not yet indexed are picked up in the background

Every 30 seconds the server SHALL queue one `indexer.autoIndexWorkspaces` job (a single job id, delayed 30 seconds). The job SHALL walk the workspaces in batches of `indexer.autoIndex.batchSize` (default 10, at most 1,000), queue `indexer.indexWorkspace` for each one not yet indexed whose root snapshot was updated in the last 180 days, and repeat from where it stopped.

#### Scenario: a workspace with a recent snapshot

- **WHEN** the job reaches an unindexed workspace that has a root snapshot
- **THEN** an `indexer.indexWorkspace` job is queued for it and the job asks to be repeated

#### Scenario: a workspace idle for over 180 days

- **WHEN** the workspace's root snapshot was last updated 180 days and 1 millisecond ago
- **THEN** no `indexer.indexWorkspace` job is queued for it

#### Scenario: a workspace with no snapshot

- **WHEN** the workspace has no root snapshot
- **THEN** no `indexer.indexWorkspace` job is queued for it

### Requirement: A deleted user's workspaces leave the index

On the event `user.deleted` the server SHALL queue an `indexer.deleteWorkspace` job for each workspace the user owned. The job SHALL remove every `doc` and `block` row of that workspace, and drop a waiting `indexer.indexWorkspace` job for it.

#### Scenario: a user with one workspace is deleted

- **WHEN** `user.deleted` arrives naming one owned workspace
- **THEN** one `indexer.deleteWorkspace` job is queued, and after it runs the index has no rows of that workspace

### Requirement: A search is a small query language over one table

A search SHALL name a table (`doc` or `block`), a query and the fields to return. A query SHALL be one of `match` (a field and a value), `boolean` (`must`, `should` or `must_not` over sub-queries), `exists` (a field), `all`, or `boost` (a query and a number). A `match` SHALL be full-text on a block's `content` and a note's `title`, and exact on any other field. A query missing a required part SHALL be refused as invalid input, saying which.

#### Scenario: a match on content and on an id

- **WHEN** a query matches `content` to a word and `docId` to an id
- **THEN** the first is sent to the engine as a full-text match and the second as an exact term

#### Scenario: a boost with no number

- **WHEN** a `boost` query has no `boost` value
- **THEN** the search fails with "Invalid indexer input: "boost" is required in boost query"

### Requirement: A search page is at most 10,000 rows

Results SHALL be ordered by score, then last updated first, and paged by `limit` with `skip` or with the `cursor` the last page returned. A search or aggregation whose `limit` is over 10,000 SHALL be refused with "Invalid indexer input: limit must be less than 10000".

#### Scenario: a limit of 10,001

- **WHEN** a search asks for 10,001 rows
- **THEN** it fails with that message

### Requirement: Results can be grouped by note or by flavour

An aggregation SHALL group matching rows by `docId` or `flavour`, best group first, and return for each group its key, its count and its top rows with the fields and highlights asked for. On Elasticsearch `limit` SHALL bound the groups, and a count is all of the group's matches. On Manticore Search the groups SHALL be made from one page of matching rows, so `limit` bounds the rows read and a count is the group's rows on that page.

#### Scenario: two notes that match

- **WHEN** blocks of two notes match "hello world" and the search is grouped by `docId`
- **THEN** two groups come back, each keyed by a note id and holding that note's best rows

### Requirement: Only the note and the flavour can be grouped by

An aggregation whose grouping field is not `docId` or `flavour` SHALL be refused with status 400 "Invalid indexer input: aggregate field "<field>" is not allowed".

#### Scenario: grouping by another field

- **WHEN** an aggregation groups by `workspaceId`
- **THEN** it fails saying the field is not allowed

### Requirement: The workspace GraphQL type offers search and aggregate

The GraphQL workspace type SHALL have the fields `search(input)` and `aggregate(input)`. Both SHALL require `Workspace.Read`, and SHALL add the workspace's id to the query so that no other workspace's rows can be returned. In a workspace on a team plan they SHALL also limit the query to the notes the caller may read, and answer an empty result when there are none. `search` SHALL answer `{nodes, pagination: {count, hasMore, nextCursor}}` and `aggregate` `{buckets, pagination}`.

#### Scenario: a team member who can read no note

- **WHEN** a member of a team-plan workspace who may read none of its notes searches it
- **THEN** the answer has no nodes, a count of 0 and `hasMore: false`, and the engine is not asked

#### Scenario: a page that holds every match

- **WHEN** a search matches 3 rows and all 3 are on the page
- **THEN** `hasMore` is true, as it is whenever the page holds a row

### Requirement: Notes can be searched by keyword

The GraphQL field `searchDocs(input: {keyword, limit})` on the workspace type, and the same search used inside the server, SHALL return the notes with a block whose content matches the keyword, best first, up to 20 unless `limit` says otherwise. A match in a note's title block SHALL be boosted by 1.5. In a workspace on a team plan the field SHALL search only the notes the caller may read.

#### Scenario: four notes that say "hello world"

- **WHEN** four notes of a workspace hold the blocks "hello world", "hello world 2", "hello world 3" and "hello world 4", and the workspace is searched for "hello"
- **THEN** four results come back, one per note

#### Scenario: a list of notes to search within

- **WHEN** the search is limited to a list of note ids
- **THEN** only notes in the list come back, and an empty list answers nothing without asking the engine

### Requirement: A keyword search result names the note and shows the match

Each keyword search result SHALL carry the note id, the best matching block's id, the note's title, that block's text with the match between `<b>` and `</b>`, the created and updated times, and the two authors' public profiles. The title SHALL be the block's text when the block is the note's title block, else the note's stored title, else an empty string.

#### Scenario: a match in a title block

- **WHEN** the best block for "hello" is a note's title block "hello world"
- **THEN** the result's title is "hello world" and its highlight is "<b>hello</b> world"

#### Scenario: a note with no stored title

- **WHEN** the best block is a text block "hello world 4" of a note that has no stored title
- **THEN** the result's title is an empty string and its highlight is "<b>hello</b> world 4"

### Requirement: The index tables are created and rebuilt by data migrations

A data migration SHALL create the `doc` and `block` tables in the configured engine, and do nothing when no engine is configured. Later migrations SHALL rebuild them on Manticore Search: drop and create both tables again, mark every workspace as not indexed, and queue `indexer.indexWorkspace` for each. On Elasticsearch a rebuild SHALL do nothing.

#### Scenario: a rebuild with two indexed workspaces

- **WHEN** the Manticore tables are rebuilt while two workspaces are marked indexed
- **THEN** both are marked not indexed and an `indexer.indexWorkspace` job is queued for each

### Requirement: Notes are indexed again for the headings and types of links

The data migration that brings headings and types to the links already indexed SHALL keep the tables and their rows, mark every workspace as not indexed, and queue `indexer.indexWorkspace` for each with a delay of 10 minutes, so that the new server takes the jobs and not the one it replaces.

#### Scenario: links already in the index

- **WHEN** the migration for headings and types runs with 150 workspaces
- **THEN** one `indexer.indexWorkspace` job per workspace is queued with a delay of 10 minutes, and no table is dropped

### Requirement: Embeddings need a vector-capable database

The server SHALL embed only when its database has both vector tables, `ai_workspace_embeddings` and `ai_context_embeddings`, checked at start and whenever the config changes. Without them no job that embeds a note, a file or a blob SHALL be queued, and the embedding progress query SHALL answer `{total: 0, embedded: 0}`. Every stored vector SHALL have 1,024 dimensions.

#### Scenario: no vector tables

- **WHEN** the database lacks the vector tables and a note changes
- **THEN** no `copilot.embedding.docs` job is queued

### Requirement: An OpenAI-compatible endpoint can serve the embeddings

When the config `copilot.embedding.url` (env `NOTESGRAPH_EMBEDDING_URL`) is set, the server SHALL get embeddings from that endpoint with the model named in `copilot.embedding.model` (env `NOTESGRAPH_EMBEDDING_MODEL`, default `qwen3-embedding:0.6b`), in place of the hosted default model `gemini-embedding-001`. It SHALL send `POST <url>/embeddings` with `{model, input}`, at most 4 inputs per request, and return the vectors in the order of the inputs, by each answer's `index`.

#### Scenario: twenty chunks

- **WHEN** 20 texts are embedded through an endpoint that answers out of order
- **THEN** 5 requests of 4 inputs each go to `<url>/embeddings` with the configured model, and the 20 vectors come back in input order

### Requirement: One request at a time goes to the endpoint

The server SHALL have at most one request to the OpenAI-compatible endpoint in flight, however many jobs ask; the others SHALL wait their turn in the server. Each request SHALL be given up 5 minutes after it is sent, not counting its wait. Embedding a set of chunks that fails SHALL be tried again, up to 3 tries in all, with either kind of model.

#### Scenario: ten jobs at once

- **WHEN** 10 jobs ask for embeddings at the same moment
- **THEN** the endpoint never sees more than 1 request at a time

#### Scenario: a first try that fails

- **WHEN** the first request for a chunk fails and the second succeeds
- **THEN** the chunk's embedding is returned after 2 requests

### Requirement: A wrong answer from the endpoint fails with what to change

A response that is not OK SHALL fail with "HTTP <status>: <first 200 characters of the body>". A response with another number of vectors than inputs SHALL fail with "Expected <n> embeddings, got <m>". A vector that is not 1,024 long SHALL fail with "Expected 1024 dimensions, got <n>; pick a model that outputs 1024".

#### Scenario: a model with 768 dimensions

- **WHEN** the endpoint answers with vectors of 768 numbers
- **THEN** the call fails with a message matching "Expected 1024 dimensions, got 768"

#### Scenario: an unknown model

- **WHEN** the endpoint answers 404 with the body "model not found"
- **THEN** the call fails with "HTTP 404: model not found"

### Requirement: Search queries get the prefix their model expects

For a model whose name contains `mxbai-embed`, a search query SHALL be embedded with "Represent this sentence for searching relevant passages: " put before it. Passages being indexed SHALL be sent as they are, and other models get no prefix.

#### Scenario: an mxbai query and a passage

- **WHEN** the model is `mixedbread-ai/mxbai-embed-large-v1`, the query "rtx 5090 deals" is embedded, and then the passage "a passage"
- **THEN** the first input sent is "Represent this sentence for searching relevant passages: rtx 5090 deals" and the second is "a passage"

### Requirement: A model that cannot serve is found by a probe, and embedding pauses

Before a model's first use the server SHALL embed the text "NotesGraph embedding check" once, waiting at most 60 seconds. When there is no answer, or the vector is not 1,024 long, embedding SHALL pause: no note is tried, the log says "Embedding paused: <reason>" once, and the reason is stored in the cache under `copilot:embedding:pause`, where every server process reads it.

#### Scenario: a model of the wrong size

- **WHEN** the model `snowflake-arctic-embed-m` answers the probe with 768 numbers and three notes are queued
- **THEN** one request is made, no note is tried, and the reason is stored once

#### Scenario: a model that answers with 2 numbers and no error

- **WHEN** the model `short-model` answers the probe with a vector of 2 numbers and two notes are queued
- **THEN** one request is made, no note is tried, and the stored reason holds "got 2"

### Requirement: The pause reason names the model and not the endpoint

The reason SHALL be `<model>: <what was wrong>` when the model's answer was wrong (a vector size, an HTTP status, a count of vectors), and `<model> didn't answer the embedding check` for a network failure or a timeout, whose details go to the server log only. It SHALL NOT hold the endpoint's address.

#### Scenario: a model of the wrong size

- **WHEN** the model `snowflake-arctic-embed-m` at an `http://` endpoint answers the probe with 768 numbers
- **THEN** the stored reason names the model, 1024 and 768, and does not hold "http://"

#### Scenario: an endpoint that refuses the connection

- **WHEN** the probe of the model `mxbai` fails with a network error that names an address
- **THEN** the stored reason names `mxbai` and does not hold the address

### Requirement: A paused model is checked again and embedding resumes

While paused, the server SHALL probe again the next time there is work once 60 seconds have passed since the last probe, and not before. When the probe passes it SHALL log "Embedding resumed: the model passed its check", clear the stored reason, and embed the waiting work.

#### Scenario: the sidecar finishes loading

- **WHEN** the endpoint starts answering, a note is queued 1 millisecond before the 60 seconds are up, and two more are queued after
- **THEN** the first is not tried and no probe is made; then one probe is made, the two notes are embedded and the stored reason is gone

### Requirement: A provider that goes missing mid-run pauses embedding

When embedding a note fails because no provider is available for the model, the server SHALL pause as after a failed probe, with the reason "No copilot provider available: <model>", so that the notes behind it are skipped and not each tried and failed.

#### Scenario: no provider for the hosted model

- **WHEN** several notes are queued and the first fails with "No copilot provider available"
- **THEN** only the first note is tried, and the stored reason matches that message

### Requirement: A changed note is queued for embedding

`copilot.embedding.updateDoc`, queued after a note is indexed, SHALL queue the job `copilot.embedding.docs` for the note at priority 2. The event `workspace.doc.embedding` SHALL queue it at priority 1, first removing a job for the same note that has waited over 5 minutes. A note SHALL have one job id, `workspace:embedding:<workspace>:<doc>`, so that requests for a note already waiting are one job.

#### Scenario: a note is indexed

- **WHEN** `copilot.embedding.updateDoc` runs for a note
- **THEN** one `copilot.embedding.docs` job with the note's job id is queued at priority 2

### Requirement: Opening a workspace queues its notes that need embedding

On the event `workspace.embedding`, emitted when a client joins a workspace over sync and when a workspace is updated, the server SHALL queue the workspace's notes that need embedding if its document embedding is on, and stop its running embedding if it is off. A note needs embedding when it has none, one cut short, or one made by another model. Ignored notes, settings documents, ids containing `$`, and deleted or trashed notes SHALL be left out. While paused nothing SHALL be queued.

#### Scenario: a client opens a workspace after the model changed

- **WHEN** a client joins a workspace whose notes were embedded by another model
- **THEN** a `copilot.embedding.docs` job is queued for each of those notes

#### Scenario: paused

- **WHEN** embedding is paused and a client joins a workspace
- **THEN** no note is queued

### Requirement: A note is embedded again only when it has to be

The `copilot.embedding.docs` job SHALL embed a note when it has no embedding; when it changed after its last embedding and that embedding is over 10 minutes old; or when a chunk of it was made by another model. A note whose text, ignoring whitespace, equals what the current model already embedded SHALL be skipped. The workspace's root document and ids containing `$` SHALL be skipped. Any other error SHALL be logged and the job dropped.

#### Scenario: the model changes

- **WHEN** a note of two lines embedded by `mxbai` is embedded with `arctic`, and then with `arctic` again
- **THEN** both chunks are embedded again by `arctic`, and the third run embeds nothing

### Requirement: A note is embedded chunk by chunk, each saved as it is done

A note's text SHALL be split into chunks of at most 1,000 characters, at line breaks where possible, else at sentence ends, else at spaces, else anywhere. Each chunk SHALL be embedded with a header of the note's title, created and updated dates and authors, one chunk per call, and saved before the next. A chunk the current model already saved with the same content SHALL be skipped, so a run cut short resumes. Chunks the note no longer has SHALL be removed at the end.

#### Scenario: a re-embedding cut short

- **WHEN** a model change got through the first of a note's two chunks before stopping, and the job runs again
- **THEN** only the second chunk, ending "second line", is embedded

#### Scenario: splitting

- **WHEN** "hello world" is split with a limit of 20, and a text of many lines with a limit of 100
- **THEN** the first stays one chunk; the second becomes several chunks of at most 100 characters that hold every line in order

### Requirement: An empty note gets a placeholder

A note with no text, or whose content cannot be read, SHALL be stored as embedded with a placeholder that carries the current model's name, so that it is not queued again.

#### Scenario: a note of spaces

- **WHEN** a note whose text is "   " is embedded by the model `arctic`
- **THEN** one placeholder is stored with the model `arctic`

### Requirement: Embeddings of notes that are gone are removed

`copilot.embedding.deleteDoc`, queued when a note leaves the keyword index, SHALL drop the note's waiting embedding job and replace the note's embeddings with an empty placeholder, so that semantic search no longer finds its text.

#### Scenario: a note removed from the index

- **WHEN** the job runs for a note with three embedded chunks
- **THEN** the note is left with one empty placeholder and no chunk of its text

### Requirement: Embeddings of deleted and trashed notes are cleaned up daily

Once a day, at midnight, a job SHALL walk the workspaces not checked in the last 24 hours, 100 at a time, and queue `copilot.embedding.cleanupTrashedDocEmbeddings` for each; a workspace update SHALL queue it too. That job SHALL replace with a placeholder the embeddings of every note that is not a live note of the workspace (deleted, or in the trash), and record the time of the check. For a workspace checked before whose root document has not changed in 30 days it SHALL only record the time.

#### Scenario: a note moved to the trash

- **WHEN** a note with embeddings is in the trash and the cleanup runs for its workspace
- **THEN** semantic search no longer finds its chunks

### Requirement: Files and blobs are embedded by their own jobs

The jobs `copilot.embedding.files` and `copilot.embedding.blobs` SHALL read the file, embed it in chunks, save them, and emit `workspace.file.embed.finished` or `workspace.blob.embed.finished` with the number of chunks. On an error they SHALL emit the matching `…embed.failed` event with the error's message and fail the job. While paused they SHALL only emit the failed event, with the pause reason. The blob events SHALL be emitted only for a job that names a chat context.

#### Scenario: paused

- **WHEN** embedding is paused and a file job runs
- **THEN** `workspace.file.embed.failed` is emitted with the pause reason and the file is not read

### Requirement: A note embedded for a chat context reports its outcome

A `copilot.embedding.docs` job that names a chat context SHALL emit `workspace.doc.embed.finished` with the context and the note when the note is embedded, needs no embedding or gets a placeholder, and `workspace.doc.embed.failed` when the embedding throws or embedding is paused. A job that names no context SHALL emit neither.

#### Scenario: paused

- **WHEN** embedding is paused and a job for a note of a chat context runs
- **THEN** `workspace.doc.embed.failed` is emitted with that context and note, and the note is not read

### Requirement: Without a rerank model, far matches are cut off

With the OpenAI-compatible endpoint, semantic matches SHALL be ranked by vector distance alone: duplicates of one target's chunk removed, nearest first, keeping only chunks within 0.15 of the nearest distance and no farther than 0.75, then the number asked for. Chunks with no distance SHALL be kept only when no chunk has one.

#### Scenario: near and far matches

- **WHEN** the distances are 0.3, 0.44 and 0.46, and one chunk has none
- **THEN** the chunks at 0.3 and 0.44 are kept

#### Scenario: nothing close enough

- **WHEN** the distances are 0.7 and 0.8, or only 0.9
- **THEN** the chunk at 0.7 is kept, or nothing

#### Scenario: five matches, two wanted

- **WHEN** the matches are `b` at 0.5, `a` at 0.35 twice, `c` at 0.45 and `d` at 0.6, and 2 are asked for
- **THEN** the answer is `a` then `c`

### Requirement: With the hosted model, matches are reranked by a model

With the hosted default (no `copilot.embedding.url`), semantic matches SHALL have duplicates of one target's chunk removed and be scored by the rerank model `gpt-4o-mini`. A chunk's score SHALL be the greater of the model's score and 1 minus its vector distance, and a chunk SHALL be kept only when its score is over 0.5, best first, up to the number asked for. When the rerank fails or answers for another number of chunks, the matches SHALL be ordered by vector distance with no cutoff.

#### Scenario: the rerank call fails

- **WHEN** the rerank model cannot be reached
- **THEN** the matches come back nearest first

#### Scenario: a near chunk the model scores low

- **WHEN** a chunk at distance 0.3 gets the score 0.1 from the rerank model
- **THEN** its score is 0.7 and it is kept

### Requirement: Embedding progress and the pause reason can be watched

The live query `workspace.embedding.progress.get` SHALL require `Workspace.Copilot` and answer `{total, embedded}` over the workspace's notes and workspace files, counting a note as embedded only when the current model made all its embeddings, plus `pausedReason` while embedding is paused. The topic `workspace.embedding.progress.changed` SHALL be published to the workspace when the embedding of a file, or of a note or blob of a chat context, finishes or fails.

#### Scenario: paused

- **WHEN** the cache holds a pause reason and a member asks for the progress
- **THEN** the answer holds `pausedReason` with that reason

### Requirement: The workspace's embedding settings show progress and a pause

The embedding progress in the workspace settings SHALL show the count of embedded notes over the total with a progress bar. While the server reports a pause reason it SHALL read as paused and show, under the bar, that the embedding model isn't working, followed by the reason as the server gave it.

#### Scenario: a paused job

- **WHEN** the status is 2 of 5 embedded with the reason "snowflake-arctic-embed-m: Expected 1024 dimensions, got 768; pick a model that outputs 1024"
- **THEN** the title reads "Paused", the count reads "2/5", and the text under the bar holds the reason

#### Scenario: a running job

- **WHEN** the status is 2 of 5 embedded with no reason
- **THEN** it reads as syncing and shows no pause text
