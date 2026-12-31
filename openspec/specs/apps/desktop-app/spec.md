# desktop-app Specification

## Purpose
The desktop app for macOS, Windows and Linux: the web app in an Electron shell with tabs, a tray menu, two small always-on-top windows (Quick Ask and Capture), meeting recording, and self-update. This spec covers what the shell adds: its windows, menus, shortcuts, links, files on disk and the checks it makes on what a page may ask of it. What the pages themselves do is specified with the features they belong to.

## Requirements

### Requirement: One copy of the app runs at a time

The app SHALL hold a single-instance lock. A second launch SHALL exit at once, and the first copy SHALL show its main window and take over a `notesgraph://` link the second was started with. On Windows and Linux the app SHALL quit when its last window closes. On macOS closing the main window SHALL hide it (leaving full screen first) and the app SHALL keep running.

#### Scenario: a second launch with a link

- **WHEN** the app is running on Windows and a `notesgraph://` link starts it again
- **THEN** the second process exits and the first shows its window and handles the link

### Requirement: Each release channel has its own link scheme

The app SHALL register itself for the scheme `notesgraph` in a stable build, `notesgraph-beta`, `notesgraph-canary` or `notesgraph-internal` in the other channels, and `notesgraph-dev` when run in development. It SHALL act only on links of its own scheme, whether they arrive while it runs or as the last argument it is started with.

#### Scenario: a canary build

- **WHEN** a canary build receives a `notesgraph://` link
- **THEN** it does nothing with it

### Requirement: Links open sign-in, capture or a new tab

A link to host `capture` SHALL open the Capture window only. Any other link SHALL first bring the main window forward. Host `authentication` SHALL pass `{method, payload, server}` to the page, for the methods `magic-link`, `oauth` and `open-app-signin` with a JSON `payload`; anything else SHALL be logged as invalid and dropped. A link with `new-tab` set and a path starting `/workspace` SHALL open that path in a new tab. A link with `hidden` set SHALL load its path in a window that is not shown.

#### Scenario: a note link

- **WHEN** the link `notesgraph://app/workspace/w1/d1?new-tab=1` arrives
- **THEN** a new tab opens on workspace `w1` at `/d1`

#### Scenario: an unknown sign-in method

- **WHEN** an `authentication` link carries `method=password`
- **THEN** nothing is passed to the page

### Requirement: Pages are served from the app's own scheme

The app SHALL serve its pages from the `assets://` scheme: a path with a file extension from the bundled web files, any other path as the app's index page. Requests on that scheme to `/api/` and `/graphql` SHALL be sent on to the server of the build's channel. Files on disk SHALL be served only from host `local-file` and only when they resolve inside the app's session data or the system temporary folder; any other path SHALL fail with "Invalid filepath".

#### Scenario: a file outside the allowed folders

- **WHEN** a page asks for `assets://local-file/etc/hosts`
- **THEN** the request fails

### Requirement: A page cannot leave the app or open windows

Navigation to anything but the app's own pages SHALL be stopped and the address opened in the system browser, and only when it is `http`, `https` or `mailto`. A page SHALL NOT be able to open a new app window. A new-window request to `/redirect-proxy` SHALL open its `redirect_uri` (from the query or the hash) in the system browser only when that target is the channel's own server or a trusted domain.

#### Scenario: an untrusted redirect

- **WHEN** a page opens `assets://./redirect-proxy?redirect_uri=https%3A%2F%2Fevil.com%2F`
- **THEN** it is blocked as `untrusted_redirect_target`

#### Scenario: no target

- **WHEN** a page opens `assets://./redirect-proxy` with no `redirect_uri`
- **THEN** it is blocked as `missing_redirect_target`

### Requirement: Only the app's own pages may call the shell

Every call and event subscription from a page to the shell SHALL be answered only when the calling frame's address is one of the app's own pages. A call from any other address, or one that names no known handler, SHALL be logged and answered with nothing. A handler that throws SHALL answer `null`.

