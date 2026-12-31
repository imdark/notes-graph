# notes-api Specification

## Purpose
The routes under `/api/notes` are the HTTP API that clients outside the editor use on a person's notes: the notes command line, the Android widgets, automations, and the Discover page. A caller signs in with the app's session or an access token, and every route checks that person's permission on the workspace or note it touches. The routes find, read, create, change, file, link and trash notes, add blocks under one block, and keep the Discover page's per-user lists and its web search.

## Requirements

### Requirement: Every route needs a signed-in caller with permission

Every route under `/api/notes` SHALL require a signed-in caller: the app's session, or an access token sent as `Authorization: Bearer <token>`. Without one the answer SHALL be 401 "You must sign in first to access this resource." The workspace and note routes SHALL then check the caller's permission on the workspace or note in the path, and answer 403 when it is missing.

#### Scenario: no sign-in

- **WHEN** `GET /api/notes/session` is called with no session and no token
- **THEN** the answer is 401

#### Scenario: a note the caller may not read

- **WHEN** a signed-in caller without `Doc.Read` on a note asks for its Markdown
- **THEN** the answer is 403 and no content is sent

### Requirement: The session route names the caller and their workspaces

`GET /api/notes/session` SHALL answer `{user: {id, email, name}, workspaceIds}`: the caller, and the ids of the workspaces the caller belongs to. A client uses it to check a token and to learn which workspace ids it can use.

#### Scenario: a valid token

- **WHEN** a caller with a valid access token calls the route
- **THEN** the answer holds that user's id, email and name, and their workspace ids

### Requirement: Discover topics are kept per user

`GET /api/notes/discover/topics` SHALL answer `{topics, webTopics}` from the caller's settings: `topics` is null until a selection is saved, and `webTopics` is `[]` until one is. `PUT /api/notes/discover/topics` SHALL save `topics` and answer `{topics}` when the body has no `webTopics`. With `webTopics` it SHALL save that list, and `topics` too when the body has it, and answer the lists it saved.

#### Scenario: nothing saved yet

- **WHEN** a user who never saved topics reads them
- **THEN** the answer is `{topics: null, webTopics: []}`

#### Scenario: only the web topics are sent

- **WHEN** the body is `{webTopics: ["Rust"]}`
- **THEN** the web topics are saved, the user's `topics` are left as they were, and the answer is `{webTopics: ["Rust"]}`

### Requirement: A topic list is cleaned before it is saved

A topic list SHALL be accepted only as a list of at most 100 strings, each at most 200 characters after trimming. The saved list SHALL hold each topic trimmed and once (letter case ignored, the first spelling kept), without empty ones, in the order sent. An empty list SHALL be saved as empty: the user turned every topic off.

#### Scenario: a repeated topic

- **WHEN** the topics sent are `" Rust "`, `"rust"` and `""`
- **THEN** the list saved and answered is `["Rust"]`

### Requirement: Dismissed Discover stories are kept per user, newest 500

`GET /api/notes/discover/dismissed` SHALL answer `{dismissed}`, `[]` when none was saved. `PUT /api/notes/discover/dismissed` with `{dismissed}` SHALL accept only a list of at most 2,000 entries, keep one entry per story `id` (the last one sent), order the entries by `at` oldest first, keep only the newest 500, save them and answer `{dismissed}` as saved.

#### Scenario: one story sent twice

- **WHEN** the list holds story `b` at 2, story `a` at 1, and story `b` again at 3 with the title "Story b, again"
- **THEN** what is saved is `a` at 1 then `b` at 3, and `b` has the title "Story b, again"

#### Scenario: over the cap

- **WHEN** 520 stories `s0` to `s519` are sent with `at` 0 to 519
- **THEN** 500 are saved and the first is `s20`

#### Scenario: not a list

- **WHEN** `dismissed` is the object `{id: "x"}`
- **THEN** the request is refused

### Requirement: A dismissed story is saved in a fixed shape

