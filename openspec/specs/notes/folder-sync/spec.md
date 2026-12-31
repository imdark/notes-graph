# folder-sync Specification

## Purpose
Pairs a folder of Markdown files on the person's computer with a workspace, in a Chromium browser, for as long as the tab is open. Each Markdown file in the folder becomes a note, and edits to such a note are written back to its file. The pairing is kept in the file itself, as a `notesgraph-id` line in its frontmatter. Agents that run in the browser can be given tools to list, read, write and delete files in the folder. A change made to a paired file on disk is noticed but, as built, not applied to its note; see the open questions in sources.md.

## Requirements

### Requirement: Folder sync needs a browser that can pick a folder

The workspace settings SHALL have a "Folder sync" page. In a browser without `showDirectoryPicker` the page SHALL read "Not available in this browser" and offer nothing to press, and the sync state is `unsupported`.

#### Scenario: a browser without the picker

- **WHEN** the Folder sync page is opened in a browser that has no `showDirectoryPicker`
- **THEN** it reads "Not available in this browser" and has no "Choose folder" button

### Requirement: One folder is bound per workspace, in this browser only

"Choose folder" SHALL open the browser's folder picker asking for read and write access. The folder chosen is stored as the workspace's binding, replacing an earlier one, and syncing starts. The binding and the record of each paired file are kept in this browser's IndexedDB database `notesgraph-folder-sync` and MUST NOT be synced to the server or to other devices. Closing the picker without choosing changes nothing.

#### Scenario: the picker is dismissed

- **WHEN** the person presses "Choose folder" and closes the picker
- **THEN** the page still reads "No folder bound"

### Requirement: Binding scans the folder for Markdown files

Starting a sync SHALL find every file whose name ends `.md` or `.mdx`, in any case, in the folder and its subfolders down to 12 levels. It MUST skip folders whose name starts with a dot and anything named `.git`, `.obsidian`, `node_modules`, `.trash`, `.DS_Store` or `.notesgraph`. The page reads "Scanning folder…", then "Imported <i>/<n>" as each file is handled, then "<n> file(s) synced".

#### Scenario: a vault with a hidden folder

- **WHEN** the folder holds `a.md`, `notes/b.mdx`, `.obsidian/c.md` and `d.txt`
- **THEN** two files are handled and the page reads "2 files synced"

### Requirement: A file with no note becomes a note and is stamped with its id

A Markdown file that is paired with no note SHALL be imported as a new note from the file's text without any `notesgraph-id` line. The note is titled with the `title` of the file's frontmatter, or without one with the file's name without its extension. The file SHALL then be rewritten with the line `notesgraph-id: <note id>` in its frontmatter: added to the frontmatter the file has, whose other lines are kept, or in a new frontmatter block at the top.

#### Scenario: a file with no frontmatter

- **WHEN** the file `Title.md` reads "# Title", a blank line, "body"
- **THEN** a note titled "Title" exists and the file starts with a frontmatter block holding `notesgraph-id`, followed by "# Title"

#### Scenario: a file with its own frontmatter

- **WHEN** the file `a.md` starts with a frontmatter block holding `title: Mine` and `tags: a, b`
- **THEN** the note is titled "Mine", and after the import the block holds those two lines and the `notesgraph-id` line

#### Scenario: a frontmatter block that holds only the id line

- **WHEN** a file reads a frontmatter block with only a `notesgraph-id` line, then "body", and is imported
- **THEN** the note is made from "body" alone

### Requirement: A file is paired by its id line, then by its path

A file SHALL be taken as paired with the note its `notesgraph-id` line names, and when it has no such line, with the note recorded for its path. A file paired with a note that exists, a note in the trash included, MUST NOT make a second note. A file whose id line names a note that is not in the workspace is imported as a new note and its id line is replaced, never repeated.

#### Scenario: a copy of the vault in a new workspace

- **WHEN** a file stamped `notesgraph-id: doc-1` is scanned in a workspace that has no note `doc-1`
- **THEN** a new note is made and the file holds one `notesgraph-id` line, with the new note's id

#### Scenario: the folder is scanned again

- **WHEN** a folder whose files were all imported is bound a second time
- **THEN** no new notes are made

### Requirement: Edits to a paired note are written to its file

When 1,500 ms have passed since the last edit of any note paired with a file, the paired note edited last SHALL be exported as Markdown and written to its file under a frontmatter block that holds its `notesgraph-id` line. Nothing is written when the export equals the last one synced. A note that is not paired with a file MUST NOT be written to the folder: notes made in the app are not exported.

#### Scenario: two paired notes edited one after the other