#### Scenario: a foreign frame

- **WHEN** a frame loaded from `https://example.com` calls a shell handler
- **THEN** nothing runs and it gets no result

### Requirement: Sign-in keeps a token in the system's secure storage

The app SHALL sign in through the server's native sign-in calls and keep the token it gets per server origin, encrypted with the operating system's secure storage, in `native-auth-tokens.json` in its data folder. Where secure storage is not available it SHALL keep the token in memory only and report the sign-in as `sessionOnly`. It SHALL add the token as a bearer to every HTTP and WebSocket request to that origin. Signing out SHALL tell the server, delete the token and clear the sign-in cookies.

#### Scenario: no keyring

- **WHEN** a user signs in on a system with no secure storage
- **THEN** the sign-in works until the app quits and is reported as `sessionOnly: true`

### Requirement: Tabs are kept across restarts

The main window SHALL show the app in tabs and keep their list, order, pinned state and active tab in `global-state.json` in its data folder, so they come back after a restart. A new tab SHALL open on the active tab's workspace at `/all`, titled "New Tab". The last remaining tab SHALL NOT close, and the close shortcut SHALL NOT close a pinned tab. Closing the active tab SHALL activate the tab that takes its place, or the last one. "Undo close tab" SHALL reopen the most recently closed tab.

#### Scenario: closing the only tab

- **WHEN** one tab is open and it is closed
- **THEN** it stays open

#### Scenario: undo

- **WHEN** a tab is closed and "Undo close tab" is chosen
- **THEN** a tab opens with the closed tab's workspace and views

### Requirement: A tab's menu pins, duplicates, splits and closes

A tab's context menu SHALL offer "Pin tab" or "Unpin tab", "Refresh tab" (which reloads the active tab), "Duplicate tab", then "Separate tabs" for a tab with several views or "Open in split view" for one with a single view, and, when more than one tab is open, "Close tab" and "Close other tabs". Pinned tabs SHALL sit before the others. "Close other tabs" SHALL keep the chosen tab and every pinned tab.

#### Scenario: close others

- **WHEN** three tabs are open, one of them pinned, and "Close other tabs" is chosen on an unpinned one
- **THEN** that tab and the pinned tab remain

### Requirement: The application menu and its shortcuts

The menu SHALL offer File > "New Doc" (Cmd or Ctrl+N), and under View: "Reload" (Cmd or Ctrl+R), "Open devtools", "New tab" (Cmd or Ctrl+T), "Close view" (Cmd or Ctrl+W), "Undo close tab" (Cmd or Ctrl+Shift+T), and next and previous tab (Ctrl+Tab, Ctrl+Shift+Tab). Cmd or Ctrl+1 to 8 SHALL switch to that tab and 9 to the last. Next and previous SHALL wrap around. Help SHALL offer "Learn More", "Open log file", "Check for Updates" and "Documentation".

#### Scenario: the ninth shortcut

- **WHEN** four tabs are open and Cmd or Ctrl+9 is pressed
- **THEN** the fourth tab is shown

#### Scenario: new doc from the menu

- **WHEN** File > "New Doc" is chosen
- **THEN** the main window is shown and a new note is made in the workspace's default mode

### Requirement: The tray icon has a menu of quick actions

While the tray is on, the app SHALL show a tray icon with the tooltip "NotesGraph" and this menu: "Open Journal", "New Page", "New Edgeless", "Quick Ask", "Capture an Idea", the recording items, "Open NotesGraph", "Menubar settings...", "About <app name>" and "Quit NotesGraph Completely...". The first three SHALL show the main window and act there. On Windows and Linux a left click SHALL open the menu, or show the main window when "open on left click" is set.

#### Scenario: a new page from the tray

- **WHEN** "New Page" is chosen in the tray menu
- **THEN** the main window is shown and a new page is made

### Requirement: Tray settings change how the window closes and starts