Each saved entry SHALL be `{id, title, topic, source, at}`. An entry that is not an object, has no non-empty string `id`, or whose `at` does not convert to a finite number SHALL be dropped without failing the request; `at` is saved as that number, so a numeric string counts and null counts as 0. `id` SHALL be cut to 2,000 characters, `title` to 500, `topic` and `source` to 200, and a field that is not a string SHALL be saved as an empty string.

#### Scenario: malformed entries beside a good one

- **WHEN** the list holds `null`, the string "nope", `{id: "", at: 1}`, `{id: "x", at: "later"}` and `{id: "ok", at: 5, title: <900 characters>, topic: 7}`
- **THEN** one entry is saved, with a title of 500 characters and the topic `""`

### Requirement: The web search route finds news for one query

`POST /api/notes/discover/web-search` with `{query, since?}` SHALL answer 200 `{items}`: up to 10 news results for the query from the Exa search API, asked with the server's key in the config `copilot.exa.key`. It SHALL answer 400 "query must be 1-200 characters" unless `query` is 1 to 200 characters after trimming, 400 "since must be a time in epoch ms" unless `since` is absent, null or a positive number, and 400 "Web search is not set up on this server: it has no Exa key." with no key.

#### Scenario: a query with spaces around it

- **WHEN** the body is `{query: " Rust "}`
- **THEN** the search is for "Rust" as a first run

#### Scenario: bad requests

- **WHEN** `query` is `" "` or 201 characters long, or `since` is "yesterday"
- **THEN** the request is refused with 400

#### Scenario: no key

- **WHEN** the server has no Exa key and the body is `{query: "Rust"}`
- **THEN** the answer is 400 and its message says the server has no Exa key

### Requirement: A web search item is a story with its own URL

Each item SHALL be `{title, url, snippet?, image?, publishedAt?}`. A result with no title, or whose URL does not start with `http://` or `https://`, SHALL be left out. `title` SHALL be trimmed. `snippet` SHALL be the matching passages joined with " … ", whitespace collapsed, cut to 400 characters. `image` SHALL be given only when it is an http(s) URL, and `publishedAt` (epoch milliseconds) only when the result's date can be read.

#### Scenario: four results

- **WHEN** the results are " Chips " with a date, an image and the passages "One\n passage" and "another"; "Bare" with the date "soon"; one with no title; and "Script" with the URL `javascript:alert(1)`
- **THEN** the items are "Chips" with the snippet "One passage … another", its image and its date, and "Bare" with only its title and URL

### Requirement: A web search looks back to a whole day set by the last run

The search SHALL ask for stories published on or after a whole UTC day: 7 days before now when `since` is absent (a first run), otherwise 12 hours before `since`. That day SHALL never be more than 30 days back, and a `since` in the future SHALL count as now.

#### Scenario: a first run

- **WHEN** now is 2026-12-29 15:30 UTC and there is no `since`
- **THEN** the search starts at 2026-12-22 00:00 UTC

#### Scenario: later runs

- **WHEN** the last run was 2026-12-28 20:00 UTC, or 2026-12-28 06:00 UTC
- **THEN** the search starts at 2026-12-28 00:00 UTC, or at 2026-12-27 00:00 UTC

#### Scenario: the limits

- **WHEN** the last run was 2025-01-01, or is given as 2027-06-01
- **THEN** the search starts at 2026-11-29 00:00 UTC, or at 2026-12-29 00:00 UTC

### Requirement: Web searches are cached and counted

The items for a query (letter case ignored) and a start day SHALL be kept for 30 minutes and answered from there to any caller without asking Exa or counting. Every other search SHALL count against the caller's 200 a day (a UTC day) before Exa is asked, so a search that fails counts too; past 200 the answer SHALL be 429 "You have used today's 200 web searches." and Exa is not asked.

#### Scenario: asked again within half an hour

- **WHEN** the items for "Rust" are in the cache
- **THEN** they are answered as they are and Exa is not asked

#### Scenario: over the daily count

