# import-export Specification

## Purpose
Bringing notes in from files and other apps, and getting notes out as files. The import dialog and most of its sources, and the per-note exports, come from the upstream project and are specified coarsely. Built here: the Google Keep, Orgzly, bookmarks, local folder and WhatsApp imports, importers added by plugins, picking a file from a cloud drive, and the whole-workspace export in the sidebar. A WhatsApp chat shown live from the desktop app is in `capture/virtual-views`; pages filed by the browser extension are in `capture/web-clipper`.

## Requirements

### Requirement: The import dialog offers a fixed list of sources

The import dialog SHALL offer: Markdown files (`.md`, `.markdown`, several at once), a Markdown zip with media, a local folder, Google Keep, Orgzly, WhatsApp, HTML files (several at once), browser bookmarks, Notion (a zip), Obsidian (a folder), Logseq (a folder), Bear (a backup file), Word (`.docx`) and a snapshot zip. The desktop app SHALL also offer a workspace database file. The dialog opens from the sidebar, a note's header menu and the `@` menu.

#### Scenario: opened from the sidebar

- **WHEN** a person clicks the sidebar's import button (`slider-bar-import-button`)
- **THEN** the import dialog (`import-dialog`) is shown, and closing it hides it

#### Scenario: opened from the @ menu

- **WHEN** a person types `@` in a note and picks the import entry
- **THEN** the import dialog is shown

### Requirement: An import reports importing, success or failure

After files are picked the dialog SHALL show an importing state that cannot be closed, then success or the failure's message with a Retry button that returns to the list. Picking nothing SHALL fail with the "no file selected" message. A source that takes a folder SHALL first show which folder to choose. On closing after a success the app SHALL open the imported note, or the all-notes list when several came in; from the `@` menu it SHALL insert a link to each imported note instead.

#### Scenario: nothing is picked

- **WHEN** a person chooses a source and cancels the file picker
- **THEN** the dialog shows the failure state with the "no file selected" message and a Retry button

#### Scenario: a folder source

- **WHEN** a person chooses Obsidian
- **THEN** the dialog shows instructions and a "Select folder" button before any folder picker opens

### Requirement: Single-file sources make one note per file

Each picked Markdown, HTML or Word file SHALL become one note. A Markdown note SHALL be titled from its front matter `title` or `name`, else from the file name without its extension. A snapshot zip SHALL be imported as the notes it holds. The local folder source SHALL import only the folder's `.md` files.

#### Scenario: two Markdown files

- **WHEN** a person imports `a.md` and `b.md`
- **THEN** two notes are created, titled `a` and `b` unless their front matter gives a title

### Requirement: Folder and archive sources keep their folder structure

The Markdown zip, Notion, Logseq, Bear, local folder and Orgzly imports SHALL recreate the source's folders as sidebar folders and link each imported note into its folder. Notion page emoji and Obsidian note emoji SHALL become the notes' icons; a Notion image icon is not imported. Bear tags SHALL become tags named by their first segment (`privat/bike` gives `privat`), reusing an existing tag whose name matches without regard to case.

#### Scenario: a local folder with a subfolder

- **WHEN** a person picks a folder that holds `work/plan.md`
- **THEN** a note `plan` is created and linked inside a sidebar folder `work`

### Requirement: Google Keep notes are imported with their labels as tags

The Google Keep source SHALL read every `.json` file of the picked Takeout folder that has the shape of a Keep note, skip trashed notes and files that are not valid JSON, and create one note each: a checklist becomes to-do items, web links become a link list, and attachments are named but not imported. The note title SHALL be the Keep title, else its first line, else `Untitled`. Each Keep label SHALL become a tag on the note, reusing an existing tag whose name matches without regard to case.

#### Scenario: a checklist note

- **WHEN** a Keep note titled `Todo` has the items `done thing` (checked) and `open thing` (unchecked)
- **THEN** the imported text is `- [x] done thing` and `- [ ] open thing`

#### Scenario: an untitled note

- **WHEN** a Keep note has no title and the text `first line` then `second`
- **THEN** the note is titled `first line`

#### Scenario: JSON that is not a Keep note

- **WHEN** the folder holds a JSON file with only `{foo: "bar"}`, or only a `title`
- **THEN** the file is skipped

### Requirement: Orgzly notebooks are imported as notes

The Orgzly source SHALL import every `.org` file of the picked folder as one note titled from `#+TITLE:`, else the file name. Headlines SHALL become headings by level (at most 6); a headline with a TODO keyword (`TODO`, `NEXT`, `STARTED`, `WAITING`, `HOLD`, `SOMEDAY`, `LATER`) an unchecked to-do; one with `DONE`, `CANCELLED` or `CANCELED` a checked one; trailing `:tags:` become `#tags`; `PROPERTIES` and `LOGBOOK` drawers are dropped; `SCHEDULED`, `DEADLINE` and `CLOSED` lines become quotes.

#### Scenario: task headlines

- **WHEN** a notebook holds `* Project`, `** TODO Buy milk` and `** DONE Ship it`
- **THEN** the note has the heading `Project`, an unchecked `Buy milk` and a checked `Ship it`, both indented one level

