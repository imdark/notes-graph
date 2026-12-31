# android-app: sources

## Code

- `packages/frontend/apps/android/capacitor.config.ts`: app id, bundled web folder, `CAP_SERVER_URL`, the Capacitor plugins turned off, logging off.
- `packages/frontend/apps/android/App/app/src/main/AndroidManifest.xml`: the share filters, the `notesgraph://authentication` filter, the capture launcher alias, the widget receiver and its chooser, permissions.
- `packages/frontend/apps/android/App/app/build.gradle`: cleartext traffic off for release builds and on for debug builds.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/MainActivity.kt`: the plugins registered, the WebView settings, share handling and delivery, target delivery, the lock cover, the renderer recovery, the widget refresh on leaving.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/NotesGraphApp.kt`: which log sinks a build plants.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/AuthInitializer.kt`: starts the upload of earlier days' logs after the first page load.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/utils/logger/FileTree.kt`: the daily log file and its upload.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/utils/logger/CrashlyticsTree.kt`: the log lines sent to Crashlytics.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/SharedImages.kt`: what an image share is, and the copy into `shared-images`.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/SharedFiles.kt`: what a file share is, names, and the copy into `shared-files`.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/push/NotificationTarget.kt`: the target an intent carries, taken once; the capture launcher's target.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/AppLock.kt`: when the app needs an unlock, the 60 second grace, the prompt.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/AppLockPlugin.kt`: the `AppLock` plugin: `getState`, `setEnabled`, the recents screenshot.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/AuthPlugin.kt`: the `Auth` plugin: native sign-in calls, the token store and its encryption.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/utils/TokenCipher.kt`: the Keystore key the tokens are encrypted with, and the per-server token key.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/PreviewPlugin.kt`: the `Preview` plugin: Mermaid and Typst to SVG.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/HashCashPlugin.kt`: the `HashCash` plugin.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/service/OkHttp.kt`: the cookie store and the persisted session cookie the background push can use.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/NbStorePlugin.kt`: the `NbStoreDocStorage` plugin: the SQLite file's path, docs, blobs, clocks, the full-text index, scheduling the background push.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/sync/BackgroundSyncWorker.kt`: the 15 minute push run.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/plugin/NoteWidgetPlugin.kt`: the `NoteWidget` plugin: `setWorkspace`, `setWeather`.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/widget/NoteWidgets.kt`: what is kept per widget, the server reads, the events query.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/widget/NoteWidgetProvider.kt`: the refresh worker and its timing, drawing a widget, Markdown to lines.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/widget/NoteWidgetConfigActivity.kt`: the chooser.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/widget/NoteWidgetWeather.kt`: the forecast request, the band's words, the what-to-wear rules.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/widget/NoteWidgetSky.kt`: draws the band's sky.
- `packages/frontend/apps/android/App/app/src/main/java/app/notesgraph/pro/widget/NoteWidgetOutfit.kt`: draws the outfit icons.
- `packages/frontend/apps/android/App/app/src/main/res/xml/note_widget_info.xml`: the widget's sizes and that the launcher does not refresh it.
- `packages/frontend/apps/android/App/app/src/main/res/values/strings.xml`: every message quoted in the spec.
- `packages/frontend/apps/android/src/app.tsx`: the web side of the shell: sign-in through the plugin, `notesgraphReceiveShare`, the pending share, `notesgraphOpenFromNotification`, the auth link, keyboard events, popups in the in-app browser.
- `packages/frontend/apps/android/src/proxy.ts`: the bearer token on `fetch` and `XMLHttpRequest`, the refresh on 401.
- `packages/frontend/apps/android/src/nbstore.worker.ts`: the storage worker and its token bridge to the page.
- `packages/frontend/apps/android/src/notification-target.ts`: the page for a target, and waiting for the workspace's page.
- `packages/frontend/apps/android/src/note-widget-glue.ts`: tells the shell the open cloud workspace and the weather setting.
- `packages/frontend/apps/android/src/background-sync-glue.ts`: builds and hands over the background push manifest.
- `packages/frontend/apps/android/src/plugins/nbstore/index.ts`: the web side of `NbStoreDocStorage`.
- `packages/frontend/core/src/modules/background-sync/index.ts`: the setting's key and default, and the manifest's shape.
- `packages/frontend/core/src/modules/workspace-engine/impls/cloud.ts`: which storage each platform uses; the indexed-clock store stays in IndexedDB on mobile.
- `packages/frontend/core/src/modules/doc/services/docs.ts`: makes the note from a share.
- `packages/frontend/core/src/modules/doc/utils/shared-content.ts`: links, paragraphs, images and the title of a shared note.
- `packages/frontend/core/src/modules/app-lock/services/app-lock.ts`: the lock's state as the settings page reads it.
- `packages/frontend/core/src/mobile/dialogs/setting/security/index.tsx`: the app lock switch.
- `packages/frontend/core/src/mobile/dialogs/setting/sync/index.tsx`: the background sync switch.
- `packages/frontend/core/src/mobile/router.tsx`: the app's top-level routes.
- `packages/frontend/core/src/mobile/workbench-router.ts`: the pages inside a workspace.
- `packages/frontend/core/src/mobile/pages/index.tsx`: the first page, capture when launched from the capture icon.
- `packages/frontend/core/src/mobile/pages/workspace/capture.tsx`: the capture page.
- `packages/frontend/core/src/mobile/components/app-tabs/data.tsx`: the bottom tabs.
- `packages/frontend/core/src/mobile/components/app-tabs/index.tsx`: hides the tabs while the keyboard is up.
- `packages/frontend/core/src/mobile/components/app-tabs/agents.tsx`: the Agents tab and its dot.
- `packages/frontend/core/src/mobile/components/app-tabs/create.tsx`: the New page tab.
- `packages/frontend/core/src/mobile/components/app-tabs/journal.tsx`: the Journal tab.
- `packages/frontend/core/src/mobile/components/navigation-back/index.tsx`: the back button.
- `packages/frontend/core/src/mobile/modules/virtual-keyboard/keyboard-changes.ts`: orders keyboard shows and hides.
- `packages/frontend/core/src/mobile/components/debug-console/index.tsx`: the on-screen debug console.
- `.claude/skills/verify-notes-graph/features/mobile.md`: what the mobile web build shows when launched for verification.