The tray settings SHALL be kept under `menubarState` as `{enabled, openOnLeftClick, minimizeToTray, closeToTray, startMinimized}`, with `enabled` true and the rest false by default. Turning `enabled` off SHALL remove the tray icon at once. With the tray on: `closeToTray` SHALL make closing the window hide it instead of quitting, `minimizeToTray` SHALL make the window's own minimise button hide it, and `startMinimized` SHALL start the app without showing its window.

#### Scenario: close to tray

- **WHEN** the tray and `closeToTray` are on and the window is closed on Windows
- **THEN** the window hides and the app keeps running

#### Scenario: the tray is off

- **WHEN** `enabled` is false and `closeToTray` is true and the window is closed on Windows
- **THEN** the app quits

### Requirement: Quick Ask opens a chat seeded from the clipboard

The global shortcut Cmd or Ctrl+Shift+Space, and the tray's "Quick Ask", SHALL open a window that stays on top, 480 by 640 at most, on the screen the pointer is on. It SHALL load the last active workspace's chat page with `quick=1` and `prompt` set to the clipboard's text, trimmed and cut to 4,000 characters; the page SHALL show no tabs or sidebar and put the prompt in the chat's input once. With no workspace opened yet, the main window SHALL be shown instead.

#### Scenario: text on the clipboard

- **WHEN** the clipboard holds "what is a CRDT?" and the shortcut is pressed
- **THEN** the Quick Ask window opens with "what is a CRDT?" in the chat input

#### Scenario: before any workspace

- **WHEN** the shortcut is pressed while the app has no workspace tab
- **THEN** the main window is shown and no Quick Ask window opens

### Requirement: A quick window keeps what is in it

Quick Ask and Capture SHALL each keep their own window. Opening one again SHALL reload it only when the workspace or, for Quick Ask, the clipboard text differs from the last time; otherwise it SHALL come back as it was left. Escape SHALL hide the window unless a dialog is open in it. A note opened from either SHALL open in a new tab of the main window.

#### Scenario: opened twice with the same clipboard

- **WHEN** Quick Ask is hidden with a half-typed question and opened again with the clipboard unchanged
- **THEN** the half-typed question is still there

### Requirement: Capture opens from a shortcut, the tray or a link

The global shortcut Control+Alt+Space, the tray's "Capture an Idea" and the link `notesgraph://capture` SHALL open the Capture window: the last active workspace's capture page with `quick=1`, always on top. When a shortcut cannot be registered, the app SHALL log a warning and carry on.

#### Scenario: the launcher link

- **WHEN** `notesgraph://capture` is opened while the main window is hidden
- **THEN** only the Capture window appears

### Requirement: A script makes a Capture launcher app for macOS

`scripts/make-capture-launcher.sh [protocol] [destination]` in the desktop app's folder SHALL build "NotesGraph Capture.app" with the capture icon, which opens `<protocol>://capture` and shows no Dock icon of its own while it runs. `protocol` SHALL default to `notesgraph` and `destination` to the user's Applications folder. On another system the script SHALL print that it builds a macOS app and exit 1.

#### Scenario: run on Linux

- **WHEN** the script is run on Linux
- **THEN** it exits 1 and makes nothing

### Requirement: Meeting recording needs a supported system and permissions

Recording SHALL be offered on macOS 14.2 and later and on Windows, and nowhere else. It SHALL run only while the meetings setting `enabled` is on (off by default) and, on macOS, the screen recording and microphone permissions are both granted. Turning it off SHALL abort a recording in progress and stop watching for meetings.

#### Scenario: turned off mid-recording

- **WHEN** recording is turned off while a recording runs
- **THEN** the recording is aborted and a new one can be started later

### Requirement: The app notices a meeting when a known app uses the microphone

