# notes-api: sources

## Code

- `packages/backend/server/src/core/notes-api/controller.ts`: `NotesApiController`, every route but the web search; `underBlockItems`, `folderPath`, `discoverTopics`, `discoverDismissed`.
- `packages/backend/server/src/core/notes-api/web-news.ts`: `WebNewsController` (`POST /api/notes/discover/web-search`), `publishedAfter`, `toNewsItems`, `searchWithRetry`, `parseRequest`, `DAILY_SEARCHES`.
- `packages/backend/server/src/core/notes-api/index.ts`: the module.
- `packages/backend/server/src/core/auth/guard.ts`: the guard that requires a signed-in caller and accepts an access token.
- `packages/backend/server/src/base/nestjs/exception.ts`: `mapAnyError`, which decides the status a thrown error is answered with.
- `packages/backend/server/src/core/doc/writer.ts`: `DocWriter`: `createDoc`, `updateDoc`, `updateDocMeta`, `linkDoc`, `insertUnderBlock`, `trashDoc`, `fileInFolder`, `ensureCalendarEventNote`, `setCaptured`, and the unsupported-Markdown refusal.
- `packages/backend/server/src/core/doc/blocksuite-headless.ts`: `insertUnderBlock`, `blockFiles`, `appendLinkedDocReference`.
- `packages/backend/server/src/core/doc/root-entries.ts`: `rootDocEntries` and `matchDocEntries`, the untitled list.
- `packages/backend/server/src/core/doc/folders.ts`: `fileDocInFolders`, the folder table.
- `packages/backend/server/src/core/doc/calendar-event-note.ts`: `findCalendarEventNote` and `calendarEventPropertyUpdate`.
- `packages/backend/server/src/models/doc.ts`: `findByTitleMatch` and `findIdsByExactTitle`.
- `packages/backend/server/src/models/user-settings.ts`: where the Discover lists are kept.
- `packages/backend/server/src/plugins/copilot/mcp/secret-guard.ts`: `maskSecrets` and `findSecret`.
- `packages/backend/server/src/server.ts`: the raw body parser (100 MB) the update route reads.
- `tools/ngraph/src/remote.ts`: the notes command line's calls to the note routes.
- `tools/ngraph/src/index.ts`: its sign-in check against the session route.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/widget/NoteWidgets.kt`: the Android widgets, which read notes through these routes.
- `packages/frontend/core/src/modules/virtual-views/crawlers/web-search.ts`: the app's caller of the web search route.
- `packages/frontend/core/src/desktop/pages/workspace/discover/feed.ts`: the Discover page's use of the topics route.
- `packages/frontend/core/src/desktop/pages/workspace/discover/relevance.ts`: the Discover page's use of the dismissed route.
- `packages/backend/server/src/base/throttler/index.ts`: the throttle guard: what a request is counted by, and that a route with its own limit is counted alone.
- `packages/backend/server/src/base/utils/request-tracker.ts`: `getRequestTrackerId`, the session id or client address the throttle counts by.
- `packages/backend/server/src/base/error/def.ts`: the statuses and messages of the errors the routes answer with.
- `packages/backend/server/src/app.module.ts`: loads the notes API on servers of the `graphql` flavor only.

## Tests

- `packages/backend/server/src/core/notes-api/__tests__/secret-mask.spec.ts`: secrets blanked on create and update.
- `packages/backend/server/src/core/notes-api/__tests__/web-news.spec.ts`: the date window, items, retries, request checks, no key, the cache, the daily count.
- `packages/backend/server/src/core/notes-api/__tests__/discover-dismissed.spec.ts`: the dismissed list as saved.
- `packages/backend/server/src/core/notes-api/__tests__/find-docs.spec.ts`: the untitled list and the title search.
- `packages/backend/server/src/core/notes-api/__tests__/under-block-items.spec.ts`: code items as the route takes them.
- `packages/backend/server/src/core/doc/__tests__/insert-under-block.spec.ts`: where and how the new blocks are written.
- `packages/backend/server/src/core/doc/__tests__/block-files.spec.ts`: the files on and after a block.
- `packages/backend/server/src/core/doc/__tests__/folders.spec.ts`: filing in a folder path.
- `packages/backend/server/src/core/doc/__tests__/calendar-event-note.spec.ts`: finding an event's note and setting the property.

## Related specs

- `platform/access-tokens`: the tokens a client signs in with, and what they may do.
- `inherited/accounts-workspaces-sharing`: sessions and the `Workspace.*` and `Doc.*` permissions.
- `notes/living-answers`: the two routes under `/api/notes/workspaces/:workspaceId/living-answers`.
- `notes/bulk-note-edits`: `/api/note-edits`, for edits to many notes that wait for approval.
- `capture/discover-feed`: the Discover page that keeps its topics and dismissed stories here.
- `capture/virtual-views`: the "Web search" view that calls the web search route and keeps its schedule.
- `capture/calendar-integration`: the calendar whose events' notes the calendar route finds or makes.
- `notes/journal`: journal pages, which the journal route finds by their date title.
- `inherited/doc-organization`: folders and the trash.
- `automations/automations`: automations and templates that call these routes with `notesgraph.fetch`.
- `mcp/mcp-server`: the secret guard reused here; `mcp/mcp-write` and `mcp/mcp-create-content` are the agent-facing ways to write notes.
- `apps/android-app`: the widgets that read notes here.
- `gale: notes/notesgraph-account`: Gale's list, read, make, rename and trash calls.
- `gale: notes/note-capture`: unsaved texts sent as captured ideas and kept as notes.
- `gale: notes/note-coediting`: the content download and the raw update route.
- `workflow: memory/conversation-stores`: conversations published as notes, filed in a folder and linked. The `wf notes` commands use the MCP server instead.

## Requirements with no test

- Every route needs a signed-in caller with permission: all of it. The controller tests stub the permission check and call the methods directly.
- The session route names the caller and their workspaces: all of it.
- Discover topics are kept per user: all of it.
- A topic list is cleaned before it is saved: all of it.
- The web search route finds news for one query: the 10 results and the news category asked of Exa. The request checks and the missing key are tested.
- Web searches are cached and counted: the 30 minutes, the count expiring after a day, and that a failed search counts. A cached answer and the 429 are tested.
- The web search route is throttled on its own: all of it.
- A write to a note that is not there is 404 without the reason: all of it.
- A dismissed story is saved in a fixed shape: an `at` that is a numeric string or null, and the cuts of `id`, `topic` and `source`. The dropped entries and the cut of `title` are tested.
- Dismissed Discover stories are kept per user, newest 500: the limit of 2,000 entries and the two routes themselves. The list as saved is tested.
- A failing web search is tried again only on a server error: the 20 second limit, the 1 and 2 second waits (the test passes waits of 0), and the 500 answer.
- A note's stored content can be downloaded: all of it.
- Notes can be found by title: the query itself (the test stubs it), the default of 50 and the cap of 1,000.
- A title search lists notes in the trash too: all of it.
- Markdown over the size limits is refused: all of it at the route. The limits themselves are tested in the native code.
- A JSON body over 2 MiB is refused: all of it.
- The captured mark is cleared before the Markdown is written: all of it.
- Changing a trashed note leaves it in the trash: all of it.
- A note can be read as Markdown: all of it.
- A day's journal page is found by its title: all of it.
- A note can be created from Markdown: the default title, `capture`, `folderId` and the refused `folder`.
- Markdown the editor cannot hold is refused: all of it.
- A note can be filed in a folder path: the route's permission checks and the limits on `folder`. The folder table is tested.
- A note can be linked under another: all of it at the route.
- Blocks can be added under one block: the permission checks and the 404.
- An item is a line, which can link a note and fold lines under it: the limits (50 items, 20,000 characters, 2,000 children) and line breaks becoming spaces.
- The lines folded under an item are plain text: the limit on a line, the blank lines left out and the item that stays a paragraph. That folded lines are paragraphs is tested.
- A calendar event has one note: the route's checks. Finding the note is tested.
- A calendar event's note is created when it has none: creating and filing at the route. The property update is tested.
- A note's content, title and captured mark can be changed: the title and `capture: false`.
- A note can be moved to the trash: all of it at the route. That a second trashing changes nothing is tested for bulk note edits, which use the same writer.
- The files on a block can be listed: the route's permission check, and files more than 8 levels down.
- A raw Yjs update can be pushed to a note: all of it.
- A body the note routes refuse is answered as an internal error: all of it. `web-news.spec.ts` shows the mapping for the web search's own errors only.

## Open questions

- The note routes throw Nest's `BadRequestException` for a bad body, and `mapAnyError` turns any error it does not know into a 500 "An internal error occurred.", so the reasons written in the controller ("limit must be a positive integer", "date must be YYYY-MM-DD", "folder is required" and the rest) never reach the caller. `web-news.ts` and `writer.ts` use `BadRequest` for this reason. The spec records the 500; the code reads as if 400 was meant.
- In the title search the limit is applied before the notes the caller may not read are taken out, so fewer than `limit` notes can come back while more readable ones match. The untitled list filters first. Which order is meant is undecided.
- The title search reads titles from the table the server keeps from each note's last snapshot, where an untitled note is "Untitled"; the untitled list reads the workspace's own note list. The two can disagree for a moment after a change.
- The journal route matches any note titled with the date, not only notes the app marks as journal pages.
- The calendar route ignores `folder`, `title` and `markdown` when the event already has a note, and it does not check that the existing note's date matches `date`.
- A caller with an access token is throttled by client address, so several token clients behind one address share the web search's 60 a minute.
- Adding blocks under a block of a note whose content decodes to no blocks is answered 500, not 404.
- A comment that describes "Put lines under one block" sits above the files route in `controller.ts`, not above the route it describes.
- Mismatch with `gale: notes/note-capture`: create and update blank out what looks like a secret and say so in `redacted`; Gale ignores that field and, after a save as a note, shows the server's copy, so the person's text changes with nothing said.
- Mismatch with `gale: notes/note-capture`: an update to a note deleted for good is always 404 and one to a trashed note leaves it in the trash; Gale keeps sending to the capture's old id, so the first text is never captured or saved to NotesGraph again and the second is saved into the trash.
- Mismatch with `gale: notes/note-capture`: Markdown with an HTML element such as `<div>` is refused with 400, and Markdown over the size limits with 500; Gale sends any plain text as Markdown, so such a text is never captured, and the capture's mark may already be gone when a save fails.
- Mismatch with `gale: notes/notesgraph-account` and `notes/project-grouping`: the title search orders by title, counts trashed notes and applies `limit` before permissions; Gale asks for 200 and drops the trashed ones after, so in a larger workspace its list lacks notes, recent ones included, that it could show.
- Mismatch with `workflow: memory/conversation-stores`: a write to a missing note is 404, and other failures are 400, 429 or 500; wf takes any failed update to mean that the note was deleted, and makes a second note.
