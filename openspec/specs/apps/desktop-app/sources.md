# desktop-app: sources

## Code

- `packages/frontend/apps/electron/src/main/index.ts`: start-up order, the single-instance lock, quitting when all windows close.
- `packages/frontend/apps/electron/src/main/config.ts`: the release channels and how a build knows its own.
- `packages/frontend/apps/electron/src/main/deep-link.ts`: the link scheme per channel and what each link does.
- `packages/frontend/apps/electron/src/main/protocol.ts`: the `assets://` scheme, the pass-through to the server, the local file folders, the bearer on requests.
- `packages/frontend/apps/electron/src/shared/internal-origin.ts`: which addresses count as the app's own pages.
- `packages/frontend/apps/electron/src/main/security-restrictions.ts`: stops navigation and new windows; the check on who calls the shell.
- `packages/frontend/apps/electron/src/main/security/open-external.ts`: which schemes may open in the system browser.
- `packages/frontend/apps/electron/src/main/security/redirect-proxy.ts`: the `redirect_uri` check.
- `packages/frontend/apps/electron/src/main/security/url-safety.ts`: the address check for link previews.
- `packages/frontend/apps/electron/src/main/handlers.ts`: the list of shell calls a page can make and how errors are answered.
- `packages/frontend/apps/electron/src/main/events.ts`: the events a page can subscribe to.
- `packages/frontend/apps/electron/src/main/auth/handlers.ts`: native sign-in and sign-out calls.
- `packages/frontend/apps/electron/src/main/auth/native-token.ts`: the token file and its encryption.
- `packages/frontend/apps/electron/src/main/windows-manager/main-window.ts`: the main window, closing and hiding it, starting minimised, the hidden-window loader.
- `packages/frontend/apps/electron/src/main/windows-manager/tab-views.ts`: tabs: adding, closing, undoing, pinning, moving, switching, and their saved state.
- `packages/frontend/apps/electron/src/main/windows-manager/context-menu.ts`: a tab's context menu.
- `packages/frontend/apps/electron/src/main/windows-manager/popup.ts`: the popup window, its place and animation.
- `packages/frontend/apps/electron/src/main/application-menu/create.ts`: the application menu and its shortcuts.
- `packages/frontend/apps/electron/src/main/tray/index.ts`: the tray icon and its menu.
- `packages/frontend/apps/electron/src/main/shared-state-schema.ts`: the saved shapes of tabs, tray settings and meeting settings.
- `packages/frontend/apps/electron/src/main/shared-storage/storage.ts`: the state and cache files in the app's data folder.
- `packages/frontend/apps/electron/src/main/ui/handlers.ts`: window controls, close and minimise to tray, bookmark previews, hiding a quick window.
- `packages/frontend/apps/electron/src/main/quick-ask/index.ts`: the Quick Ask and Capture windows and their global shortcuts.
- `packages/frontend/core/src/utils/quick-ask.ts`: reads `quick` and `prompt` in the page.
- `packages/frontend/core/src/desktop/pages/workspace/chat/index.tsx`: puts the prompt in the chat, Escape, notes into a new tab.
- `packages/frontend/core/src/desktop/pages/workspace/capture/index.tsx`: the capture page in its window, Escape.
- `packages/frontend/core/src/desktop/components/app-container/index.tsx`: drops the tabs and sidebar in a quick window.
- `packages/frontend/apps/electron/scripts/make-capture-launcher.sh`: builds the macOS Capture launcher.
- `packages/frontend/apps/electron/src/main/recording/feature.ts`: availability, permissions, watching apps, modes, the popup's timing, reading recording files.
- `packages/frontend/apps/electron/src/main/recording/coordinator.ts`: a recording's states, the one-at-a-time rule, claims, what is kept across restarts.
- `packages/frontend/apps/electron/src/main/recording/allow-list.ts`: the app name keywords that count as a meeting.
- `packages/frontend/apps/electron/src/main/recording/index.ts`: the recording calls and events a page gets.
- `packages/frontend/apps/electron/src/main/recording/state-transitions.md`: the state model in words.
- `packages/frontend/apps/electron-renderer/src/app/effects/recording.ts`: the import into a note, by the active tab.
- `packages/frontend/apps/electron-renderer/src/popup/recording/index.tsx`: the popup's text and buttons.
- `packages/frontend/apps/electron/src/main/updater/electron-updater.ts`: when the app checks, downloads and installs.
- `packages/frontend/apps/electron/src/main/updater/notesgraph-update-provider.ts`: the release feed and the choice of installer files.
- `packages/frontend/apps/electron/src/main/updater/event.ts`: the update events a page hears.
- `packages/frontend/core/src/components/hooks/use-app-updater.ts`: the page's update settings and actions.
- `packages/frontend/apps/electron/src/helper/dialog/dialog.ts`: saving and loading a workspace file.
- `packages/frontend/apps/electron/src/helper/workspace/handlers.ts`: listing, trashing, deleting and recovering local workspaces.
- `packages/frontend/apps/electron/src/shared/utils.ts`: the path guards.
- `packages/frontend/apps/electron/src/main/byok-storage/handlers.ts`: the encrypted model keys per workspace.
- `packages/frontend/apps/electron/src/main/doordash/index.ts`: the DoorDash window and order extraction.
- `packages/frontend/core/src/commands/notesgraph-doordash.tsx`: the "Import DoorDash orders" command.
- `packages/frontend/apps/electron/src/main/logger.ts`: the log file, its level, and opening it.
- `packages/frontend/apps/electron/src/main/web-preferences.ts`: the sandbox, context isolation and Node settings every window gets.
- `packages/frontend/apps/electron/src/main/find-in-page/handlers.ts`: the find and clear calls.
- `packages/frontend/apps/electron/src/main/power/index.ts`: the battery event.
- `packages/frontend/apps/electron/src/main/clipboard/index.ts`: copying an image to the clipboard.
- `packages/frontend/apps/electron/src/helper/workspace/meta.ts`: where workspace folders and the trash sit in the app's data.
- `docs/building-desktop-client-app.md`: build steps, marked as not yet updated for this project.