- **WHEN** a user's count for the day is 201
- **THEN** the answer is 429 and its message names the 200 web searches

### Requirement: The web search route is throttled on its own

While request throttling is on (the config `throttle.enabled`), the web search route SHALL allow 60 requests per 60 seconds, counted for this route alone, per session, or per client address for a caller with an access token. Past that the answer SHALL be 429 "Too many requests." with a `Retry-After` header.

#### Scenario: the 61st request in a minute

- **WHEN** one session posts 61 web searches within 60 seconds
- **THEN** the 61st is answered 429 "Too many requests."

### Requirement: A failing web search is tried again only on a server error

Each attempt SHALL be given up after 20 seconds. An attempt that fails with status 500, 502, 503 or 504 from Exa SHALL be tried again, after 1 second and then after 2 seconds, three attempts in all. Any other failure SHALL NOT be tried again. A search that fails SHALL be answered with status 500 and the message "Exa could not search: <reason>", and nothing is cached.

#### Scenario: two 503s, then an answer

- **WHEN** Exa answers 503 twice and then with one result
- **THEN** the search is made three times and one item is returned

#### Scenario: Exa stays down

- **WHEN** Exa answers 503 every time
- **THEN** the search is made three times and fails

#### Scenario: a refused key

- **WHEN** Exa answers 401
- **THEN** the search is made once and fails

### Requirement: A note's stored content can be downloaded

`GET /api/notes/workspaces/:workspaceId/docs/:docId/bin` SHALL send the note's Yjs document as `application/octet-stream`, with the time of its last change in the header `x-doc-timestamp`. It SHALL require `Doc.Read` on the note; for the workspace's root document, whose id is the workspace id and which holds the note list, it SHALL require `Workspace.Read`. A note with no content SHALL be 404 "Doc not found".

#### Scenario: the root document

- **WHEN** a caller with `Workspace.Read` asks for the document whose id is the workspace id
- **THEN** the note list's document is sent with its timestamp header

### Requirement: Notes can be found by title

`GET /api/notes/workspaces/:workspaceId/docs` SHALL require `Workspace.Read` and answer `{docs: [{docId, title}]}`: notes that have content and whose title contains `q` (letter case ignored; every note when `q` is empty), ordered by title, cut to `limit`, then without those the caller may not read. `limit` SHALL default to 50 and never be more than 1,000; a `limit` that is not a whole number above 0 SHALL be refused.

#### Scenario: a search with a limit of 1000

- **WHEN** the route is called with `q` empty and `limit=1000`, and the title search finds the note `bed` titled "Untitled"
- **THEN** the answer is `{docs: [{docId: "bed", title: "Untitled"}]}`

### Requirement: A title search lists notes in the trash too

A title search SHALL list notes that are in the trash along with the others, and its answer SHALL NOT say which they are. They count toward `limit`. Which notes are in the trash is in the workspace's root document.

#### Scenario: a trashed note whose title matches

- **WHEN** the note "Old plan" is in the trash, still has content and is readable by the caller, and the route is called with `q=plan`
- **THEN** "Old plan" is in `docs` as `{docId, title}`, with nothing that marks it as trashed

### Requirement: Untitled notes can be listed

With `untitled=1` or `untitled=true` the same route SHALL list the notes whose title in the workspace's note list is empty or only spaces, most recently edited first, without notes in the trash and without notes the caller may not read, cut to `limit`, each with the title `""`. `q` SHALL be ignored.

#### Scenario: five notes, three untitled and readable or not

- **WHEN** the note list holds `bed` (untitled, edited at 3), `titled` ("Trip to Canada"), `spaces` (title of two spaces, edited at 5), `trashed` (untitled, in the trash) and `hidden` (untitled, not readable by the caller)
- **THEN** the answer lists `spaces` then `bed`, and with `limit=1` only `spaces`

#### Scenario: a workspace with no note list

- **WHEN** the workspace has no root document
- **THEN** the answer is `{docs: []}`

### Requirement: A note can be read as Markdown