About every 3 seconds the app SHALL check which other apps use the microphone, ignoring bundle identifiers that start `com.apple` or `pro.notesgraph`. When one whose name contains a known keyword (such as `zoom`, `meet`, `slack`) starts, recording mode `prompt` (the default) SHALL show a prompt to record it, `auto-start` SHALL start recording after 1 second if it still uses the microphone, and `none` SHALL do nothing. When it stops, an unanswered prompt SHALL go and a recording of it SHALL stop.

#### Scenario: the meeting ends

- **WHEN** a recording of a meeting app runs and that app stops using the microphone
- **THEN** the recording is stopped and saved

#### Scenario: an Apple app

- **WHEN** FaceTime or Safari starts using the microphone
- **THEN** nothing is prompted or recorded, though `facetime` and `safari` are among the keywords

### Requirement: One recording runs at a time

While a recording is starting, recording or finalizing, a call to start another SHALL start nothing and answer the one in progress. A recording SHALL be of one app's audio, or of all system audio when no app is named, written as an Opus file into `recordings` in the app's session data. Its state SHALL go `starting`, then `recording`. A start that fails SHALL show `start_failed` and free the slot for the next recording.

#### Scenario: a slow start

- **WHEN** a recording is started and the native recorder has not answered yet
- **THEN** the status is `starting`, and `recording` once it answers

#### Scenario: a failed start

- **WHEN** the native recorder fails to start
- **THEN** the status is `start_failed` and another recording can be started

### Requirement: A stopped recording waits to be imported

Stopping a recording SHALL move it to `finalizing` and, when the file is complete, to `pending_import`, and SHALL bring the main window forward. A stop that fails SHALL show `finalize_failed` and free the slot. Finished recordings SHALL be kept in the app's state file so that a restart or a missing workspace does not lose them.

#### Scenario: stop

- **WHEN** a running recording is stopped
- **THEN** its status goes from `finalizing` to `pending_import` without the popup clearing in between

### Requirement: The active tab claims a waiting recording

The active tab, once it has a workspace, SHALL claim the next waiting recording for that workspace, retrying every second until it can. A claim SHALL bind the recording to the workspace, fix its note's id as `recording-<id>`, and hold for 30 seconds before another claim may take it over. A recording bound to one workspace SHALL NOT be claimed by another. One recording SHALL be imported at a time.

#### Scenario: a claim

- **WHEN** recording 7 is claimed by workspace `workspace-1`
- **THEN** it is `importing`, bound to `workspace-1` with note id `recording-7`

#### Scenario: no workspace yet

- **WHEN** a recording waits and the active tab has no workspace open
- **THEN** the tab tries again each second and claims it for the workspace once one is open

### Requirement: An imported recording becomes a note with the audio

The import SHALL create the note "Recording <app name or System Audio> <time>", unless the note already exists, and add the audio to it as an attachment named "<app name or System Audio> <time>.opus" of type `audio/ogg`, with a transcription block that holds its duration, sample rate, channels and recording quality. It SHALL then open the note. An attachment of that name already in the note SHALL be reused.

#### Scenario: the same recording claimed again

- **WHEN** an import that already carries a note id is claimed again
- **THEN** the same note is used and no second note is made

#### Scenario: what the transcription block holds

- **WHEN** a recording of 120,000 ms at 48,000 Hz in 2 channels, marked degraded with an overflow count of 4, is imported
- **THEN** its transcription block holds those values with the type `audio/ogg`

### Requirement: A failed import keeps the file and is not retried

When an import fails after it was claimed, the recording SHALL be marked `import_failed` with the error's message, its file SHALL stay on disk, and it SHALL NOT be imported again by itself. Dismissing the failure SHALL clear it from the popup and keep the file.

#### Scenario: the upload fails

- **WHEN** saving the audio into the workspace fails after the claim
- **THEN** the recording is `import_failed` and leaves the import queue

### Requirement: A newly imported recording is transcribed when AI is on

When the import attached the audio for the first time and AI is turned on for the app, the app SHALL start transcribing the attachment without being asked. An import that found the attachment already in the note SHALL NOT start another transcription.

