# Virtual views (WhatsApp chats)

Route: none; a section of the desktop sidebar
(`navigation-panel-virtual-views`), on every page of a workspace.

Needs a cloud workspace and a Mac running `wf agent serve`. Checked
2026-12-31 on a local backend with a made-up Mac.

## A made-up Mac

Never point this at the real WhatsApp data or the real wf config.

1. Sign in and enable cloud on the Demo Workspace as in
   [agents.md](agents.md).
2. Make a scratch HOME outside the repo, and in it a made-up
   `Library/Group Containers/group.net.whatsapp.WhatsApp.shared/ChatStorage.sqlite`
   with the tables and columns that `whatsapp-template.ts` reads. Its spec
   (`packages/backend/server/src/plugins/automations`) builds one.
3. Run wf's device loop with `HOME` set to that folder and the server set to
   the local backend. Its output holds the local token: don't paste it.

## Add the view and open a chat

1. `navigation-panel-bar-add-virtual-view-button` is a radix menu: a plain
   `click()` does nothing, send pointerdown, pointerup and click. Then
   `virtual-views-add-whatsapp`.
2. In `whatsapp-add-modal` pick the Mac (`whatsapp-device`), then
   `whatsapp-add`.
3. Open the view's row (`navigation-panel-virtual-view-<viewId>`) with its
   `navigation-panel-collapsed-button`; each chat is
   `virtual-item-<viewId>:<jid>`. Clicking one opens `whatsapp-chat-modal`,
   with a `whatsapp-message` per message once the Mac has answered.

A failed refresh puts `virtual-view-error` on the row, the reason in its
`title`. It is saved with the view, so after a reload it can be an old one:
wait for the next refresh before believing it.

## Sync a chat to a note

Behind the `enable_whatsapp_notes` flag.

1. In the chat window, `whatsapp-note-sync-switch` turns it on. The history
   arrives in pages; `whatsapp-note-open` opens the note "WhatsApp: <chat>".
2. Read the note from the document (`document.querySelector('editor-host').store`),
   not the page: a long note renders only what is in view.
3. New messages: add a row to the made-up database and wait. The sync runs
   every 2 minutes while the page is visible, the first time about 2 minutes
   after a load.
4. An exported chat goes in through `slider-bar-import-button`, then
   `editor-option-menu-import-whatsapp`. Stub `window.showOpenFilePicker` to
   hand it a file. It shares the synced note.

A page closed in the middle of a sync keeps the others waiting for up to
5 minutes, so an interrupted sync goes on up to 7 minutes later.