`GET /api/notes/workspaces/:workspaceId/docs/:docId/markdown` SHALL answer `{docId, title, markdown}` with the note's content as Markdown, under the same permission rule as the download. A note with no content SHALL be 404 "Doc not found".

#### Scenario: a readable note

- **WHEN** a caller with `Doc.Read` asks for a note's Markdown
- **THEN** the answer holds the note's id, title and Markdown

### Requirement: A day's journal page is found by its title

`GET /api/notes/workspaces/:workspaceId/journal?date=YYYY-MM-DD` SHALL require `Workspace.Read` and refuse a `date` of any other form. It SHALL look at up to 10 notes titled exactly the date (letter case ignored), most recently changed first, and answer the first one the caller may read as `{date, docId, title, markdown}`. With none it SHALL answer `{date, docId: null, title: <date>, markdown: ""}`.

#### Scenario: a day with no journal page

- **WHEN** no readable note is titled "2026-12-30" and the route is called with that date
- **THEN** the answer is `{date: "2026-12-30", docId: null, title: "2026-12-30", markdown: ""}`

### Requirement: A note can be created from Markdown

`POST /api/notes/workspaces/:workspaceId/docs` with `{title?, markdown?, folder?, capture?}` SHALL require `Workspace.CreateDoc`, create a note titled `title` ("Untitled" when absent) with the Markdown as its content, and answer `{docId, folderId, captured, redacted}`. With `capture: true` the note SHALL be marked a captured idea as of now; `captured` SHALL say whether it was. `folderId` SHALL be present only when `folder` was given.

#### Scenario: a plain note

- **WHEN** the body is `{title: "Groceries", markdown: "- eggs\n- password manager subscription"}`
- **THEN** the note is written with exactly that Markdown and the answer has `captured: false` and no `redacted`

#### Scenario: a folder the route refuses

- **WHEN** the body is `{title: "Groceries", folder: []}`
- **THEN** the request is refused and no note is made

### Requirement: Secrets are blanked out of what the Markdown routes write

On create and on update, each thing in `title` or `markdown` that looks like a secret SHALL be replaced with `[redacted <kind>]` before it is written, and the answer's `redacted` SHALL list the kinds blanked (it is absent when there were none). On update, a secret the note's Markdown already holds SHALL be left as it is.

#### Scenario: a transcript with a token

- **WHEN** a note is created whose Markdown holds a GitHub token in a command
- **THEN** what is written holds "[redacted GitHub token]" and not the token, and the answer has `redacted: ["a GitHub token"]`

#### Scenario: an update that adds a second secret

- **WHEN** a note that holds an AWS key is updated with the same Markdown plus a line holding a GitHub token
- **THEN** what is written keeps the AWS key and holds "[redacted GitHub token]" in place of the token

### Requirement: Markdown the editor cannot hold is refused

When the Markdown sent to create or update a note uses a construct that documents cannot represent, the request SHALL be refused with 400 "This markdown uses <construct>, which documents can't represent yet." and nothing SHALL be written.

#### Scenario: an unsupported construct

- **WHEN** the Markdown converter reports an unsupported construct for the Markdown sent
- **THEN** the answer is 400 and names the construct

### Requirement: Markdown over the size limits is refused

On create and on update, Markdown over 200,000 bytes, or that makes more than 2,000 blocks, SHALL be refused with status 500 and the message "An internal error occurred.", and the content SHALL NOT be written. An update SHALL be refused the same way when the note already holds more than 2,000 blocks, or when the rewrite is over the size limits in `mcp/mcp-write`.

#### Scenario: a long text

- **WHEN** a note is created or updated with 200,001 bytes of plain text as its Markdown
- **THEN** the answer is 500 "An internal error occurred.", no note is made, and an existing note keeps its content

### Requirement: A JSON body over 2 MiB is refused

The server SHALL refuse a request whose JSON body is over 2 MiB before any route in this capability reads it, and nothing SHALL be written.

#### Scenario: a very large note

