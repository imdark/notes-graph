# folder-sync: sources

## Code

- `packages/frontend/core/src/modules/folder-sync/services/folder-sync.ts`: `FolderSyncService`: bind, resume, unbind, the scan, file to note, note to file, conflict copies, the states, and the calls the agent tools use.
- `packages/frontend/core/src/modules/folder-sync/stores/folder-sync-store.ts`: `FolderSyncStore`: the IndexedDB database `notesgraph-folder-sync`, its `bindings` and `entries` stores.
- `packages/frontend/core/src/modules/folder-sync/utils/fs-access.ts`: the folder picker, the permission check, `walkMarkdownFiles` and its skip list, read, write and delete, `observeFolder` (live or every 4000 ms).
- `packages/frontend/core/src/modules/folder-sync/utils/markdown-file.ts`: `readDocId`, `stampDocId`, `stripDocId`: the `notesgraph-id` frontmatter line; `hashText`; `titleFromFileName`; `isMarkdownPath`.
- `packages/frontend/core/src/modules/folder-sync/index.ts`: registers the service and store for a workspace.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/folder-sync/index.tsx`: the Folder sync settings page and its texts.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/index.tsx`: lists the page as `workspace:folder-sync`.
- `packages/frontend/core/src/modules/agents/services/file-tools.ts`: `AgentFileToolsService`: the four file tools, the path rules, the backups, the replies.
- `packages/frontend/core/src/modules/agents/services/executor.ts`: offers the file tools to a run when a folder is bound and the agent lists them.
- `packages/frontend/core/src/modules/agents/services/tool-protocol.ts`: `FILE_TOOL_RULES`: what a run with file tools is told.
- `blocksuite/notesgraph/widgets/linked-doc/src/transformers/markdown.ts`: `importMarkdownToDoc` and `docToMarkdown`: the import, which titles the note from the frontmatter `title` before the file name, and the export, which writes no frontmatter.

## Tests

- `packages/frontend/core/src/__tests__/folder-sync-utils.spec.ts`: the id line: stamping with and without frontmatter, replacing an id, stripping it, reading it; a safe file name from a title.

## Related specs

- `agents/agent-definitions`: an agent's tool list, which names the file tools it may use.
- `agents/agent-run-lifecycle`: the in-browser agent run that calls the tools.
- `inherited/import-export`: the Markdown import and export the sync uses, and what else a file's frontmatter sets on the new note.
- `inherited/doc-organization`: the notes that files become.
- `inherited/local-first-sync`: how notes themselves are stored and synced; the folder binding is outside it.

## Requirements with no test

- Folder sync needs a browser that can pick a folder.
- One folder is bound per workspace, in this browser only.
- Binding scans the folder for Markdown files.
- A file with no note becomes a note and is stamped with its id: the stamping of the text is tested; the import, the title and the rewrite of the file are not.
- A file is paired by its id line, then by its path: reading and replacing the id line are tested; the pairing is not.
- Edits to a paired note are written to its file.
- Writing a note to its file replaces the file.
- The folder is watched live or every 4 seconds.
- A file changed on disk does not change its note.
- A renamed or moved file keeps its note and loses its pairing.
- Deleting a file keeps its note.
- The note's version is kept when both sides changed.
- Unbind forgets the folder and leaves the files.
- Sync resumes when the settings page is opened.
- A failed scan is reported.
- Agents get file tools only when a folder is bound.
- Tool paths stay inside the bound folder.
- list_files and read_file.
- write_file keeps a backup and imports the file.
- Backups go under .notesgraph/backups.
- delete_file keeps a backup and keeps the note.

## Open questions

- The service's comments and the settings page ("edits flow both ways") say a changed file's text replaces its note's content. `folder-sync.ts` looks for the note's content block by the flavour `affine:note`, which this code base does not have (it is `notesgraph:note`), so nothing is replaced and the file's new hash is not recorded. Is this a bug to fix, and is replacing the note the behaviour wanted?
- A file edited on disk is overwritten by its note's Markdown at the note's next edit, with no conflict copy. Should writing a note to its file first check whether the file changed?
- The settings page says renaming or moving a file "keeps it paired with the same note". As built the note is kept but no record is made for the new path, so the note is no longer written to the file. Which is meant?
- The settings page says of a conflict that it was "resolved by keeping the file on disk". As built the note keeps its own text and overwrites the file at its next edit. Which side is meant to win?
- A conflict copy is a Markdown file with no id line, so a later scan imports it as a new note, and a new copy is written at every scan while the file and the note stay different. Should conflict copies be left out of the scan?
- Writing a note back drops the frontmatter lines the file had (a `title`, `tags`), while the import and the tests take care to keep them. Should they be kept?
- The 1,500 ms wait is one timer for all notes, so of two paired notes edited within 1,500 ms only the one edited last is written. Should each note have its own wait?
- The service's comment says the sync resumes "on startup"; as built it resumes only when the Folder sync page is opened, and the agent file tools are unavailable until then. Should it resume when the workspace opens?
- "Reconnect" opens the folder picker; it does not ask the browser to re-grant the stored folder. Picking a different folder binds that one and leaves the old folder's records in the database. Should it re-grant the stored folder, and clear the records when another is picked?
- The settings page says "Only .md files sync"; `.mdx` files are synced too. Which is meant?
- The live watch does not apply the skip list that the scan and the 4 second check apply. Should it?
- `write_file` imports the file it wrote whatever its name, and backups are imported the same way. Should only Markdown files be imported, and backups never?
- `write_file` answers "Wrote <n> characters" even when the write failed; the error `Could not write "<path>".` is in the code but cannot be reached. Should a failed write be reported?
- Conflicts found while watching do not update the count on the page, and errors while watching are dropped though the code says they are "reported through status$". Should they be shown?
- A file whose id line names a note in the trash is treated as paired with that note. Should it make a new note, or restore the old one?
- The scan skips an entry named `.DS_Store` or `node_modules` whether it is a file or a folder. Is skipping a Markdown file named so intended?