## Tests

- `packages/frontend/apps/electron/test/main/redirect-proxy.spec.ts`: missing, untrusted and trusted `redirect_uri`, also in the hash.
- `packages/frontend/apps/electron/test/main/recording-coordinator.spec.ts`: claims, restart, start and stop failures, dismissing a failure.
- `packages/frontend/apps/electron/test/main/recording-feature.spec.ts`: the starting state, the stop hand-over, system audio beside an app prompt, turning recording off.
- `packages/frontend/apps/electron/test/main/recording-effect.spec.ts`: the import: waiting for a workspace, reusing a note, the transcription block, a failed import, one at a time.
- `packages/frontend/apps/electron/test/main/recording-index.spec.ts`: the import queue event keeps the workspace and note id.
- `packages/frontend/apps/electron/test/main/updater.spec.ts`: the newest release per channel, installer files per system and processor.
- `packages/frontend/apps/electron/test/main/byok-storage.spec.ts`: encrypted keys, order, no secure storage, partial updates.
- `packages/frontend/apps/electron/test/dialog/dialog.spec.ts`: saving and loading a workspace file and their refusals.
- `packages/frontend/apps/electron/test/workspace/handlers.spec.ts`: listing, trash, delete, and workspace and backup ids that climb out of the folder.
- `packages/frontend/apps/electron/test/helper/utils.spec.ts`: the path guards.
- `tests/notesgraph-desktop/e2e/tabs.spec.ts`: making, switching, closing and reordering tabs in the built app.
- `tests/notesgraph-desktop/e2e/basic.spec.ts`: the application menu's new doc, the theme, deleting a workspace.

## Related specs