- **WHEN** the note of `a.md` is edited, the note of `b.md` is edited 500 ms later, and nothing is edited for 1,500 ms
- **THEN** `b.md` is written and `a.md` is not

#### Scenario: an edit in the app

- **WHEN** the person adds a line to a note imported from `a.md` and edits nothing else for 1,500 ms
- **THEN** `a.md` holds the note's Markdown with the new line and its id line

#### Scenario: a note made in the app

- **WHEN** the person creates a new note while a folder is bound
- **THEN** no file is made for it

### Requirement: Writing a note to its file replaces the file

Writing a paired note to its file SHALL replace the whole file with the id block and the note's Markdown. Frontmatter lines the file had besides the id line are not kept, and the file is not read first: text changed on disk since the last sync is overwritten, with no conflict copy.

#### Scenario: a file edited on disk, then its note edited

- **WHEN** `a.md` is edited on disk while it is watched, and its note is then edited in the app and 1,500 ms pass
- **THEN** `a.md` holds the note's Markdown and the text edited on disk is gone

### Requirement: The folder is watched live or every 4 seconds

After the scan the folder SHALL be watched for changed, added, moved and removed Markdown files: by `FileSystemObserver` where the browser has it, and the page then reads "watching for changes live"; otherwise by a scan every 4,000 ms that compares each file's modification time and size, and the page reads "checking for changes every few seconds". A file whose text equals what was last synced MUST be skipped, and a path the app wrote is ignored until 1,000 ms after the write.

#### Scenario: the app's own write

- **WHEN** the app writes the id line into a newly imported file
- **THEN** the write is not taken as a change and no second note is made

#### Scenario: a file added while watching

- **WHEN** a new file `c.md` appears in the bound folder
- **THEN** a note titled "c" is made and the file is stamped

#### Scenario: a change under a skipped folder, watched live

- **WHEN** the folder is watched by `FileSystemObserver` and a new file `.obsidian/x.md` appears
- **THEN** it is handled as a new file, though a scan would skip it

### Requirement: A file changed on disk does not change its note

When the text of a file paired with an existing note differs from what was last synced, the note's content MUST stay as it is and the record of the last sync is not updated, so the file counts as changed again at every later scan. No second note is made.

#### Scenario: an edit in another editor

- **WHEN** a line is added to `a.md` in another editor while the folder is watched
- **THEN** the note imported from `a.md` does not get the line

### Requirement: A renamed or moved file keeps its note and loses its pairing

When a paired file is renamed or moved inside the folder, the record of its old path SHALL be dropped. At its new path the file is recognised by its id line, so no second note is made, but no record is kept for the new path: later edits of the note are not written to the file.

#### Scenario: a file renamed in the file manager

- **WHEN** `a.md`, paired with a note, is renamed `b.md` while the folder is watched, and the note is then edited
- **THEN** there is still one note, and neither `a.md` nor `b.md` is written

### Requirement: Deleting a file keeps its note

When a paired file is no longer in the folder, its pairing record SHALL be dropped and its note MUST be kept. Later edits of that note are no longer written to the folder.

#### Scenario: a file removed in the file manager

- **WHEN** `a.md` is deleted from the folder while it is watched
- **THEN** the note imported from it is still in the workspace

### Requirement: The note's version is kept when both sides changed

When a paired file's text differs from what was last synced and its note has also changed since then, the note's Markdown SHALL be written beside the file as `<name>.conflict-<time>.md`, the time being an ISO timestamp with ":" and "." replaced by "-", and counted as a conflict. A count above zero at the end of a scan is shown as "<n> conflict(s) resolved by keeping the file on disk. The note's version was saved beside it as a .conflict file — nothing was discarded.".

#### Scenario: both edited while the tab was closed

- **WHEN** `a.md` and its note were both edited since the last sync and the folder is scanned
- **THEN** a file `a.conflict-<time>.md` holds the note's Markdown and the page reports 1 conflict

#### Scenario: the conflict copy at the next scan

- **WHEN** the folder is scanned again and neither `a.md` nor its note has changed in between
- **THEN** the earlier conflict copy, which has no id line, is imported as a new note, and a second conflict copy is written

### Requirement: Unbind forgets the folder and leaves the files

"Unbind" SHALL stop the watch, delete the workspace's binding and every pairing record from the browser, and show "No folder bound". It MUST NOT change or delete any file in the folder or any note.

#### Scenario: unbinding

- **WHEN** the person presses "Unbind" on a folder with 10 synced files
- **THEN** the 10 files and the 10 notes are as they were and the page offers "Choose folder"

### Requirement: Sync resumes when the settings page is opened

