# virtual-views: sources

## Code

- `packages/frontend/core/src/modules/virtual-views/services/virtual-views.ts`: `VirtualViewsService`: adding each kind of view, `crawl`, `crawlView`, `crawlWebSearch`, `crawlWhatsApp`, `refreshStale`, `refreshWebSearches`, `webSearchDue`, `maybeAlert`, `shareWebTopics`, `openItem`, rename and delete.
- `packages/frontend/core/src/modules/virtual-views/services/whatsapp-notes.ts`: `WhatsAppNotes`: turning a chat's sync on and off, the paged read, the lease, the lost or trashed note, updating an old reader.
- `packages/frontend/core/src/modules/virtual-views/stores/virtual-views.ts`: the store over the three tables: `replaceItems`, `deleteView`, the sort orders.
- `packages/frontend/core/src/modules/db/schema/schema.ts`: the tables `virtualViews`, `virtualItems` and `virtualDataPoints`.
- `packages/frontend/core/src/modules/virtual-views/crawlers/def.ts`: the shape of a crawler and of a crawled item.
- `packages/frontend/core/src/modules/virtual-views/crawlers/index.ts`: the list of crawlers by view type.
- `packages/frontend/core/src/modules/virtual-views/crawlers/xml.ts`: `proxyFetchText` and `proxyFetchJson` (the sidecar's `/clip/fetch`), and the XML helpers.
- `packages/frontend/core/src/modules/virtual-views/crawlers/youtube.ts`: the YouTube channel view.
- `packages/frontend/core/src/modules/virtual-views/crawlers/rss.ts`: the RSS, RDF and Atom view.
- `packages/frontend/core/src/modules/virtual-views/crawlers/slack.ts`: the Slack channel view.
- `packages/frontend/core/src/modules/virtual-views/crawlers/tracker.ts`: `extractNumber`, reading one number from a page.
- `packages/frontend/core/src/modules/virtual-views/crawlers/imap.ts`: the IMAP view and its call to `/clip/imap`.
- `packages/frontend/core/src/modules/virtual-views/crawlers/gmail.ts`: the Gmail view.
- `packages/frontend/core/src/modules/virtual-views/crawlers/gdrive.ts`: the Google Drive view.
- `packages/frontend/core/src/modules/virtual-views/crawlers/google-oauth.ts`: `getGoogleAccessToken`, exchanging a Google refresh token for an access token.
- `packages/frontend/core/src/modules/virtual-views/crawlers/crypto.ts`: `encryptSecret` and `decryptSecret`, the `enc:` prefix and the key in local storage.
- `packages/frontend/core/src/modules/virtual-views/crawlers/web-search.ts`: the web search view: query checks, the request, story ids (`pageId`), the merge rule (`addStories`, `KEEP_ITEMS`, `KEEP_MS`), `WEB_SEARCH_REFRESH_MS`.
- `packages/frontend/core/src/modules/virtual-views/whatsapp.ts`: the key pair (`sealKey`), `openSealed`, `chatToItem`, `readWhatsApp`, `readChats`, `readMessages`, `readSync`, `OldWhatsAppReaderError`, `RUN_DEADLINE_MS`, `WHATSAPP_REFRESH_MS`.
- `packages/frontend/core/src/modules/agents/services/automations.ts`: `runNow` and `waitForRun`, which a WhatsApp read uses.
- `packages/backend/server/src/plugins/automations/whatsapp-template.ts`: the `whatsapp-chats` template: the shell automation (`WHATSAPP_CODE`) and the reader script it writes on the Mac (`READ_WHATSAPP_PY`).
- `packages/backend/server/src/plugins/automations/hooks.ts`: lists the WhatsApp template with the other automation templates.
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/virtual-views/index.tsx`: the sidebar section, its add menu, the error notification, the refresh on load and the two timers.
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/virtual-views/tracker-add-modal.tsx`: the form for a tracker.
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/virtual-views/email-add-modal.tsx`: the forms for IMAP, Gmail and Drive, and the secure rule for port 143.
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/virtual-views/whatsapp-add-modal.tsx`: picking the device for a WhatsApp view.
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/virtual-views/whatsapp-chat-modal.tsx`: the window that shows one chat's messages.
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/virtual-views/whatsapp-note-sync.tsx`: the `Sync to a note` switch, its texts and `Open note` in that window.
- `packages/frontend/core/src/desktop/components/navigation-panel/nodes/virtual-view/index.tsx`: one view in the sidebar: its menu, `syncing…`, the warning mark, the tracker's value and readings, opening an item.
- `packages/frontend/core/src/modules/quicksearch/impls/virtual-items.ts`: virtual view items in quick search.
- `packages/frontend/core/src/modules/quicksearch/services/cmdk.ts`: opening a chosen item from quick search.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flags `enable_whatsapp_view`, `enable_whatsapp_notes` and `enable_web_search_view`.
- `packages/frontend/i18n/src/resources/en.json`: the texts under `com.notesgraph.virtualViews`.

## Tests

- `packages/frontend/core/src/modules/virtual-views/web-search.spec.ts`: the merge rule, the request and story ids, one view per query, shared topics, when a search is due, one run at a time, a view deleted mid-run, the flag.
- `packages/frontend/core/src/modules/virtual-views/whatsapp.spec.ts`: opening a sealed answer, the key kept across a reload, another browser's answer, chats as items, the run's input and target, a failed run's error, a sync's answer and an old reader's.
- `packages/frontend/core/src/modules/virtual-views/whatsapp-notes.spec.ts`: a chat's sync to a note: off by default, pages and cursor, deletes, off and on, trash, a lost note, an old reader, two pages at once.
- `packages/backend/server/src/plugins/automations/__tests__/whatsapp-template.spec.ts`: the template is offered, sealing, input through the environment, the refusals, the reader's errors, and the reader on a made-up database (chats, messages, sync pages and cursors, sealing); the reader tests are skipped where `python3` or `openssl` is missing.

## Related specs

- `capture/link-cards`: serves `/clip/fetch` and `/clip/imap`, which the views read through.
- `capture/discover-feed`: uses the shared web topics and calls for due web searches from the Discover page.
- `platform/notes-api`: serves `/api/notes/discover/web-search` and `/api/notes/discover/topics`.
- `automations/automations`: creating, deploying and running the automation a WhatsApp view uses, and the template list.
- `workflow: runner/device-automations`: how a device runs a shell automation.
- `runners/device-registry`: the devices offered when a WhatsApp view is set up.
- `platform/feature-flags`: how the three flags are defined and switched.
- `inherited/quick-search`: the search box the items appear in.
- `notes/sidebar-layout`: where the section sits in the sidebar.
- `inherited/import-export`: importing an exported WhatsApp chat as a note, and how synced messages are written into that same note.

## Requirements with no test

- Views and their items are kept in the workspace database
- When views refresh by themselves
- The sidebar section
- Opening an item
- A view that cannot be added
- Items appear in quick search
- Outside pages are fetched through the link-card sidecar
- YouTube channel view
- RSS and Atom feed view
- A view's name follows its source
- Slack channel view
- Tracker view
- Tracker readings in the sidebar
- Tracker alert on a fresh crossing
- IMAP mailbox view
- Mailbox messages as items
- Google credentials for Gmail and Drive views
- Gmail view
- Google Drive view
- Secrets in a view are encrypted on the device
- Setting up a WhatsApp view
- A WhatsApp read that fails (only a failed run's own error is tested)
- Reading one chat's messages (the server template's `messages` mode is tested; the app's side is not)
- Turning on a WhatsApp chat's sync to a note: the switch itself and the flag (the service behind it is tested)
- A view's error is shown for WhatsApp and web search only

## Open questions

- A comment in `packages/frontend/core/src/modules/virtual-views/crawlers/slack.ts` says the token is kept "on the local (offline) DB". The view's config is in the workspace database, which syncs; the token is encrypted with a key that stays on the device.
- A failed refresh stores `lastError` for every view type, but the sidebar shows it only for WhatsApp and web search views. It is not clear whether hiding it for the others is intended.
- The tracker form sends no `unit`, so the unit in the tracker's value and in its alert message is always empty for a tracker made in the app.
- Deleting a view removes its items but not its rows in `virtualDataPoints`.
- A view synced to another device cannot read its encrypted secret there, since the key does not travel. What that device shows on refresh has no test.
- The capability's index line calls these "outside sources shown as notes". As built, the items are sidebar links that open the source, not notes.
- The check that drops the items of a view deleted mid-refresh covers the views read by a crawler. A WhatsApp read and a tracker reading have no such check, so one that ends after the view was deleted still writes its rows.
- Rename is offered on every view, but a YouTube, feed, Gmail or Drive view takes its source's name again on the next refresh, and the label typed in the Gmail or Drive form is lost at the first refresh. It is not clear whether a user's name is meant to last.
- A comment in `packages/frontend/core/src/modules/virtual-views/crawlers/tracker.ts` gives `€19,99` as an amount the tracker reads. The code drops the comma, so that page reads as 1999. Whether decimal commas are meant to work is not stated.
- When the app's own 3 minute wait for a WhatsApp run ends, the read fails with the browser's timeout error, not with `The Mac took too long to answer.`, which is used only for a run the server marks as timed out.
- A synced chat is read only while a page with the sidebar section is open and visible; no server job does it. Whether it should sync with the app closed is undecided.
- A message edited in WhatsApp after it was read keeps its first text in the note, since the edit changes a row the cursor has passed.
- The notification for a view that cannot be added says `Couldn't add that channel` for every view type, a tracker or mailbox included.