#### Scenario: tags on a headline

- **WHEN** a headline is `* Trip planning :travel:todo:`
- **THEN** the heading reads `Trip planning #travel #todo`

### Requirement: Browser bookmarks are imported as one note per folder

The bookmarks source SHALL take one bookmarks `.html` file in the format browsers export, create a root note titled `Bookmarks` and one note per bookmark folder, put each bookmark in its folder's note as a bookmark card, and link each subfolder's note from its parent's note. A folder with no name SHALL be titled `Folder`.

#### Scenario: a folder of bookmarks

- **WHEN** the file has a folder `Reading` with two bookmarks
- **THEN** a note `Reading` holds two bookmark cards and the `Bookmarks` note links to it

### Requirement: Markdown, HTML and Word files can be picked from a cloud drive

When the server's configuration gives a companion address, the Markdown, HTML and Word sources SHALL each show a "from cloud" button that opens the cloud file picker limited to that source's extensions (`.md,.markdown`; `.html,.htm`; `.docx`) and imports the files it returns. Sources that take a zip or a folder SHALL NOT show the button.

#### Scenario: no companion address

- **WHEN** the server's configuration has no companion address
- **THEN** no source shows the "from cloud" button

### Requirement: Plugins can add import sources

The import dialog SHALL list every importer a plugin has registered after the built-in sources, with its label and icon. Choosing one SHALL open a file picker with the importer's `accept` and `multiple` settings, run the importer on the files, and show the same importing, success and failure states. A registration SHALL be removable, after which the source is no longer listed.

#### Scenario: a plugin importer returns notes

- **WHEN** a plugin's importer returns `docIds` for the files it was given
- **THEN** the dialog shows success and, on closing, the app opens the first of those notes when there is one, or the all-notes list when there are several

### Requirement: A WhatsApp chat export becomes one note per chat

The WhatsApp source SHALL take a chat's exported `.txt`, with any loose media files picked beside it, or a `.zip` that holds the chat text and its media, several at once. Each chat SHALL go into a note titled `WhatsApp: <chat>`: the existing note with that title that is not in the trash, else a new one. Every file SHALL be checked before anything is written. A zip with no chat SHALL fail with "<file> has no WhatsApp chat in it", text with no messages with "<file> is not a WhatsApp chat export".

#### Scenario: an iOS zip

- **WHEN** `WhatsApp Chat - Family.zip` holds `_chat.txt`, a photo and a `notes.txt` that is not a chat
- **THEN** the chat is named `Family`, its text is `_chat.txt`, and the photo and `notes.txt` are its media

#### Scenario: a text file with loose media

- **WHEN** `WhatsApp Chat with Sam.txt` is picked together with `PTT-20260102-WA0002.opus`
- **THEN** the chat is named `Sam` and the voice note is its media, typed `audio/ogg`

#### Scenario: a zip with no chat

- **WHEN** `photos.zip` holds only `a.txt` with the text `hello`
- **THEN** the import fails with "photos.zip has no WhatsApp chat in it"

#### Scenario: only media is picked

- **WHEN** only a photo is picked, with no `.txt` and no `.zip`
- **THEN** the import fails with "Pick a WhatsApp chat export: its .txt file or .zip"

### Requirement: Messages synced from WhatsApp for Mac go into the same note

Messages of a chat that syncs from WhatsApp for Mac (`capture/virtual-views`) SHALL be written into the chat's note in the layout an import uses: a heading per day and a line `<HH:mm> <sender>: <text>`, each at its place in time. A message's block id MUST come from the chat's id and WhatsApp's message id, so a message is written once however often it is read. A synced message and an imported one count as the same when their day, minute, sender and text match, one for one, whichever came first.

#### Scenario: Sync after an import

- **WHEN** a chat's export was imported and the same chat is then synced
- **THEN** only the messages the export lacks are added

#### Scenario: Import after a sync

- **WHEN** an export of a synced chat is imported
- **THEN** its files and system lines are added and no message is repeated

#### Scenario: The same words twice

- **WHEN** a person sends `ok` twice within a minute
- **THEN** the note has two lines

### Requirement: Later changes by a WhatsApp sync

A synced message that is then deleted in WhatsApp SHALL read `Deleted message` in the note. Nothing a sync writes MUST go on the undo stack.

#### Scenario: A message is deleted

- **WHEN** a synced message is deleted in WhatsApp and the chat is synced again
- **THEN** its line keeps the time and sender and reads `Deleted message`

### Requirement: The chat's name comes from the export's file name

The chat name SHALL be the text of the file's name after `WhatsApp Chat - ` (iOS) or `WhatsApp Chat with ` and its forms in other languages (Android), without a trailing ` (1)` of a second download; a name with no such prefix SHALL be used whole, without its extension. In a zip, a chat text named that way SHALL win over the zip's own name. For `_chat.txt` or `chat.txt` the name SHALL be the sender of the opening encryption notice, else the first 3 senders joined by commas, else `Chat`.

#### Scenario: names from file names