- **WHEN** a client posts a new note whose JSON body is 3 MiB
- **THEN** the request is refused and no note is made

### Requirement: A note can be filed in a folder path

`folder` SHALL be a list of 1 to 16 folder names, outermost first, each non-blank and at most 200 characters. `PUT /api/notes/workspaces/:workspaceId/docs/:docId/folder` with `{folder}` SHALL require `Workspace.CreateDoc` and `Doc.Read` on the note, make each folder on the path that does not exist yet, put the note in the innermost one and answer `{ok: true, folderId}`. Filing a note where it already is SHALL change nothing.

#### Scenario: a new path

- **WHEN** note `doc-1` is filed under `["personal", "ai", "conversations"]` in a workspace with no folders
- **THEN** three folders are made, each inside the one before, the note is in "conversations", and `folderId` is that folder's id

#### Scenario: filing again

- **WHEN** `doc-1` is filed under `["personal", "ai"]` twice, and then `doc-2` under the same path
- **THEN** the second filing adds nothing, and the third adds only the note: two folders, two filed notes, the same `folderId`

#### Scenario: a deleted folder of the same name

- **WHEN** the folder "ai" was deleted and a note is filed under `["ai"]`
- **THEN** a new folder is made

### Requirement: A note can be linked under another

`POST /api/notes/workspaces/:workspaceId/docs/:docId/links` with `{childDocId}` SHALL require `Doc.Update` on the note and `Doc.Read` on the child, add a line at the end of the note that holds a linked-note reference to the child, and answer `{ok: true}`. It SHALL only add: links already in the note stay. A missing or blank `childDocId` SHALL be refused.

#### Scenario: linking a child

- **WHEN** a caller who may update note A and read note B posts `{childDocId: "B"}` to A's links
- **THEN** A ends with a new line that references B, and the rest of A is unchanged

### Requirement: The files on a block can be listed

`GET /api/notes/workspaces/:workspaceId/docs/:docId/blocks/:blockId/files` SHALL require `Doc.Read` and answer `{files: [{blockId, flavour, key, name, type}]}` for the uploaded images and attachments: the block's own first, then those nested under it up to 8 levels down, in the note's order. With none there, it SHALL list the images and attachments right after the block, up to the next block of another kind. `flavour` is `image` or `attachment`; `name` and `type` are null for an image.

#### Scenario: a video under a line, a photo under the video

- **WHEN** a line has under it the attachment `video` (key "video-key", name "review.mp4", type "video/mp4"), which has under it the image `photo` (key "photo-key"), and another line has an image of its own
- **THEN** the files of the first line are the video with its name and type, then the photo with null name and type

#### Scenario: files beside the line

- **WHEN** a line has nothing under it and is followed by an image and an attachment, then by another line
- **THEN** its files are those two, in order

#### Scenario: an image still uploading

- **WHEN** the only image under a line has an empty key
- **THEN** `files` is empty

#### Scenario: a block that is not in the note

- **WHEN** the block id is not in the note
- **THEN** the answer is 404 "Block <id> is not in this note"

#### Scenario: a note with no content

- **WHEN** the note has no stored content
- **THEN** the answer is 404 "Doc not found"

### Requirement: Blocks can be added under one block

`POST /api/notes/workspaces/:workspaceId/docs/:docId/blocks/:blockId/children` with `{items}` SHALL require `Doc.Update` on the note and `Doc.Read` on every note an item links, add one block per item as the last children of the block, in order, change no other block, and answer `{ok: true, blockIds}`. Under a block that is not a paragraph or a list item (a bookmark, an embed, an image) the new blocks SHALL go right after it instead. An unknown block SHALL be 404 "Block <id> is not in this note".

#### Scenario: two lines under a block

- **WHEN** the items are "Transcript failed: no network" and "See [the docs](https://example.com/d)." under the first block of a note
- **THEN** that block's children are the two new paragraphs, "the docs" is a link to that URL, and the note's other blocks are unchanged

#### Scenario: a second call

