# mcp-write Specification

## Purpose

These MCP tools let an agent change notes: make a note, rewrite its body, rename it or move it to the trash, change one block or a few words in it, delete blocks, add to-dos under a heading, file a task in a day's journal, move a task's status on, and link one note under another. They exist so an agent's edit lands beside what people are typing, changes as little as possible, and does not overwrite something written after the agent read the note. They are offered only when the server's write switch is on.

## Requirements

### Requirement: Each write needs the caller's permission on the note

Each tool MUST check the caller's permission before it writes: `Workspace.CreateDoc` to make a note, `Doc.Update` to change one, `Doc.Trash` to delete one, and for `link_document` also `Doc.Read` on the child. A change to a note the caller may not update SHALL answer the error `Doc with id <docId> not found.`, the same as for a note that does not exist, and write nothing. `delete_document` answers `Can't delete <docId>.` instead, and `file_task` answers `Can't edit the journal for <date>.`.

#### Scenario: Appending to a note the caller cannot update

- **WHEN** a caller runs `append_to_section` on note `nope`, which it may not update
- **THEN** the result is an error and nothing is written

#### Scenario: Deleting a note the caller cannot trash

- **WHEN** a caller without `Doc.Trash` on `note-1` runs `delete_document` on it
- **THEN** the result is an error and the note is not moved to the trash

#### Scenario: Filing into a journal the caller can only read

- **WHEN** a caller who may read but not update the journal of `2026-11-17` runs `file_task` for that date
- **THEN** the result is the error `Can't edit the journal for 2026-11-17.` and the page is unchanged

### Requirement: A failed write says which tool failed

A write that fails after its checks SHALL answer an error made of the tool's own lead-in and then the cause: `Failed to create document:`, `Failed to get or create the journal:`, `Failed to file the task:`, `Failed to update document:`, `Failed to update document metadata:`, `Failed to delete the document:`, `Failed to update task:`, `Failed to update block:`, `Failed to replace text:`, `Failed to delete blocks:`, `Failed to add to section:` or `Failed to link document:`.

#### Scenario: A block the note does not have

- **WHEN** a caller runs `update_block` with `blockId` `no-such-block`
- **THEN** the result is an error that begins `Failed to update block:` and contains `no-such-block not found`

#### Scenario: Making a note without the permission

- **WHEN** a caller without `Workspace.CreateDoc` runs `create_document`
- **THEN** the result is an error that begins `Failed to create document:` and no note is made

### Requirement: Create a note

`create_document` takes `title`, markdown `content` and an optional `agent` name, and SHALL make a new note in the workspace, list it among the workspace's notes, and answer `{success: true, docId, message}`. Line breaks in the title become spaces; a title that is then empty is refused with `Failed to create document: Title cannot be empty`. A first line of `content` that is a `# ` heading MUST be dropped, since the title is kept apart from the body.

#### Scenario: A note made by an agent run

- **WHEN** an agent run calls `create_document` with title `Research` and content `Notes.`
- **THEN** a note is made, the answer carries its `docId`, and the run may change that note afterwards

#### Scenario: Content that repeats the title as a heading

- **WHEN** the content begins with the line `# Research` followed by text
- **THEN** the new note's body starts with the text, without that heading

### Requirement: Markdown limits

A note body given as markdown to `create_document` or `update_document` MUST be refused when it is longer than 200 000 bytes, when it makes more than 2 000 blocks, or when it uses markdown a note cannot hold: HTML elements other than images, embeds, line breaks and a few inline tags, footnotes, math, definition lists, superscript, subscript or a metadata block. The last case SHALL answer `This markdown uses <what>, which documents can't represent yet.`.

#### Scenario: HTML in an update

- **WHEN** a caller updates a note with the content `# Title` and `<div>HTML</div>`
- **THEN** the update fails and the note is unchanged

#### Scenario: Too much markdown

- **WHEN** a caller sends content of 200 001 letters `a`
- **THEN** the call fails and nothing is written

### Requirement: Size limits of a rewrite

`update_document` MUST also be refused, whatever the edit, for a note that already holds more than 2 000 blocks, and when the note's block count multiplied by the new content's block count is more than 2 000 000. Such a note SHALL still be changeable with the block-level tools.

