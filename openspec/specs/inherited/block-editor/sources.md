# block-editor: sources

## Code

- `blocksuite/notesgraph/model/src/blocks/paragraph/paragraph-model.ts`: the paragraph block, its types and defaults.
- `blocksuite/notesgraph/model/src/blocks/list/list-model.ts`: the list block, its types and defaults.
- `blocksuite/notesgraph/model/src/blocks/index.ts`: the other block models (code, divider, callout, table, image, attachment, bookmark, latex, embeds).
- `blocksuite/notesgraph/blocks/paragraph/src/markdown.ts`: the heading and quote shortcuts.
- `blocksuite/notesgraph/blocks/list/src/markdown.ts`: the list and to-do shortcuts.
- `blocksuite/notesgraph/blocks/code/src/markdown.ts`: the code block shortcut.
- `blocksuite/notesgraph/blocks/divider/src/markdown.ts`: the divider shortcut.
- `blocksuite/notesgraph/inlines/preset/src/markdown.ts`: inline Markdown for bold, italic, strikethrough, underline and code (and the task-line rules that belong to `notes/task-lines`).
- `blocksuite/notesgraph/inlines/link/src/markdown.ts`: inline Markdown for a link.
- `blocksuite/notesgraph/rich-text/src/rich-text.ts`: runs the Markdown rules on space and Enter; pastes a URL as a link where it handles the clipboard (table cells); the triple-click option.
- `blocksuite/notesgraph/inlines/preset/src/command/config.ts`: the text styles and their keys (`textFormatConfigs`).
- `blocksuite/notesgraph/inlines/preset/src/keymap/format.ts`: binds the style keys; skips read-only pages.
- `blocksuite/notesgraph/inlines/preset/src/keymap/bracket.ts`: bracket wrapping and `[[selection]]` to a new linked note (`tryConvertToLinkedDoc`).
- `blocksuite/notesgraph/widgets/toolbar`: the formatting toolbar shown over a selection.
- `blocksuite/notesgraph/widgets/slash-menu/src/widget.ts`: opens the slash menu on `/`.
- `blocksuite/notesgraph/widgets/slash-menu/src/slash-menu-popover.ts`: filtering, keys and closing of the slash menu.
- `blocksuite/notesgraph/widgets/slash-menu/src/config.ts`: the date and line action items.
- `blocksuite/notesgraph/widgets/slash-menu/src/utils.ts`: item ordering by group and the date formats.
- `blocksuite/notesgraph/blocks/note/src/configs/slash-menu.ts`: the Basic, List, Align and Style items.
- `blocksuite/notesgraph/blocks/code/src/configs/slash-menu.ts`: turns the slash menu off in code blocks (tables and databases do the same in their own `configs/slash-menu.ts`).
- `blocksuite/notesgraph/blocks/paragraph/src/paragraph-keymap.ts`: Enter, Backspace, Tab and Shift+Tab in a paragraph.
- `blocksuite/notesgraph/blocks/list/src/list-keymap.ts`: the same keys in a list item.
- `blocksuite/notesgraph/blocks/list/src/commands/split-list.ts`: Enter in a list item, with and without text (`splitListCommand`).
- `blocksuite/notesgraph/blocks/list/src/commands/list-to-paragraph.ts`: Backspace at the start of a list item.
- `blocksuite/notesgraph/blocks/list/src/commands/indent-list.ts`: indent, opening a collapsed item it moves into.
- `blocksuite/notesgraph/blocks/list/src/commands/dedent-list.ts`: outdent, opening a collapsed item that takes items in.
- `blocksuite/notesgraph/blocks/note/src/commands/dedent-block.ts`: outdent of selected blocks, with the same rule.
- `blocksuite/notesgraph/shared/src/utils/collapsed/paragraph.ts`: which blocks a collapsed heading hides (`calculateCollapsedSiblings`).
- `blocksuite/notesgraph/components/src/toggle-button/toggle-button.ts`: the collapse toggle, the "…" pill and the click area that expands (`pillWidth`).
- `blocksuite/notesgraph/blocks/root/src/clipboard/page-clipboard.ts`: paste on a page: URLs to cards (`_pasteUrlsAsBookmarks`), a URL to a link (`_pasteUrlAsLink`), cut of a whole line.
- `blocksuite/framework/std/src/inline/components/v-line.ts`: triple-click selection.
- `blocksuite/notesgraph/widgets/linked-doc/src/widget.ts`: the `@`, `[[` and `【【` triggers of the note link menu.
- `blocksuite/notesgraph/blocks/code/src/code-block.ts`: the code block; shows a preview by default when the language's preview asks for it; line selection on triple-click.
- `blocksuite/notesgraph/blocks/code/src/sgf-language.ts`: `sgf` as a code language.
- `packages/frontend/core/src/blocksuite/view-extensions/code-block-preview/index.ts`: registers the Go board preview behind `enable_sgf_go_board`.
- `packages/frontend/core/src/blocksuite/view-extensions/code-block-preview/sgf-preview.ts`: the Go board frame, redraw delay and write-back.
- `packages/frontend/core/src/modules/ai-local/utils/besogo-embed.ts`: builds the board's page.
- `blocksuite/notesgraph/blocks/attachment/src/utils.ts`: `.sgf` files up to 512 KiB become code blocks (`isSgfFile`, `addSiblingAttachmentBlocks`).
- `blocksuite/notesgraph/blocks/attachment/src/model-file.ts`: which attachments count as glTF models.
- `blocksuite/notesgraph/blocks/attachment/src/embed.ts`: the attachment embed views (image, PDF, video, audio, 3D model) and their size check.
- `blocksuite/notesgraph/blocks/attachment/src/components/model-embed.ts`: the 3D viewer.
- `blocksuite/notesgraph/widgets/scroll-anchoring/src/scroll-anchoring.ts`: scrolls to and highlights a block, waiting for one that is not there yet.
- `.claude/skills/verify-notes-graph/features/editor.md`: how the editor is driven in the running app.

