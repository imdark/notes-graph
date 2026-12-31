# doc-organization: sources

## Code

- `packages/frontend/core/src/desktop/workbench-router.ts`: the routes `/all`, `/collection`, `/collection/:collectionId`, `/tag`, `/tag/:tagId`, `/trash`.
- `packages/frontend/core/src/desktop/pages/workspace/all-page/all-page.tsx`: `AllPage`: `DefaultDisplayPreference` per view, the trash and empty-journal filters, Escape leaving selection, `handleSaveFilters`.
- `packages/frontend/core/src/desktop/pages/workspace/all-page/pinned-collections.tsx`: the pinned collections bar on All docs: select, unpin (which selects the one before), add a filter, open the collection editor.
- `packages/frontend/core/src/components/explorer/docs-view/docs-list.tsx`: `DocsExplorer`: selection mode, the floating toolbar, the bulk delete confirmation.
- `packages/frontend/core/src/components/explorer/context.ts`: `createDocExplorerContext`, the list's selection and display state.
- `packages/frontend/core/src/modules/doc/entities/record.ts`: `DocRecord.moveToTrash` and `restoreFromTrash` (the `trash` and `trashDate` meta).
- `packages/frontend/core/src/components/hooks/notesgraph/use-block-suite-meta-helper.ts`: `removeToTrash`, `restoreFromTrash`, `permanentlyDeletePage`.
- `packages/frontend/core/src/desktop/pages/workspace/trash-page.tsx`: `TrashPage`: the trashed list, restore, the "Delete permanently?" dialog, the owner and admin check on the toolbar for selected rows.
- `packages/frontend/core/src/components/explorer/docs-view/quick-actions.tsx`: `QuickRestore` and `QuickDeletePermanently`, the row buttons on the Trash page and their `Doc_Delete` check.
- `packages/frontend/core/src/components/page-list/components/list-floating-toolbar.tsx`: `ListFloatingToolbar`, which shows restore and delete only when they are passed in.
- `packages/frontend/core/src/components/pure/trash-page-footer/index.tsx`: the footer of an opened trashed note (`page-restore-button`, permanent delete).
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/detail-page.tsx`: makes a trashed note read-only and shows the footer.
- `packages/frontend/core/src/modules/organize/stores/folder.ts`: `FolderStore`: `createFolder`, `createLink`, `moveNode`, `removeFolder`, `isAncestor`.
- `packages/frontend/core/src/modules/organize/entities/folder-node.ts`: `FolderNode`: children, ordering, the folders-only top level.
- `packages/frontend/core/src/desktop/components/navigation-panel/nodes/folder/index.tsx`: the folder row and its menu in the sidebar.
- `packages/frontend/core/src/modules/tag/stores/tag.ts`: `TagStore`: tag options in the workspace's root document, `removeTagOption` (removes the tag from every note).
- `packages/frontend/core/src/modules/tag/entities/tag.ts`: `Tag`: `tag`, `untag`, `rename`, `changeColor`.
- `packages/frontend/core/src/modules/tag/view/delete-tag-modal.tsx`: the delete tag confirmation.
- `packages/frontend/core/src/desktop/pages/workspace/all-tag/index.tsx`: the `/tag` page.
- `packages/frontend/core/src/desktop/pages/workspace/tag/index.tsx`: the `/tag/:tagId` page.
- `packages/frontend/core/src/modules/collection/stores/collection.ts`: `CollectionStore`: collections in the workspace `setting` map, create, update, delete, the migration of old filter lists.
- `packages/frontend/core/src/modules/collection/entities/collection.ts`: `Collection.watch` (rules, allow list, no trash, no empty journal), `addDoc`, `removeDoc`.
- `packages/frontend/core/src/modules/collection/services/pinned-collection.ts`: `PinnedCollectionService`, the pinned collections and their order.
- `packages/frontend/core/src/modules/collection-rules/services/collection-rules.ts`: `CollectionRulesService.watch`, which evaluates filters, grouping and ordering.
- `packages/frontend/core/src/desktop/pages/workspace/all-collection/index.tsx`: the `/collection` page.
- `packages/frontend/core/src/desktop/pages/workspace/collection/index.tsx`: the `/collection/:collectionId` page.
- `packages/frontend/core/src/modules/favorite/stores/favorite.ts`: `FavoriteStore`: favorites in the per-user database, keys `<type>:<id>`.
- `packages/frontend/core/src/modules/favorite/entities/favorite-list.ts`: `FavoriteList`: `toggle`, `add` (top by default), `reorder`.
- `packages/frontend/core/src/modules/favorite/constant.ts`: `FavoriteSupportType`: `collection`, `doc`, `tag`, `folder`.
- `packages/frontend/core/src/modules/special-tags/services/special-tags.ts`: `SpecialTagsService`: `start` (2000 ms debounce), `apply`, `notParentIds$`.
- `packages/frontend/core/src/modules/special-tags/constants.ts`: `SPECIAL_TAGS`: the four tags' ids, names and search words.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flag `enable_special_tags`.

## Tests

- `tests/notesgraph-local/e2e/all-page.spec.ts`: All docs loads, creates a note, selection mode and Escape, bulk delete of two and three notes, select all, create and delete a tag.
- `tests/notesgraph-local/e2e/local-first-trash-page.spec.ts`: a deleted note is found in the trash.
- `tests/notesgraph-local/e2e/local-first-restore-page.spec.ts`: restore from the Trash page.
- `tests/notesgraph-local/e2e/local-first-delete-page.spec.ts`: permanent delete and the empty trash text.
- `tests/notesgraph-local/e2e/local-first-show-delete-modal.spec.ts`: the delete dialog from an opened note.
- `tests/notesgraph-local/e2e/drag-page.spec.ts`: dragging notes and collections to Favorites, to a collection and to Trash; reordering Favorites.
- `tests/notesgraph-local/e2e/local-first-collections-items.spec.ts`: create a collection from the sidebar, add a note, trash the note, rename and delete the collection.
- `tests/notesgraph-local/e2e/local-first-favorite-page.spec.ts`: favorite and unfavorite a note from its menu.
- `tests/notesgraph-local/e2e/local-first-favorites-items.spec.ts`: a favorite note is listed in the sidebar's Favorites.
- `tests/notesgraph-mobile/e2e/explorer-folder.spec.ts`: create a folder, a sub folder, and rename a folder.
- `packages/frontend/core/src/modules/special-tags/__tests__/special-tags.spec.ts`: tagging each kind once, a removed tag, the flag off, which notes are never parents.

## Related specs

- `notes/sidebar-layout`: which sidebar sections (Favorites, Organize, Tags, Collections, Trash) are shown and in what order.
- `notes/note-graph`: the note tree built from links, and parent suggestions that leave special-tagged notes out.
- `notes/journal`: journal pages, which All docs and collections leave out while empty.
- `notes/duplicate-notes`: the Duplicates page, which leaves record notes out.
- `inherited/quick-search`: the `is:journal`, `is:conversation`, `is:calendar` and `is:idea` search words.
- `notes/bulk-note-edits`: other actions on several selected notes.
- `inherited/accounts-workspaces-sharing`: workspace owner and admin roles.
- `inherited/local-first-sync`: how the workspace's and the user's data reach other devices.
- `platform/feature-flags`: how `enable_special_tags` is turned on and off.

## Requirements with no test

- A trashed note opens read-only: no test opens a trashed note.
- Filters on All docs are saved as a pinned collection: no test saves filters or selects a pinned collection.
- Folders hold folders and links to notes, tags and collections: the mobile test covers create, sub folder and rename; moving, the move checks and what deleting a folder removes have no test.
- Restore and permanent delete on the Trash page need permission: no test; the tests run as the owner of a local workspace.
- Tags label notes: tagging a note and the `/tag/:tagId` page are not covered by the tests listed.
- Favorites are a personal, ordered list: no test shows that favorites are per user.
- A collection is a saved set of notes: rule matching has no end-to-end test here.

## Open questions

- `tests/notesgraph-local/e2e/local-first-favorites-items.spec.ts` marks two tests `fixme` with the note "App bug: a Favorites row never expands to its linked docs". Is a favorite note meant to expand to the notes it links to?
- `packages/frontend/core/src/modules/favorite/stores/favorite.ts` documents the key's type as "collection | doc | tag", but `folder` is accepted too.
- The trash keeps a `trashDate` on each note, but nothing in the web app's code reads it or removes old trashed notes. Is the trash meant to empty itself?
- `packages/frontend/core/src/desktop/pages/workspace/all-page/all-page.tsx` has code that saves the filters into the selected collection, but adding a filter always deselects the collection, so nothing reaches it. Is saving filters into a pinned collection meant to work?
- Special tags sit in their own module and are specified here because they are tags; no capability in the index names them as its own.