#### Scenario: A note of 2 500 blocks

- **WHEN** a caller runs `update_document` on a note that holds 2 500 blocks, with content of 10 blocks
- **THEN** the result is an error that begins `Failed to update document:` and the note is unchanged

#### Scenario: Two large sides

- **WHEN** a note of 1 500 blocks is rewritten with content of 1 500 blocks
- **THEN** the update is refused, because 1 500 times 1 500 is more than 2 000 000

### Requirement: Get or make a day's journal

`ensure_journal` takes `date` (`YYYY-MM-DD`, default today in UTC) and SHALL answer `{docId, title, created}` for the note titled with that date that the caller may read, making one when there is none. A new journal page MUST hold a `## <project>` heading with one empty to-do for each project of the workspace, then `## Inbox` with one empty to-do. Blank project names and a project called Inbox are not repeated.

#### Scenario: A workspace with two projects

- **WHEN** a journal is made in a workspace with the projects `Work` and `notes graph`
- **THEN** its body is `## Work`, an empty to-do, `## notes graph`, an empty to-do, `## Inbox`, an empty to-do

#### Scenario: No projects

- **WHEN** a journal is made in a workspace with no projects
- **THEN** its body is `## Inbox` and an empty to-do

#### Scenario: Today near midnight

- **WHEN** `ensure_journal` is called with no date at 23:30 UTC on 2026-11-17
- **THEN** the journal is the note titled `2026-11-17`

#### Scenario: A date with a time

- **WHEN** `ensure_journal` is called with `date` `2026-11-17T00:00`
- **THEN** the call is refused with an `Invalid arguments` error

### Requirement: File a task in a journal

`file_task` takes `text`, and optionally `project`, `date` and `agent`. It SHALL add one unchecked to-do under the `## <project>` heading of that day's journal, above the section's trailing empty to-do, and answer `{success, docId, blockId, section, createdJournal, createdSection}`. With no project the section is `Inbox`. The journal is made first when the day has none. Nothing else on the page MUST change. A leading list marker such as `- [ ]` is dropped; `[x]` files the to-do checked.

#### Scenario: A task under its project

- **WHEN** a caller files `PERSONAL-330 Fix it` under a project whose section already holds a task and an empty to-do
- **THEN** a to-do reading `PERSONAL-330 Fix it`, unchecked, sits in that section above the empty to-do, and the page gains exactly one block

#### Scenario: A markdown task line

- **WHEN** the text is `- [ ] Fix it`
- **THEN** the to-do reads `Fix it` and is unchecked; with `[x] Done one` it reads `Done one` and is checked

#### Scenario: Only a marker

- **WHEN** the text is `- [ ] `
- **THEN** the call is refused with `The task has no text.`

#### Scenario: Text over two lines

- **WHEN** the text is `  QUEUED  KEY-1`, a line break and `more `
- **THEN** the to-do reads `QUEUED KEY-1 more`

### Requirement: Projects and missing sections when filing

`file_task` MUST match `project` to a project of the workspace by name, ignoring case, spaces, hyphens and underscores, and refuse an unknown one with `No project named "<name>". Leave project out to file in Inbox.`. When the journal has no section for the project, it SHALL add one above Inbox: an h2 heading, the task, an empty to-do and a `todos:` task list for that project. A missing Inbox section goes last, with a list of tasks that have no project.

#### Scenario: A section the page lacks

- **WHEN** a caller files `CLOUD-150 Add a flag` under project `workflow` in a journal that has no such section
- **THEN** the page gains an h2 `workflow` above Inbox with the task, an empty to-do and a `todos:` list bound to that project, and the answer has `createdSection` true

#### Scenario: An unknown project

- **WHEN** a caller files a task with `project` `Nonexistent`
- **THEN** the result is the error `No project named "Nonexistent". Leave project out to file in Inbox.`

#### Scenario: A project written another way

- **WHEN** a caller files a task with `project` `Notes_Graph` and the journal has the section `notes graph`
- **THEN** the task lands in that section

#### Scenario: Inbox on a page without it

- **WHEN** a caller files `loose end` with no project in a journal that holds only the section `Work`
- **THEN** an `Inbox` heading is added after `Work`, followed by a list of tasks with no project