## Tests

- `blocksuite/integration-test/src/__tests__/main/editor-semantics.spec.ts`: Markdown shortcuts, inline Markdown, brackets in code blocks, slash menu date and move actions.
- `blocksuite/integration-test/src/__tests__/main/paste-link.spec.ts`: a link pasted mid-line, on an empty line and on a block-selected line.
- `blocksuite/integration-test/src/__tests__/main/indent-collapsed.spec.ts`: indent and outdent next to collapsed items.
- `blocksuite/framework/std/src/__tests__/inline/triple-click.unit.spec.ts`: triple-click in a block and in a code block.
- `blocksuite/notesgraph/blocks/attachment/src/__tests__/model-file.unit.spec.ts`: which files count as glTF models.
- `tests/blocksuite/e2e/slash-menu.spec.ts`: opening, closing, keys, search, aliases and actions of the slash menu.
- `tests/blocksuite/e2e/markdown.spec.ts`: Markdown shortcuts and inline Markdown, including the cases that must not convert.
- `tests/blocksuite/e2e/format-bar.spec.ts`: the formatting toolbar.
- `tests/blocksuite/e2e/paragraph.spec.ts`: Enter, Backspace, indent and collapsed headings.
- `tests/blocksuite/e2e/list.spec.ts`: list items, Enter with and without text, Backspace and indent.
- `tests/blocksuite/e2e/linked-page.spec.ts`: the note link menu, `[[` turned into `@`, and `[[selection]]` making a new note.
- `tests/blocksuite/e2e/quote.spec.ts`: quotes, including that no divider is made inside one.
- `tests/notesgraph-local/e2e/quick-search.spec.ts`: a note opened at a block far down the page is scrolled to it and the block is highlighted.
- `tests/notesgraph-local/e2e/links.spec.ts`: the highlight of a linked block shows and is cleared.

## Related specs

- `notes/task-lines`: status keywords, `#goal`, dates and repeats typed on a line.
- `notes/dashboards`: dashboard blocks and their slash menu items.
- `inherited/databases-and-views`: the Table, Kanban, Gantt and other data view blocks the slash menu inserts.
- `inherited/edgeless-canvas`: the canvas, frames and mind maps.
- `inherited/quick-search`: Cmd/Ctrl+K, which takes the place of a link shortcut on selected text.
- `inherited/blob-storage-and-quota`: attachment storage and the file size limit.
- `capture/link-cards`: what a pasted link's card shows.
- `apps/android-app`: the phone's keyboard toolbar and touch input.
- `platform/feature-flags`: how `enable_sgf_go_board` is switched.
- `agents/ai-chat`: the AI items in the slash menu and toolbar.

## Requirements with no test

- A page is a tree of typed blocks: no test reads the defaults directly.
- A collapsed block shows a pill that expands it: no test of the "…" pill or its click area. Collapsing itself is covered in `paragraph.spec.ts` and `list.spec.ts`.
- A link pasted into text becomes a link: a URL over selected text, a note's URL, and paste in a table cell.
- Links pasted on an empty paragraph become cards: several URLs at once.
- Markdown typed at the start of a line makes a divider or a code block: that the divider goes above the paragraph and the caret stays in it.
- Enter splits a block; Tab and Shift+Tab indent and outdent it: Enter in a quote.
- Typing @ or [[ opens the note link menu: not opening in a code block, and the `【【` trigger.
- An sgf code block shows a Go board.
- A small .sgf file added to a page becomes a code block.
- A glTF attachment can be shown in a 3D viewer: the size check and the viewer. The file match is tested.
- Opening a page at a block scrolls to it, waiting if it is not there yet: the wait for a block that is not there yet, and that a press cancels it. The scroll and the highlight are tested.
- Selected text is formatted with keys or the toolbar: the absence of a link key.

## Open questions

- The flag text for `enable_sgf_go_board` says a dropped `.sgf` file becomes a board block as part of the feature, but the file-to-code-block conversion is not behind the flag: with the flag off the file still becomes an `sgf` code block, shown as text.
- `.sgf` files become code blocks only when added to a page. Dropped on the canvas they stay attachments. Whether that is intended is not stated.
- A comment in `page-clipboard.ts` says a pasted URL links itself in a list item "as it does in a list or checkbox (rich-text's own paste)", but list items turn rich-text's clipboard handling off, so their paste takes the general paste path. What a URL pasted into a list item becomes was not traced.
- The slash menu's `Duplicate` item copies only type, text and checked state (the code marks it "this clone is not correct"), and its tooltip is the `Copy` one.
- The `toggle` list type is still in the model but marked deprecated; nothing here creates it.
- The slash menu trigger for the full-width `、` is tested only by a skipped test, and the widget listens for `/` alone.
