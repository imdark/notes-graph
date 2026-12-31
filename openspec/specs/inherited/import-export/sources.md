# import-export: sources

## Code

- `packages/frontend/core/src/desktop/dialogs/import/index.tsx`: the import dialog: the source list (`importOptions`, `importConfigs`), the states, folders and tags from imports, cloud pick (`CLOUD_IMPORT_ACCEPT`), plugin importers.
- `packages/frontend/core/src/desktop/dialogs/import/google-keep-import.ts`: `isKeepNote`, `keepNoteToMarkdown`.
- `packages/frontend/core/src/desktop/dialogs/import/org-import.ts`: `orgToMarkdown`.
- `packages/frontend/core/src/desktop/dialogs/import/bookmark-import.ts`: `importBookmarks`.
- `packages/frontend/core/src/modules/import/services/import-registry.ts`: `ImportRegistryService`, the list of importers plugins add.
- `packages/frontend/core/src/modules/plugin/services/context-factory.ts`: `ctx.ui.addImporter`, which registers into the registry.
- `packages/frontend/core/src/modules/import/whatsapp/import.ts`: `readWhatsAppExports`, `importWhatsAppExports`, `chatNameFromFileName`, `isWhatsAppExportShare`.
- `packages/frontend/core/src/modules/import/whatsapp/parse.ts`: `parseWhatsAppChat`, `inferDaysFirst`, `splitAttachments`, `looksLikeWhatsAppChat`.
- `packages/frontend/core/src/modules/import/whatsapp/write.ts`: `writeWhatsAppChat`, `planChat`: block ids from content, batches of 500, `reuseSynced` for messages a sync already wrote.
- `packages/frontend/core/src/modules/import/whatsapp/note.ts`: finding, making and opening a chat's note.
- `packages/frontend/core/src/modules/import/whatsapp/note-index.ts`: reading the note's lines back and matching messages to them.
- `packages/frontend/core/src/modules/import/whatsapp/sync.ts`: `syncWhatsAppChat`: writing messages read from WhatsApp for Mac.
- `blocksuite/notesgraph/shared/src/utils/file/filesys.ts`: the file pickers and their accepted types, `openDirectory`.
- `blocksuite/notesgraph/widgets/linked-doc/src/transformers/markdown.ts`: Markdown and Markdown zip import.
- `blocksuite/notesgraph/widgets/linked-doc/src/transformers/zip.ts`: snapshot zip export and import.
- `blocksuite/notesgraph/widgets/linked-doc/src/transformers/index.ts`: the other transformers (Notion, Obsidian, Logseq, Bear, Word, HTML, PDF).
- `packages/frontend/core/src/components/hooks/notesgraph/use-export-page.ts`: `useExportPage`, the per-note exports.
- `packages/frontend/core/src/components/page-list/operation-menu-items/export.tsx`: the export menu and which formats it shows.
- `packages/frontend/core/src/modules/share-menu/view/share-menu/share-export.tsx`: the same exports in the share panel.
- `packages/frontend/core/src/components/root-app-sidebar/index.tsx`: the sidebar's Import and Export buttons, `handleOpenDocs`, `handleExportWorkspace`.
- `packages/frontend/core/src/blocksuite/block-suite-header/menu/index.tsx`: the header menu's import entry.
- `packages/frontend/core/src/modules/at-menu-config/services/index.ts`: the `@` menu's import entry, which inserts links.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/storage/export.tsx`: the desktop full backup and quick export.
- `packages/frontend/core/src/desktop/dialogs/import-workspace/index.tsx`: the desktop workspace database file import.
- `packages/frontend/apps/android/src/app.tsx`: `importSharedChat`, the caller that imports a chat export shared to the Android app.

## Tests