### Requirement: A repo tag decides the project a task is filed under

When the text given to `file_task` has a `#repo:<name>` tag that names a project of the workspace, matched as `project` is, the task SHALL go under that project, whatever `project` says or when it is left out. A tag that names no project SHALL change nothing. The answer's `section` SHALL name the section the task went to.

#### Scenario: A run started from another project

- **WHEN** a caller files `Cap each result #personal #repo:notes-graph` with `project` `Personal` in a workspace with the projects `Personal` and `notes graph`
- **THEN** the task goes under `notes graph` and the answer's `section` is `notes graph`

#### Scenario: A repo that is no project

- **WHEN** a caller files `Fix the parser #repo:some-library` with `project` `Personal`, and no project is named `some-library`
- **THEN** the task goes under `Personal`

### Requirement: Rewrite a note's body

`update_document` takes `docId`, the whole body as markdown `content`, and optionally `baseRevision` and `agent`. It SHALL compare the content with the note block by block and write only the difference, so unchanged blocks keep their ids and a block someone else adds meanwhile is kept. The title MUST NOT change. Blocks markdown cannot express, such as a database or task list, are kept in place.

#### Scenario: One paragraph edited

- **WHEN** a caller sends back a note's markdown with `Second paragraph.` changed to `Second, edited.`
- **THEN** only that block changes and the answer reports `changes` `1 changed` with that block's id in `changed`

#### Scenario: A journal page written back with one line added

- **WHEN** a journal page with two `todos:` task lists is read and written back with one more to-do line
- **THEN** both task lists are still task lists, no table appears, and the page has exactly one more to-do

#### Scenario: A first line that looks like a new title

- **WHEN** the content sent for a note titled `Original Title` starts with the heading `# New Title`
- **THEN** the note's title is still `Original Title`

### Requirement: A stale rewrite is refused

When `baseRevision` is given and the note has changed since that revision, `update_document` MUST write nothing and answer the error `Failed to update document: Note changed since you read it (revision <base>, now <current>); read it again and redo your edit on what is there now.`. The revision to pass is the one `read_document` or `read_section` returned, or the one a previous `update_document` answered.

#### Scenario: A person adds a paragraph after the agent's read

- **WHEN** an agent reads a note, a person adds a paragraph, and the agent sends back what it read with `First paragraph.` edited and the `baseRevision` of its read
- **THEN** the result is an error containing `read it again`, and the person's paragraph is still in the note

#### Scenario: Reading again

- **WHEN** the agent reads the note again and sends its edit with the new revision
- **THEN** the edit is written and the person's paragraph stays

### Requirement: A rewrite with no revision is written with a warning

When `baseRevision` is left out, `update_document` SHALL still write, and the answer MUST carry `warning`: `No baseRevision was passed, so anything added to the note since you read it may have been deleted. Pass the revision from read_document as baseRevision.`. The server also logs the write.

#### Scenario: No baseRevision

- **WHEN** an agent sends a note's markdown with `First paragraph.` changed and no `baseRevision`
- **THEN** the edit is written and the answer has a `warning` that names `baseRevision`

### Requirement: The answer carries the new revision

`update_document` SHALL answer `revision`, the revision of the note as it stands after the write, so the caller can pass it as `baseRevision` of its next update without reading again. A revision is a 16-character value that MUST change with every change to the note and be the same for the same content however it was merged.

#### Scenario: Two updates in a row

- **WHEN** an agent updates a note and then updates it again with the `revision` the first answer gave
- **THEN** the second update is written, and that revision equals what `read_document` reports between the two

### Requirement: Edits report what they changed

`update_document`, `update_block`, `replace_text` and `link_code_mentions` SHALL answer `changes`, a summary such as `1 changed` or `1 added, 1 removed`, and the block ids in `added`, `removed` and `changed`, each left out when empty. The stamp line MUST NOT be counted. When the given content is what the note already holds, nothing is written, not even the stamp: `changes` is `no change` and the revision is unchanged.

#### Scenario: A block removed and one added