## Tests

- `packages/frontend/apps/android/src/notification-target.spec.tsx`: the page for each target; a target that arrives before the page shows.
- `packages/frontend/apps/android/App/app/src/test/java/app/notesgraph/pro/SharedFilesTest.kt`: what a file share is, extensions, the fallback name.
- `packages/frontend/apps/android/App/app/src/test/java/app/notesgraph/pro/SharedImagesTest.kt`: what an image share is, extensions.
- `packages/frontend/core/src/modules/doc/__tests__/shared-content.spec.ts`: links, titles and image blocks of a shared note.
- `packages/frontend/core/src/mobile/modules/virtual-keyboard/keyboard-changes.spec.ts`: a hide during a measurement, overlapping shows.
- `packages/frontend/apps/android/App/app/src/androidTest/java/app/notesgraph/pro/widget/MarkdownLinesTest.kt`: Markdown to widget lines (runs on a device).
- `packages/frontend/apps/android/App/app/src/test/java/app/notesgraph/pro/widget/NoteWidgetWeatherTest.kt`: the forecast request, the band's words, what to wear.
- `packages/frontend/apps/android/App/app/src/androidTest/java/app/notesgraph/pro/widget/NoteWidgetWeatherBandTest.kt`: the band's layout with outfit icons (runs on a device).
- `tests/notesgraph-mobile/e2e/home.spec.ts`: the mobile web build lands on home and shows the tabs.
- `tests/notesgraph-mobile/e2e/back-button-visibility.spec.ts`: a note opened from the New page tab shows no back button.

## Related specs