- `packages/frontend/core/src/modules/import/__tests__/whatsapp-parse.spec.ts`: formats, date order, attachment markers.
- `packages/frontend/core/src/modules/import/__tests__/whatsapp-import.spec.ts`: chat names, zips, loose media, the shared-file check.
- `packages/frontend/core/src/modules/import/__tests__/whatsapp-write.spec.ts`: the note layout and re-import.
- `packages/frontend/core/src/modules/import/__tests__/whatsapp-sync.spec.ts`: synced messages in the note, with and without an export, deletes, undo, two devices.
- `packages/frontend/core/src/desktop/dialogs/import/__tests__/google-keep-import.spec.ts`: the Keep conversion.
- `packages/frontend/core/src/desktop/dialogs/import/__tests__/org-import.spec.ts`: the org conversion.
- `tests/notesgraph-local/e2e/import-dialog.spec.ts`: opening the dialog from the sidebar, the header menu and the `@` menu.
- `tests/notesgraph-local/e2e/local-first-export-page.spec.ts`: HTML and Markdown export; both tests are skipped.
- `blocksuite/notesgraph/all/src/__tests__/adapters/markdown.unit.spec.ts`: the Markdown adapter the import and export use.

## Related specs

- `capture/virtual-views`: a WhatsApp chat read live from the desktop app, and which chats sync to a note.
- `capture/web-clipper`: pages filed by the browser extension (`modules/import-clipper`).
- `apps/android-app`: sharing a chat export to the Android app, which calls this import.
- `apps/plugin-platform`: the plugin SDK's `ctx.ui.addImporter`.
- `inherited/doc-organization`: the folders and tags imports create.
- `inherited/blob-storage-and-quota`: where imported files are stored.
- `platform/feature-flags`: `enable_pdfmake_export`.

## Requirements with no test

- An import reports importing, success or failure.
- Single-file sources make one note per file (the adapters are tested; the dialog's wiring is not).
- Folder and archive sources keep their folder structure.
- Google Keep notes are imported with their labels as tags: the labels to tags step and the skipping of trashed notes. The conversion is tested.
- Orgzly notebooks are imported as notes: the folder walk. The conversion is tested.
- Browser bookmarks are imported as one note per folder.
- Markdown, HTML and Word files can be picked from a cloud drive.
- Plugins can add import sources.
- A WhatsApp chat export becomes one note per chat: finding or creating the `WhatsApp: <chat>` note, the "is not a WhatsApp chat export" failure and the failure when only media is picked. Reading the files is tested.
- The chat's name comes from the export's file name: the fallback to the senders, and a file name with no WhatsApp prefix.
- A note can be exported in several formats (the e2e tests are skipped).
- Snapshots and whole-workspace exports.

## Open questions

- After an import, `handleOpenDocs` opens the entry note of a workspace file and then also opens the all-notes list or the first note, because the first branch does not return. The same code is in the sidebar and in the header menu.
- The Bear source is labelled `.bear2bk` and its error names a `.bear2bk` file, but its picker is the zip picker, which filters on `.zip`. Whether a `.bear2bk` file can be picked depends on the browser's picker.
- The local folder source takes only `.md`, while the Markdown files source also takes `.markdown`.
- A comment in the import dialog says the local folder import keeps the picked folder as a sidebar folder. With the folder picker of Chrome and the desktop app the paths start inside the picked folder, so it is not recreated and its top-level notes go into no folder; only the fallback file input, used where that picker is missing, includes it. The spec states the first case. Which is intended is undecided.
- A plugin importer's file picker has no cancel handling, so cancelling it leaves the dialog on the source list with no "no file selected" failure, unlike the built-in sources.
- The chat note is found by its title alone. Two chats with the same name share one note, and renaming the note makes the next import create a new one.
- A synced message is matched to an exported one by the minute in this browser's time zone. An export made in another time zone does not match, and its messages would be in the note twice.
- A message an import wrote is not blanked when it is deleted in WhatsApp; only synced ones are.
- The day and month order falls back to the device's locale, so one export with only ambiguous dates can be dated differently on two devices; the block ids do not depend on it, so a re-import still matches.
- Importing a shared note as a template (`modules/import-template`, the `/template/import` route) is not specified here or elsewhere.
- Keep attachments and Notion image icons are not imported; the code marks both as follow-ups.