- **WHEN** an update drops `Third paragraph.` and adds `A new one.` after `First paragraph.`
- **THEN** `changes` is `1 added, 1 removed`, `removed` holds the dropped block's id and `added` the new block's id

#### Scenario: The same content again

- **WHEN** a caller sends back exactly the markdown it read, with the revision of that read
- **THEN** `changes` is `no change`, the message begins `No change`, nothing is written, and the answer's revision equals the one read

#### Scenario: An edit after an earlier stamp

- **WHEN** a note already ends with the agent's stamp and the agent changes `Third paragraph.`
- **THEN** `changes` is `1 changed` and `changed` holds only that paragraph's block

#### Scenario: The same block text twice

- **WHEN** a caller runs `update_block` with the text `First, edited.` and then again with the same text
- **THEN** the first answer has `changes` `1 changed` and the second `no change`, and the second writes nothing

### Requirement: The answer says whether the write landed

`update_document` and `update_block` SHALL answer a `message`. After a write it is `This write landed, don't send it again.`; `update_document` with a `baseRevision` MUST add that the note need not be read again, since `revision` is the `baseRevision` of the next update. Without a `baseRevision` it MUST NOT add that, because the write may have dropped someone's words. When nothing changed the message begins `No change:` and ends `so nothing was written. Don't send it again.`.

#### Scenario: A rewrite with the revision of its read

- **WHEN** an agent updates a note with the `baseRevision` of its read, then updates it again with the `revision` of the answer and no read between
- **THEN** the first message says the write landed and not to `read_document` the whole note again, and the second update is written

#### Scenario: A rewrite with no revision

- **WHEN** an agent updates a note without `baseRevision`
- **THEN** the message says the write landed and does not mention `read_document`

#### Scenario: The same block text sent twice

- **WHEN** an agent calls `update_block` twice with the same text
- **THEN** the first message says the write landed, and the second begins `No change:` and does not

### Requirement: Rename a note

`update_document_meta` takes `docId` and `title` and SHALL set the note's title, both on the note and in the workspace's list of notes, answering `{success: true, docId, message: "Document title updated successfully"}`. Line breaks in the title become spaces and an empty title is refused. The body MUST NOT change and no stamp is added.

#### Scenario: A run renames its own note

- **WHEN** a run started on note `brief` calls `update_document_meta` with title `T`
- **THEN** the note is renamed and the result is not an error

### Requirement: Move a note to the trash

`delete_document` takes `docId` and SHALL move the note to the trash, from where a person can restore it, answering `{docId, trashed}` with `trashed` false when it was already there. It MUST refuse the workspace's own id with `The workspace itself can't be deleted.` and a note whose title is a date `YYYY-MM-DD` with `<title> is a journal day: delete it in the app if it really should go.`.

#### Scenario: Deleting twice

- **WHEN** a caller runs `delete_document` on `note-1` twice
- **THEN** the first answer is `{docId: note-1, trashed: true}` and the second `{docId: note-1, trashed: false}`

#### Scenario: A journal day

- **WHEN** a caller runs `delete_document` on a note titled `2026-11-26`
- **THEN** the result is an error containing `journal day` and nothing is trashed

#### Scenario: The workspace id

- **WHEN** a caller in workspace `ws` runs `delete_document` with `docId` `ws`
- **THEN** the result is an error and nothing is trashed

### Requirement: Move a task's status on

`update_task` with a `status` SHALL set the line's status: `todo` to `[ ]`, `in-progress`, `inprogress` or `doing` to `[-]`, `done` to `[X]`. Any other status is written in capitals as a custom keyword, keeping only the letters A to Z, digits, `-` and `_`, and must come to 2 to 25 characters. The status is read trimmed, in lower case, with spaces as hyphens. On a to-do line the checkbox MUST be checked only for `done`. The rest of the note is untouched and gets no stamp.

#### Scenario: Starting a task

- **WHEN** agent `claude` sets `- [ ] Ship the feature #work` to `in-progress` at 10:00 on 2026-07-18
- **THEN** the line's status is `[-]`, its text contains `@claude`, and it carries `STARTED: [2026-07-18 Sat 10:00]`

#### Scenario: A custom status

- **WHEN** a run sets its task to `committed`
- **THEN** the call succeeds and the line's status keyword is `COMMITTED`