#### Scenario: AI is off

- **WHEN** a recording is imported with AI turned off
- **THEN** the note and attachment are made and no transcription starts

### Requirement: Recordings survive a restart

On start the app SHALL drop recordings that were only prompted, starting, recording or finalizing. A recording that was waiting or being imported SHALL wait again as `pending_import`, with no popup. Finished and failed ones SHALL NOT show a popup again.

#### Scenario: quit during an import

- **WHEN** the app restarts with one recording `importing`, one `imported` and one failed at import
- **THEN** the import queue holds the first as `pending_import` and no popup shows

### Requirement: A small popup shows the recording's state

While a recording has a state to show, a popup SHALL sit at the top right of the screen, on top of other windows. It SHALL read "Audio activity" with Dismiss and Start for a prompt; "<app>'s audio" or "Audio recording" with Stop while recording; "Importing..." while waiting; "Finished" with "Open app" when imported; "Failed to save" with Dismiss and, unless the start failed, "Open file". It SHALL close itself 10 seconds after a finished import and 30 seconds after a failure.

#### Scenario: after an import

- **WHEN** a recording is imported and the popup is left alone for 10 seconds
- **THEN** the popup closes

### Requirement: The tray menu starts and stops recordings

Where recording is offered, the tray menu SHALL show "Meetings are disabled" when the setting is off and "Required permissions not granted" when a permission is missing. Otherwise it SHALL offer "Start Recording Meeting" with "System audio (all audio will be recorded)" and each app now using the microphone, or, while one runs, "Recording (<app>)" ("Recording" for system audio) with "Stop", enabled only in the `recording` state. "Meetings Settings..." SHALL open the meetings settings.

#### Scenario: nothing recording

- **WHEN** one app is using the microphone and nothing is recording
- **THEN** the tray offers system audio and that app to record

### Requirement: Recording files are read only from the recordings folder

A page SHALL be able to read a recording's file, or have it shown in the file manager, only by a path that resolves inside the recordings folder; any other path SHALL be refused.

#### Scenario: a path outside

- **WHEN** a page asks to read `../../config.json` as a recording
- **THEN** the read is refused

### Requirement: An update is downloaded by itself and installed on request

With `autoDownloadUpdate` on (the default) a found update SHALL download by itself; otherwise only when the page asks. One download SHALL run at a time. The page SHALL hear of an update found, of download progress in percent and of an update ready to install. Installing SHALL happen only when the user asks, by quitting the app and starting the new version; the app SHALL NOT install by itself when it quits.

#### Scenario: automatic download is off

- **WHEN** an update is found with `autoDownloadUpdate` off
- **THEN** the page is told of the update and nothing is downloaded until it asks

### Requirement: The app checks its channel's release feed for updates

Outside development and internal builds, the app SHALL ask the release feed for its channel's newest release (`channel=<channel>`, `minimal=true`) on Help > "Check for Updates" and when the page asks. With `autoCheckUpdate` on (the default) it SHALL also check when the page hands it its update settings, and when a window gains focus over 30 minutes after the last such check. Channels other than `stable` SHALL accept prereleases. An empty channel SHALL fail the check.

#### Scenario: the newest release of a channel

- **WHEN** an app at version 0.10.0 checks the `beta` channel whose newest release is 0.16.3-beta.2
- **THEN** the update found is 0.16.3-beta.2

#### Scenario: an internal build

- **WHEN** an internal build checks for updates
- **THEN** no request is made

### Requirement: An update takes only installers that fit the machine

From a release's files the app SHALL take those named for its system (`macos`, `windows`, `linux`) and its processor: `x64` on x64, and on arm64 `arm64`, plus `x64` on macOS. On Windows it SHALL take only the installer kind it was installed with: `.exe` for a Squirrel install, `.nsis.exe` otherwise. A release with no `latest.yml` SHALL fail the check.

#### Scenario: an Apple silicon Mac