- `apps/agent-push-notifications`: registering the phone for pushes, the notifications and answering from them.
- `platform/notes-api`: the `/api/notes` calls a widget reads with.
- `platform/release-and-deploy`: building and publishing the APK.
- `platform/search-index-and-embeddings`: what the keyword index holds and how search uses it.
- `inherited/local-first-sync`: the sync the SQLite store and the background push take part in.
- `inherited/accounts-workspaces-sharing`: the server's sign-in endpoints, including the native token exchange and refresh.
- `inherited/import-export`: the WhatsApp chat import a shared export goes to.
- `notes/journal`: the journal page, its weather and the outfit rules the widget repeats.
- `notes/voice-dictation`: dictation on the capture page.
- `notes/read-aloud`: reading a note aloud, including with the screen off.
- `capture/calendar-integration`: the calendar events a journal widget lists.
- `agents/run-questions-and-approvals`: the Agents page a `jobId` target opens, and the chat about a question.
- `platform/feature-flags`: `enable_debug_console` and the other flags.

## Requirements with no test

- The app is the mobile web app in one WebView.
- Pages and bottom tabs of the mobile app: the route list and the share redirect. The e2e test checks four of the six tabs.
- What each custom tab does: the Agents tab's dot and the template path.
- The back button never dead-ends: the first-history-entry case.
- Keyboard changes are reported in order: the height less the navigation bar, and the hide on going to the background.
- Requests carry the native sign-in token.
- Sign-in callbacks arrive on the notesgraph scheme.
- Signing out forgets the server on this phone.
- Shared images and files are copied into the app's cache: the copy itself, unreadable items and the 24 hour clean-up. Extensions and names are tested.
- A share is handed to the web app, which waits for it.
- A share becomes a note in the open workspace: adding to the journal, opening the note, a shared text file, the WhatsApp branch.
- A second launcher icon opens capture.
- Notifications, widgets and the capture icon open one target: the shell's retries and the once-per-intent rule.
- A target waits for its workspace's page: a target in another workspace.
- The app lock is turned on only after a successful unlock.
- A locked app shows a cover until it is unlocked.
- A locked app keeps its notes out of the recents screen.
- A widget shows one note or today's journal.
- A widget reads its note from the server.
- When a widget refreshes.
- A widget keeps its last copy and says when it is stale.
- A widget says when there is nothing to show.
- A journal widget shows today's events and weather: the events and the earlier-day rule. The band's words are tested.
- Pressing a widget opens its note, and a locked app hides it.
- Notes are kept on the phone in SQLite.
- Offline edits are pushed in the background.
- The background push runs every 15 minutes with a network.
- The web app reaches the shell through named native plugins.
- Pages meant for another window open in the in-app browser.
- The app declares six permissions.
- The app recovers from a dead WebView renderer.
- Release builds keep a log and upload earlier days.

## Open questions

- `background-sync-glue.ts` calls itself a draft that was not verified on a device build. The background push is specified as the code is written, not as observed on a phone.
- The background push comment calls the stored session cookie its durable credential, but the native sign-in clears that cookie right after it gets its token. Whether a closed app still has a credential once the 15 minute token has expired is not shown by the code.
- A manifest is built per signed-in cloud server, but only the first is handed to the shell. Workspaces on a second server are not pushed in the background.
- The widget repeats the journal page's weather and outfit rules in Kotlin. Nothing checks that the two stay the same.
- The log upload waits for a user-id cookie. When there is none the upload never finishes; whether logs are uploaded at all after a native sign-in, which clears that cookie, is unclear.
- `features/mobile.md` says the mobile web build opens on the "Getting Started" note; the e2e test expects `/home`. Which one holds depends on the build's first-run state.
- The Android README still gives the upstream build steps; the APK build this project uses is `scripts/build-android.sh`.
- The sign-in link's `payload` is parsed as JSON with nothing catching a failure, so a link with a broken payload shows no message at all. Whether it should say "Invalid authentication url" is not decided.
- Libraries can add permissions to the built APK that the app's own manifest does not list. The spec covers the manifest in the repository only.