#### Scenario: A status that is not a keyword

- **WHEN** a caller sets a status of one character, or of more than 25
- **THEN** the result is an error that begins `Failed to update task:` and names the invalid status

### Requirement: What update_task takes and answers

`update_task` takes `docId`, `blockId`, and `status`, `note` or both, with an optional `agent`. With neither it MUST be refused with `Provide a status and/or a note to update.`. The block must be a list line or a paragraph; another kind is refused as `not a task or text block`, and an unknown block as `not found`. It SHALL answer `{success: true, docId, blockId}` with `status` as it was given when one was set, and `noteAdded: true` when a note was added.

#### Scenario: Neither status nor note

- **WHEN** a caller runs `update_task` with only `docId` and `blockId`
- **THEN** the result is the error `Provide a status and/or a note to update.`

#### Scenario: A status and a note together

- **WHEN** a caller runs `update_task` with `status` `in-progress` and a `note`
- **THEN** the answer is `{success: true, docId, blockId, status: in-progress, noteAdded: true}`

### Requirement: Status changes keep the task's dates

A status other than `todo` and `done` SHALL add ` @<agent>` to the line once and a `STARTED: [YYYY-MM-DD Day HH:MM]` date when the line has none. `done` SHALL add `CLOSED: [YYYY-MM-DD Day HH:MM]` when the line has none. `todo` MUST remove the `CLOSED` date. An existing `STARTED` date is never replaced. Times are UTC, and a time of exactly midnight is written as the date alone.

#### Scenario: Closing a started task

- **WHEN** the task started at 10:00 is set to `done` at 11:30 the same day
- **THEN** its status is `[X]`, it carries `CLOSED: [2026-07-18 Sat 11:30]`, and its `STARTED` date is unchanged

#### Scenario: Reopening

- **WHEN** a done task is set back to `todo`
- **THEN** its status is `[ ]` and the `CLOSED` date is gone

### Requirement: Notes on a task

A `note` given to `update_task` SHALL be added as a new paragraph nested under the task, reading `<note> — <agent> via MCP, <YYYY-MM-DD HH:MM>`, or `<note> — via MCP, <time>` with no agent name. Earlier notes MUST stay. A list line with nothing nested under it yet is folded closed when its first note is added; a task that already has nested lines is left open or closed as it was.

#### Scenario: A finding recorded on a task

- **WHEN** agent `claude` adds the note `found the root cause in parser.rs` to a task
- **THEN** the task has one nested paragraph that holds the note and `claude via MCP`

### Requirement: Replace one block's text

`update_block` takes `docId`, `blockId` and `text` and SHALL replace that block's whole text with the given plain text, leaving every other block as it is. Formatting inside the block is lost; a web address in the text becomes a link, except in a code block. It answers `{success, docId, blockId, message, changes, changed}`. A block the note does not have is refused with an error that begins `Failed to update block:`. The note's stamp is added or refreshed.

#### Scenario: Changing a paragraph

- **WHEN** a caller sets the block holding `First paragraph.` to `First, edited.`
- **THEN** the answer has `changes` `1 changed` and `changed` holding that block's id

#### Scenario: A paragraph added meanwhile

- **WHEN** a person adds a paragraph after the agent's read and the agent then calls `update_block` on another block
- **THEN** the person's paragraph is still in the note

### Requirement: Replace words inside a block

`replace_text` takes `docId`, `blockId`, `find`, `replace` and optionally `occurrence`, and SHALL replace that text inside the block while keeping the formatting around it: bold stays bold, link text keeps its link, and mentions elsewhere in the block stay. It answers `{success, docId, blockId, text, changes, changed}`, where `text` is the block's new plain text, and adds or refreshes the note's stamp. A span that holds a mention or a link to a note MUST be refused.

#### Scenario: Inside bold text

- **WHEN** the block reads `Ship **the big** release on [Friday](https://example.com/fri) now.` and a caller replaces `the big` with `the bigger`
- **THEN** `text` is `Ship the bigger release on Friday now.` and `the bigger` is bold

#### Scenario: Link text

- **WHEN** a caller replaces `on Friday` with `on Monday` in the same block
- **THEN** `Monday` links to `https://example.com/fri` and `Friday` is gone