- **WHEN** release 0.18.0 is filtered for macOS on arm64
- **THEN** the arm64 and x64 `.dmg` and `.zip` files are taken

#### Scenario: Windows installed with NSIS

- **WHEN** release 0.18.0 is filtered for Windows x64 on an NSIS install
- **THEN** only `notesgraph-0.18.0-stable-windows-x64.nsis.exe` is taken

### Requirement: A workspace can be saved as a database file

Saving a workspace SHALL ask where, with the default name `<name>_<id>.notesgraph`, and write a compacted copy of its database there, not a copy of the live file. Saving over the workspace's own live database, also through a symlink to it, SHALL fail with `DB_FILE_PATH_INVALID`. A cancelled dialog SHALL answer `{canceled: true}`.

#### Scenario: saving over the live database

- **WHEN** the path chosen in the save dialog is the workspace's own database file
- **THEN** the save fails with `DB_FILE_PATH_INVALID` and the database is untouched

### Requirement: A workspace can be loaded from a database file

Loading SHALL take a `.db` or `.notesgraph` file, check its schema, and write a compacted copy into the app's data as a local workspace with a new id, which it answers. Files of the older database layout SHALL be accepted the same way. A file with unexpected schema objects SHALL fail with `DB_FILE_INVALID`, and a file that already sits inside the app's workspace data with `DB_FILE_PATH_INVALID`.

#### Scenario: a file with extra schema objects

- **WHEN** a database file holding an unexpected view or trigger is loaded
- **THEN** the load fails with `DB_FILE_INVALID`

### Requirement: Local workspaces are kept as folders and deleted through a trash

Local workspaces SHALL be listed from the folders under `workspaces/local` in the app's data that hold a `storage.db` and are not also under `deleted-workspaces`. Trashing a workspace SHALL move its folder to `deleted-workspaces/<id>`; deleting SHALL remove it for good. A workspace id or backup id that would resolve outside those folders SHALL be refused.

#### Scenario: trash

- **WHEN** a local workspace is trashed
- **THEN** its folder is gone from `workspaces/local` and present under `deleted-workspaces`

#### Scenario: an id that climbs out

- **WHEN** a workspace with the id `../../outside-delete-target` is deleted
- **THEN** the call is refused and the outside folder is untouched

### Requirement: Model keys of a workspace are kept encrypted on this machine

The app SHALL keep a workspace's own model API keys in `workspace-byok-keys.json` in its data folder, each encrypted with the system's secure storage, for the providers `openai`, `anthropic`, `gemini` and `fal`. Listing SHALL return the keys in their sort order without the secret. Updating a key without a new secret SHALL keep the old one. Where secure storage is not available listing and saving SHALL fail with "Secure BYOK key storage is not available."

#### Scenario: listing

- **WHEN** keys `local-openai` (order 1) and `local-gemini` (order 0) are stored and listed
- **THEN** the list is `local-gemini`, `local-openai` and contains no secret

#### Scenario: no secure storage

- **WHEN** a key is saved on a system with no secure storage
- **THEN** it is refused and nothing is written

### Requirement: Link previews are fetched by the shell, never from private addresses

For a bookmark the shell SHALL fetch the page's title, description, icon and image itself, with a 6 second limit. It SHALL return empty data for an address that is not `http` or `https`, that carries a user name or password, or whose host is or resolves to a loopback, private, link-local, carrier-grade NAT, multicast or reserved address.

#### Scenario: a loopback address

- **WHEN** a preview of `http://127.0.0.1:3000/` is asked for
- **THEN** the answer has no title, description, icon or image

### Requirement: A post on X is previewed through a third-party API

For a bookmark of a post on `x.com` or `twitter.com` (a link with `/status/<number>`), the shell SHALL NOT fetch the page. It SHALL ask `api.fxtwitter.com` for that status and answer the author's name as title, the author's avatar as icon, the post's text as description, and the post's first photo, else the author's banner, as image. When that fails it SHALL answer empty data.