- **WHEN** "one" is added under a block, and then "two"
- **THEN** the block's children read "one", "two"

#### Scenario: a bookmark

- **WHEN** an item is added under a bookmark block
- **THEN** the new block is the bookmark's next sibling and the bookmark has no children

### Requirement: An item is a line, which can link a note and fold lines under it

`items` SHALL be 1 to 50 entries. A string, or `{text, docId?, children?}`, SHALL be a line of at most 20,000 characters whose line breaks become spaces and whose `[label](url)` become links. `docId` SHALL add a reference to that note at the line's end. `children` (at most 2,000 lines) SHALL make the line a collapsed bullet with those lines as paragraphs under it. A line with neither text nor `docId` SHALL be refused.

#### Scenario: a transcript folded under a line

- **WHEN** the item is `{text: "Transcript (English captions):", docId: "doc-42", children: ["[0:00] Hello and welcome.", "[0:31] Goodbye."]}`
- **THEN** the new block is a collapsed bullet reading the text followed by a reference to `doc-42`, with the two lines as paragraphs under it

### Requirement: The lines folded under an item are plain text

Each line in `children` SHALL be a string of at most 20,000 characters, held as plain text: its line breaks become spaces and a `[label](url)` in it stays as written. A blank line SHALL be left out, and an item whose `children` are all blank or empty SHALL be a plain paragraph, not a bullet. A `docId` that is given MUST be a non-blank string.

#### Scenario: only blank lines to fold

- **WHEN** the item is `{text: "Notes", children: ["", "  "]}`
- **THEN** the new block is a paragraph reading "Notes" with nothing under it

### Requirement: An item can be a code block

An item `{code: {text, language?}}` SHALL become a code block whose text is kept whole, line breaks included. The text SHALL be non-blank and at most 500,000 characters, and `language`, when given, 1 to 40 characters of letters, digits and `_ + # . -`; an item that breaks these SHALL be refused. With no language the block SHALL be plain text.

#### Scenario: a code item beside a line

- **WHEN** the items are "Board from the photo:" and `{code: {text: "(;GM[1]SZ[19]\nAB[dd]AW[pp])", language: "sgf"}}`
- **THEN** the second block is a code block in the language `sgf` whose text keeps its line break

#### Scenario: code items that are refused

- **WHEN** a code item's text is blank, `code` is a string, the language is "sgf; rm -rf", or the text is 500,001 characters long
- **THEN** the request is refused

#### Scenario: no language

- **WHEN** the item is `{code: {text: "echo hi"}}`
- **THEN** the code block has no language

### Requirement: A calendar event has one note

`PUT /api/notes/workspaces/:workspaceId/calendar-events/:externalEventId/note` with `{date, title?, markdown?, folder?}` SHALL require `Workspace.CreateDoc`. When a note in the workspace's note list, not in the trash, has that event id in its `calendarEvent` property, the route SHALL answer `{docId, created: false}` and create nothing; the caller needs `Doc.Read` on that note.

#### Scenario: the app already made the note

- **WHEN** the note `note` has `calendarEvent: {externalEventId: <the event>, date: "2026-12-07"}` and is in the note list
- **THEN** that note is the event's note; for another event id there is none

#### Scenario: a trashed note

- **WHEN** the only note with the event id is in the trash, is deleted, or is not in the note list
- **THEN** it does not count as the event's note

### Requirement: A calendar event's note is created when it has none

When the event has no note, the same route SHALL create one titled `title` ("Untitled" when blank) with `markdown` as its content, set its `calendarEvent` property to `{externalEventId, date}` so that the app's calendar opens it for the event, file it under `folder` when given, and answer `{docId, created: true}`. `date` SHALL have the form YYYY-MM-DD.

#### Scenario: the property as the app reads it

- **WHEN** the server sets the `calendarEvent` property on a new note
- **THEN** the note is found by that event id the same way a note the app made is

### Requirement: A note's content, title and captured mark can be changed