- `platform/release-and-deploy`: building, signing and publishing the desktop app.
- `agents/ai-chat`: the chat that Quick Ask opens, and the use of a workspace's own model keys.
- `notes/voice-dictation`: the capture page's dictation.
- `apps/android-app`: the phone's capture icon, which opens the same capture view.
- `apps/plugin-platform`: the native calls the shell offers to plugins.
- `capture/link-cards`: link cards and page screenshots, which the shell renders for the desktop app.
- `inherited/accounts-workspaces-sharing`: the server's native sign-in endpoints.
- `inherited/local-first-sync`: the local workspace database that is saved, loaded and trashed here.
- `inherited/import-export`: other ways to bring notes in and out.
- `inherited/block-editor`: the audio attachment and transcription block a recording becomes.

## Requirements with no test

- One copy of the app runs at a time.
- Each release channel has its own link scheme.
- Links open sign-in, capture or a new tab.
- Pages are served from the app's own scheme: the path guard is tested, the scheme handler is not.
- A page cannot leave the app or open windows: the redirect check is tested, the navigation block is not.
- Only the app's own pages may call the shell.
- Sign-in keeps a token in the system's secure storage.
- Tabs are kept across restarts: the last-tab rule, pinned tabs, undo and the saved state.
- A tab's menu pins, duplicates, splits and closes.
- The application menu and its shortcuts: all but "New Doc".
- The tray icon has a menu of quick actions.
- Tray settings change how the window closes and starts.
- Quick Ask opens a chat seeded from the clipboard.
- A quick window keeps what is in it.
- Capture opens from a shortcut, the tray or a link.
- A script makes a Capture launcher app for macOS.
- Meeting recording needs a supported system and permissions: the system and permission checks.
- The app notices a meeting when a known app uses the microphone.
- The app asks for the recording permissions on macOS.
- One recording runs at a time: the answer to a second start. The states are tested.
- A newly imported recording is transcribed when AI is on.
- A small popup shows the recording's state.
- The tray menu starts and stops recordings.
- An update is downloaded by itself and installed on request.
- The app checks its channel's release feed for updates: when it checks. Reading the feed is tested.
- Link previews are fetched by the shell, never from private addresses.
- A post on X is previewed through a third-party API.
- Trashed workspaces can be listed, recovered and removed: listing and recovering. The id guard is tested.
- Pages run sandboxed, without Node.
- Text can be found in a page.
- The app keeps a log file.
- A page hears whether the machine runs on battery.
- A page can put an image on the clipboard.
- DoorDash orders can be imported through a sign-in window.

## Open questions

- `docs/building-desktop-client-app.md` says it is still the upstream build flow and may not match. The package still carries the upstream author and release repository in `dev-app-update.yml`. Whether desktop builds are released at all today is not shown by the code.
- A link that is not sign-in, capture, new-tab or hidden reaches a function that only throws "loadUrlInActiveTab not implemented". Such a link shows the main window and does nothing else.
- The meetings setting `recordingSavingMode` (`new-doc` or `journal-today`) is saved but the import never reads it: a recording always becomes a new note.
- An imported recording leaves the saved list only when its popup is dismissed or times out. One whose popup never closed before the app quit stays in the state file for good.
- The app has an onboarding window and a launch stage for it, but start-up always opens the main window. Whether onboarding is still meant to show is unclear.
- The release feed address and the server per channel are written into the code. Whether a feed exists at that address for this project was not checked.
- Bookmark previews for posts on X go through a third-party API. Link cards have their own renderer in the shell; which of the two a bookmark uses today is decided in the page, not here.
- The model keys are listed with `testStatus: 'passed'` without any test being run.
- A tab's "Refresh tab" reloads the active tab, whichever tab's menu was opened. Whether it was meant to reload the tab that was clicked is unclear.
- The meeting keywords include `facetime` and `safari`, but every app whose bundle identifier starts `com.apple` is ignored first, so those two can never match.
- The shell also rewrites some response headers (`X-Frame-Options`, `frame-ancestors`, the cross-origin allow headers) and adds a default `Referer` to requests for some video hosts. These rules are not specified here; whether they should be is open.