#### Scenario: A span with a mention

- **WHEN** the text to replace reaches into a mention of a person
- **THEN** the result is an error that names the mention and nothing is written

#### Scenario: Text after an emoji

- **WHEN** the block reads `Smile 😀 and **hello** there.` and a caller replaces `hello` with `goodbye`
- **THEN** `text` is `Smile 😀 and goodbye there.` and `goodbye` is bold

### Requirement: Replace needs an exact, single match

`replace_text` MUST change nothing when `find` is not in the block (`"<find>" is not in block <id>; nothing was changed. Read it again and quote it exactly.`), or when it is there more than once and no `occurrence` is given (the error says how many times it appears and asks for `occurrence`). `occurrence` counts from 1; one past the last match is refused.

#### Scenario: A miss

- **WHEN** a caller asks to replace `Saturday` in a block that does not hold it
- **THEN** the result is an error containing `is not in block` and nothing is written

#### Scenario: A repeated word

- **WHEN** the block reads `A cat and a cat.` and a caller replaces `cat` with `dog`
- **THEN** with no `occurrence` the error says `appears 2 times`; with `occurrence` 2 the text becomes `A cat and a dog.`; with `occurrence` 3 the call is refused

### Requirement: Link the code a note mentions

`link_code_mentions` takes `docId`, `links` (1 to 200 of `{text, url}`) and optionally `blockId`, and SHALL make every inline code span whose whole text is a `text` link to its `url`, in the whole note, table cells included, or only in the block `blockId`. The span stays code and keeps its other formatting. It adds or refreshes the note's stamp. A `url` that is not `http` or `https` MUST be refused.

#### Scenario: Two spans and a plain word

- **WHEN** a note reads `` Calls `replaceText` and **`replaceText`** twice, not replaceText here. `` and a caller links `replaceText`
- **THEN** `linked` is `{replaceText: 2}`, both code spans link to the address, the second is still bold, and the plain word is not a link

### Requirement: Linking code leaves other text alone

`link_code_mentions` SHALL leave as it is a code span that is a link already or that holds a mention or a link to a note, and so SHALL it code blocks, words that are not code and database cells. It answers `{success, docId, linked, notFound, changes, changed}`: `linked` gives the number of spans for each text, `notFound` lists the texts no unlinked span has.

#### Scenario: A span the author linked