`PUT /api/notes/workspaces/:workspaceId/docs/:docId` with `{markdown?, title?, capture?}` SHALL require `Doc.Update` and answer `{ok: true, redacted}`. `markdown` SHALL replace the note's content, written as the difference from what is there. A non-blank `title` SHALL be trimmed and set as the note's title. `capture: false` SHALL clear the captured-idea mark. A body with none of the three SHALL be refused.

#### Scenario: only the title

- **WHEN** the body is `{title: " Plan "}`
- **THEN** the note is titled "Plan" and its content is unchanged

### Requirement: The captured mark is cleared before the Markdown is written

When one update holds both `capture: false` and `markdown`, the captured-idea mark SHALL be cleared first. When the Markdown is then refused, the request SHALL fail with that refusal while the mark stays cleared and the content stays as it was.

#### Scenario: a captured idea kept with Markdown that is refused

- **WHEN** a captured note is updated with `{markdown: <Markdown the editor cannot hold>, capture: false}`
- **THEN** the answer is the 400 for the Markdown, the note's content is unchanged, and the note is no longer marked a captured idea

### Requirement: Changing a trashed note leaves it in the trash

An update to the content, title or captured mark of a note in the trash SHALL be written and answered as for any other note, and SHALL NOT take the note out of the trash.

#### Scenario: an update to a trashed note

- **WHEN** a caller with `Doc.Update` puts `{markdown: "x"}` to a note that is in the trash
- **THEN** the answer is `{ok: true}`, the content is changed, and the note is still in the trash

### Requirement: A note can be moved to the trash

`DELETE /api/notes/workspaces/:workspaceId/docs/:docId` SHALL require `Doc.Trash`, mark the note as trashed in the workspace's note list with the time, and answer `{ok: true}`. The note can be restored from the trash. A note already in the trash SHALL be left as it is and still answered `{ok: true}`. The workspace's root document SHALL be refused.

#### Scenario: trashing a note

- **WHEN** a caller with `Doc.Trash` deletes a note
- **THEN** the note is in the trash and its content is kept

#### Scenario: trashing it again

- **WHEN** the same note is deleted a second time
- **THEN** the answer is `{ok: true}` and the time it was trashed is unchanged

### Requirement: A raw Yjs update can be pushed to a note

`POST /api/notes/workspaces/:workspaceId/docs/:docId/update` SHALL require `Doc.Update`, take the request's raw body as one Yjs update, store it as an update to the note made by the caller, and answer `{ok: true}`. An empty body SHALL be refused.

#### Scenario: an update from the notes command line

- **WHEN** a client sends an update as `application/octet-stream` for a note it may update
- **THEN** the update is stored and the answer is `{ok: true}`

### Requirement: A write to a note that is not there is 404 without the reason

When a note has no stored content, changing its Markdown or title, linking a note under it and adding blocks under one of its blocks SHALL be answered 404 "Resource not found.", as SHALL trashing a note the workspace's note list does not hold, and creating a note or a calendar event's note in a workspace with no root document. The answer does not name the note.

#### Scenario: an update to a note with no content

- **WHEN** a caller with `Doc.Update` puts `{markdown: "x"}` to a note id that has no stored content
- **THEN** the answer is 404 "Resource not found." and nothing is written

### Requirement: A body the note routes refuse is answered as an internal error

When a route in this capability other than the web search refuses a request for its shape, the answer SHALL be status 500 with the message "An internal error occurred."; the reason is not sent. This covers a bad `limit`, `date`, `folder`, `items`, topic list or dismissed list, a missing `childDocId` or event id, an empty update body, an update with nothing to change, and trashing the root document. No note is changed.

#### Scenario: a bad limit

- **WHEN** `GET /api/notes/workspaces/:workspaceId/docs?limit=0` is called
- **THEN** the answer is 500 "An internal error occurred." and not the reason "limit must be a positive integer"

#### Scenario: a topics body with neither list

- **WHEN** `PUT /api/notes/discover/topics` is called with the body `{}`
- **THEN** the answer is 500 "An internal error occurred." and nothing is saved