#### Scenario: a post with a photo

- **WHEN** a preview of `https://x.com/someone/status/123` is asked for
- **THEN** status `123` is read from the third-party API and its first photo is the preview's image

### Requirement: Trashed workspaces can be listed, recovered and removed

The app SHALL list the workspaces under `deleted-workspaces`, newest first by the time their `storage.db` last changed. Recovering one SHALL check its database and write a compacted copy as a new local workspace with a new id, which it answers; a database that fails the check SHALL give no workspace. Removing one SHALL delete its folder under `deleted-workspaces`.

#### Scenario: a backup id that climbs out

- **WHEN** a backup with the id `../../outside-backup-target` is removed
- **THEN** the call is refused and the outside folder is untouched

### Requirement: Pages run sandboxed, without Node

Every window and tab the shell opens SHALL run with the Chromium sandbox on, context isolation on and Node integration off, and the app SHALL turn the sandbox on for all its renderer processes at start. A page reaches the shell only through the calls and events the shell offers.

#### Scenario: a page tries to use Node

- **WHEN** a script in a tab refers to `require` or `process`
- **THEN** they are not defined

### Requirement: Text can be found in a page

The call `findInPage:find` with a text and options SHALL search the calling page and answer the result of that search (match count and active match), or `null` when the result that arrives belongs to another search. `findInPage:clear` SHALL end the search and keep the selection.

#### Scenario: a new search overtakes an old one

- **WHEN** a result arrives whose request is not the one this call started
- **THEN** this call answers `null`

### Requirement: The app keeps a log file

The shell SHALL write its log lines of level info and above to a log file, and to the console only in development. Help > "Open log file" and the call `debug:revealLogFile` SHALL open that file with the system's default app, and `debug:logFilePath` SHALL answer its path.

#### Scenario: opening the log

- **WHEN** Help > "Open log file" is chosen
- **THEN** the log file opens in the system's default app for it

### Requirement: The app asks for the recording permissions on macOS

On macOS the call `recording:askForMeetingPermission` with `microphone` SHALL ask the system for microphone access and answer whether it was given; with `screen` it SHALL bring up the system's screen recording prompt. `recording:showRecordingPermissionSetting` SHALL open the matching Privacy pane of System Settings. On other systems both SHALL answer `false`. `recording:checkMeetingPermissions` SHALL answer `{screen, microphone}`, both `true` on Windows.

#### Scenario: on Windows

- **WHEN** a page asks for the microphone permission on Windows
- **THEN** the answer is `false`, and the permission check answers both as granted

### Requirement: A page hears whether the machine runs on battery

A page that subscribes to the event `power:power-source` SHALL be sent `true` at once when the machine runs on battery and `false` when on mains power, and the new value each time the power source changes.

#### Scenario: the charger is unplugged

- **WHEN** a subscribed page is open and the machine goes onto battery
- **THEN** the page is sent `true`

### Requirement: A page can put an image on the clipboard

The call `clipboard:copyAsPNG` with image bytes SHALL write that image to the system clipboard and answer `true`. Bytes that are not an image SHALL leave the clipboard alone and answer `false`.

#### Scenario: bytes that are no image

- **WHEN** the call is made with bytes that do not decode as an image
- **THEN** the answer is `false` and the clipboard is unchanged

### Requirement: DoorDash orders can be imported through a sign-in window

The command "Import DoorDash orders", on the desktop app only, SHALL open DoorDash's orders page in a window with its own cookie store and a button "Import these orders into NotesGraph". On that button, or when the window is closed, the app SHALL take the orders from what the page loaded and write a note "DoorDash Orders" with one line per order. With none found it SHALL warn "No DoorDash orders found" and create nothing.

#### Scenario: closed before anything loaded

- **WHEN** the window is closed before any order list has loaded
- **THEN** the warning "No DoorDash orders found" is shown and no note is made