Each opening of the Folder sync page SHALL look up the workspace's binding and, when the browser still grants or re-grants access to the folder, scan it and watch it again; nothing else starts the sync after a reload. When access is not granted the state is `needs-permission`: the page shows the folder's name with "Waiting for permission to be re-granted." and a "Reconnect" button, which opens the folder picker and binds the folder then chosen. With no binding the state is `unbound`.

#### Scenario: after a reload

- **WHEN** the tab is reloaded and the person opens the Folder sync page, and the browser no longer grants access
- **THEN** the page shows "Reconnect needed" with a "Reconnect" button

### Requirement: A failed scan is reported

When the scan or the start of the watch fails, the state SHALL be `error` with the failure's message, or "Folder sync failed" when it has none. The page shows the message together with "No folder bound" and "Choose folder". A failure while a change is handled during the watch, or while a note is written to its file, is not shown and leaves the state as it was.

#### Scenario: the folder cannot be read

- **WHEN** reading the folder throws during the scan
- **THEN** the page shows the error's message and offers "Choose folder"

### Requirement: Agents get file tools only when a folder is bound

An agent run in the browser SHALL be offered the tools `list_files`, `read_file`, `write_file` and `delete_file` only when a folder is bound and accessible in this tab, and only those of the four that the agent's own tool list names. A run that uses them is told to read a file before overwriting it. A tool called when no folder is bound in the tab MUST fail with "No folder is bound to this workspace, so file tools are unavailable. Bind one in Settings → Folder sync.".

#### Scenario: an agent that lists only read tools

- **WHEN** a folder is bound and the agent's tools are `list_files` and `read_file`
- **THEN** the run is offered those two tools and not `write_file` or `delete_file`

### Requirement: Tool paths stay inside the bound folder

Every `path` given to a file tool SHALL be a non-empty string, else the call fails with `A "path" string is required.`. A leading "./" and leading slashes are dropped. A path with a ".." segment MUST be refused with `Path "<path>" escapes the bound folder. Use a path inside it.`, and a path that starts `.notesgraph/` with "That path is reserved for sync bookkeeping and backups.".

#### Scenario: a path that climbs out

- **WHEN** `read_file` is called with the path `../secrets.md`
- **THEN** the call fails with `Path "../secrets.md" escapes the bound folder. Use a path inside it.`

### Requirement: list_files and read_file

`list_files` SHALL return the relative paths of the folder's Markdown files, one per line, found by the same rules as the scan, or "The bound folder contains no markdown files.". `read_file` SHALL return the text of the file at the path, of any type, or fail with `No file at "<path>".`.

#### Scenario: an empty folder

- **WHEN** `list_files` is called on a folder with no Markdown files
- **THEN** it returns "The bound folder contains no markdown files."

### Requirement: write_file keeps a backup and imports the file

`write_file` SHALL need a `contents` string, else fail with `A "contents" string is required.`. A file already at the path is backed up first. The file is then created or overwritten, folders on the way being made, and handled at once as a changed file whatever its extension, so a file paired with no note becomes a note and is stamped. The tool answers "Wrote <n> characters to <path>.", also when the browser refused the write.

#### Scenario: a new file

- **WHEN** an agent calls `write_file` with the path `notes/idea.md` and 120 characters of contents
- **THEN** the tool answers "Wrote 120 characters to notes/idea.md.", a note titled "idea" exists and the file carries its id line

#### Scenario: a file that is not Markdown

- **WHEN** an agent calls `write_file` with the path `data.json`
- **THEN** a note titled "data" is made from the contents and a frontmatter block with its id is put at the top of `data.json`

### Requirement: Backups go under .notesgraph/backups

Before `write_file` overwrites a file or `delete_file` deletes one, the file's text SHALL be copied to `.notesgraph/backups/<path with "/" as "__">.<time>.md`, the time being an ISO timestamp with ":" and "." replaced by "-". No backup is made when no file is at the path. The copy is handled as a changed file as well, so the backup of a file with no `notesgraph-id` line becomes a note of its own.

#### Scenario: overwriting a paired file

- **WHEN** an agent calls `write_file` on `notes/a.md`, which exists and carries an id line
- **THEN** a file `.notesgraph/backups/notes__a.md.<time>.md` holds the earlier text and no note is made for it

### Requirement: delete_file keeps a backup and keeps the note

`delete_file` SHALL back the file up, delete the file, drop its pairing record and answer "Deleted <path> (a copy is in .notesgraph/backups).". The note paired with the file MUST be kept. When the file cannot be deleted, as when none is there, the call fails with `Could not delete "<path>".`.

#### Scenario: deleting a synced file

- **WHEN** an agent calls `delete_file` on `a.md`, which is paired with a note
- **THEN** `a.md` is gone, a copy is under `.notesgraph/backups/`, and the note is still in the workspace