- **WHEN** the files are `WhatsApp Chat with Mom.txt`, `WhatsApp Chat - Family Trip.zip`, `WhatsApp Chat with Mom (1).zip` and `WhatsApp Chat mit Oma.txt`
- **THEN** the chats are named `Mom`, `Family Trip`, `Mom` and `Oma`

#### Scenario: a renamed zip

- **WHEN** `export.zip` holds `WhatsApp Chat with Sam.txt`
- **THEN** the chat is named `Sam`

### Requirement: Android and iOS chat formats and date orders are read

The import SHALL read Android lines (`31/12/25, 21:41 - Name: text`) and iOS lines (`[31/12/25, 21:41:05] Name: text`), with 24-hour or AM/PM times, direction marks, and dates written day first, month first or year first. A line without a timestamp SHALL continue the message above it. A line with no sender SHALL be a system line. Day or month first SHALL be inferred from the file's dates, and from the device's locale when the dates cannot settle it.

#### Scenario: an Android export

- **WHEN** the text has `31/12/25, 21:42 - Sam: Same to you` followed by the lines `see you tomorrow`, an empty line and `bring snacks`
- **THEN** that is one message from `Sam` on 2025-12-31 with all four lines as its text

#### Scenario: month-first dates

- **WHEN** the text has `12/31/25, 9:41 PM - Alex: hi` and `1/1/26, 12:01 AM - Alex: Happy new year`
- **THEN** the messages are dated 2025-12-31 and 2026-01-01

#### Scenario: a system line with a colon in quotes

- **WHEN** a line reads `01/01/26, 09:07 - Alex changed the subject from "Trip" to "Trip: day 2"`
- **THEN** it is a system line with no sender

### Requirement: A chat note has a heading per day and a line per message

The chat note SHALL hold, in file order, a level-2 heading with each day's date as `YYYY-MM-DD`, then one paragraph per message reading `<time> <sender>: <text>` with the sender in bold. A system line SHALL be in italics with no sender. Web addresses SHALL be links. An attachment SHALL be placed where its marker was: an image block for an image, else an attachment block, embedded for video and audio. A marker whose file is not in the export SHALL read `<file name> (not in this export)`.

#### Scenario: a first export with a photo

- **WHEN** an export has two messages on 31/12/25 and one on 01/01/26 that attaches `IMG-20260101-WA0001.jpg` with the caption `Fireworks`, and the photo is supplied
- **THEN** the note reads `2025-12-31`, the two messages, `2026-01-01`, `09:05 Alex:`, an image block, then `Fireworks`

#### Scenario: the photo is not supplied

- **WHEN** the same export is imported without its media
- **THEN** the note holds the line `IMG-20260101-WA0001.jpg (not in this export)` where the photo would be

### Requirement: Importing a chat again adds only what is new

Importing a later export of a chat into its note SHALL add only the messages the note lacks, each after the message before it in the chat, and SHALL leave what is already there, and anything a person wrote below the chat, in place. Identical messages from one sender in one minute SHALL each be kept once. A file that a later export includes SHALL replace its "not in this export" line, and an export made with media SHALL add its files to the messages an export without media wrote.

#### Scenario: the same export twice

- **WHEN** an export of 3 messages is imported twice
- **THEN** the second import reports 0 added and 3 existing, and the note's blocks are unchanged

#### Scenario: a later export

- **WHEN** a later export with 2 more messages is imported after a person wrote `my own note` under the chat
- **THEN** 2 are added and 3 existing, the new messages follow the old ones, and `my own note` stays last

#### Scenario: a long chat

- **WHEN** a chat of 1100 messages over 3 days is imported twice
- **THEN** the note holds 3 day headings and the 1100 messages once each, in order

### Requirement: A note can be exported in several formats

A note's export menu SHALL offer HTML, Markdown, copy as Markdown, and a snapshot; in page mode also PNG and print; and PDF only in page mode with the `enable_pdfmake_export` flag on (off by default). HTML and Markdown SHALL download `<title>.html` or `<title>.md` (`Untitled` with no title), or `<title>.zip` holding `index.html` or `index.md` and the note's files when it has any. Copy as Markdown SHALL put the Markdown on the clipboard. A failure SHALL show an export error notice.

#### Scenario: a canvas note

- **WHEN** a person opens the export menu of a note in edgeless mode
- **THEN** PNG, PDF and print are not offered

### Requirement: Snapshots and whole-workspace exports

A snapshot export SHALL download `<workspace id>.bs.zip` holding one `<title>-<id>.snapshot.json` per note and an `assets` folder with the notes' files; a file that cannot be read is left out. The sidebar's Export button SHALL export every note of the workspace this way and report success or failure. The desktop app's workspace settings SHALL offer saving the workspace as a database file: for a cloud workspace after a full download of its notes and files, or as a quick export without it.

#### Scenario: export from the sidebar

- **WHEN** a person clicks the sidebar's Export button (`slider-bar-export-workspace-button`)
- **THEN** every note is loaded and one `<workspace id>.bs.zip` is downloaded, and a success notice is shown