- **WHEN** a note holds `` [`text-edit.ts`](https://example.com/own) ``, and `` `text-edit.ts` `` in a nested list item and in a table cell, and a caller links `text-edit.ts` elsewhere
- **THEN** the item and the cell get the new link and the first span keeps `https://example.com/own`

#### Scenario: Sent twice

- **WHEN** the same call is sent again
- **THEN** `linked` is empty, `notFound` lists the text, `changes` is `no change` and nothing is written

#### Scenario: Reading it back

- **WHEN** a linked span is read with `read_document`
- **THEN** it reads `` [`replaceText`](<url>) ``, with the code inside the link

### Requirement: Delete blocks

`delete_blocks` takes `docId` and `blockIds` (1 to 100) and SHALL delete those blocks, leaving every other block as it was, add or refresh the note's stamp, and answer `{success: true, docId, removed}`. It is all or nothing: an unknown id (`Block <id> not found; nothing was deleted.`), the page, note or canvas block that holds the content, or a block with nested blocks that are not listed too MUST make the whole call fail with nothing deleted.

#### Scenario: Two stray lines

- **WHEN** a caller deletes the blocks holding `Stray line.` and `Stray line too.`
- **THEN** the answer is `{success: true, docId, removed: [both ids]}`, those two blocks are gone, every other block is unchanged, and the note ends with the agent's stamp

#### Scenario: A parent without its child

- **WHEN** a caller deletes a block that has a nested block and does not list the nested one
- **THEN** the result is an error that names the nested block and nothing is deleted; listing both deletes both

#### Scenario: One unknown id

- **WHEN** a caller deletes the block holding `Last.` together with the id `nope`
- **THEN** the result is an error containing `nope not found` and `Last.` is still there

#### Scenario: The only block of a note

- **WHEN** a caller deletes the block holding `Only line.`, the one block of a note, as agent `a`
- **THEN** the call succeeds and the note holds only the stamp of `a`

### Requirement: Add to-dos under a heading

`append_to_section` takes `docId`, `heading`, `lines` (1 to 50) and optionally `agent`, and SHALL add each line as a new unchecked to-do under that heading without rewriting the note, answering `{success, docId, heading, added, blockIds}` with the id of the to-do each line went into, in order. The heading MUST be matched ignoring case, spaces and punctuation. A `[label](url)` in a line becomes a link. No stamp is added.

#### Scenario: A line for a journal section

- **WHEN** a caller appends `[PERSONAL-1](https://x/1) Fix it` under heading `notes-graph` of note `j1`
- **THEN** one to-do is inserted, the note is not rewritten, and the answer's `blockIds` holds the new to-do's id

#### Scenario: A loosely written heading

- **WHEN** a page has the heading `notes-graph` over one empty to-do, and a caller appends `PERSONAL-1 Do the thing` under `notes graph`
- **THEN** that empty to-do now reads `PERSONAL-1 Do the thing` and every other block is unchanged

### Requirement: Where appended lines go

In a journal section, the lines SHALL go under the heading above its trailing empty to-do and above the section's `todos:` list. On a plain page the first line fills the section's empty to-do when it has one, and the rest go after the section's last block, before the next heading of any level. A heading the note lacks MUST be added as an h2, before an `Inbox` heading when there is one and at the end otherwise.

#### Scenario: A missing heading on a page with Inbox

- **WHEN** a caller appends `A task` under heading `docs` in a note with the headings `notes-graph`, `workflow` and `Inbox`
- **THEN** an h2 `docs` with the to-do `A task` is added between `workflow` and `Inbox`

#### Scenario: A missing heading and no Inbox

- **WHEN** a caller appends `A task` under heading `workflow` in a note that holds only `Just a line.`
- **THEN** the note is `Just a line.`, then an h2 `workflow`, then the to-do `A task`

#### Scenario: Items before a subheading

- **WHEN** the section `notes-graph` holds the to-do `First` and then a subheading `todos:` with the to-do `Later`, and a caller appends `Second` and `Third`
- **THEN** the section reads `First`, `Second`, `Third`, then the subheading and `Later`, and the blocks that were there are unchanged

#### Scenario: A journal section with an earlier task

- **WHEN** the journal section `workflow` holds `PERSONAL-1 Earlier` and an empty to-do under its heading, with its `todos:` list after it, and a caller appends `PERSONAL-2 Next` and `PERSONAL-3 After`
- **THEN** under the heading are `PERSONAL-1 Earlier`, `PERSONAL-2 Next`, `PERSONAL-3 After` and the empty to-do, and the `todos:` list still follows

### Requirement: Link a note under another

`link_document` takes `parentDocId` and `childDocId` and SHALL add a link to the child at the end of the parent note, the same kind of link the app's backlinks and graph are built from, answering `{success: true, parentDocId, childDocId, message: "Document linked successfully"}`. It only adds: no existing link or text is removed. The caller MUST be able to update the parent and read the child; otherwise the answer is `Doc with id <id> not found.` for the one that failed.

#### Scenario: A child the caller cannot read

- **WHEN** a caller who can update the parent but cannot read the child runs `link_document`
- **THEN** the result is the error `Doc with id <childDocId> not found.` and the parent is unchanged

#### Scenario: A parent with two paragraphs

- **WHEN** note `parent-doc` holds `First paragraph.` and `Second paragraph.` and gets a link to `child-doc`
- **THEN** it holds three paragraphs: the two as they were and a new one whose text is a note link to `child-doc`

### Requirement: Other clients see each write at once

Every change to a note's body or title SHALL be saved as a change merged into the note, never as a replacement of it, recorded as last edited by the calling user, and announced to the server's sync so that open editors receive it. Text a person types while the write is made MUST be kept. `delete_document` changes only the workspace's list of notes, and that change is merged and announced the same way.

#### Scenario: Typing while blocks are deleted

- **WHEN** a person types into a note while `delete_blocks` removes other blocks of it
- **THEN** what the person typed is still in the note after the delete
