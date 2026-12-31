# android-app Specification

## Purpose
The Android app (`app.notesgraph.pro`) is the mobile web app in a native shell. The shell adds what a web page cannot do: taking shares from other apps, a second launcher icon for capture, a home-screen widget, a lock on opening the app, notes kept in SQLite on the phone, and a background push of offline edits. This spec covers the shell and the mobile pages it shows. Push notifications are in `apps/agent-push-notifications`, reading aloud in `notes/read-aloud`, dictation in `notes/voice-dictation`, and building the APK in `platform/release-and-deploy`.

## Requirements

### Requirement: The app is the mobile web app in one WebView

The app SHALL show the mobile web app from the bundle packed into the APK, or from the URL in `CAP_SERVER_URL` when that was set at build time (plain HTTP only when the URL starts with `http://`). The WebView SHALL have zoom and its scroll bars off. A release build SHALL never load mixed content and SHALL allow no cleartext traffic; a debug build allows both. Capacitor's own HTTP and cookie plugins SHALL be disabled, and its call logging SHALL be off.

#### Scenario: a build with no server URL

- **WHEN** the APK is built without `CAP_SERVER_URL`
- **THEN** the app loads the bundled web app and has no cleartext server configured

#### Scenario: a build pointed at a dev server

- **WHEN** the APK is built with `CAP_SERVER_URL` set to an `http://` address
- **THEN** the app loads the web app from that address with cleartext allowed

### Requirement: Pages and bottom tabs of the mobile app

Inside `/workspace/:workspaceId` the app SHALL serve `/home`, `/search`, `/all`, `/collection`, `/collection/:collectionId`, `/tag`, `/tag/:tagId`, `/journals`, `/agents`, `/capture`, `/deployments`, `/specs`, `/feature-flags`, `/monitoring`, `/trash` and `/:pageId` (a note), and SHALL send `/share/:workspaceId/:pageId` to that note. The bottom tab bar SHALL offer Home, All docs, Search, Journal, Agents and New page, and SHALL be hidden while the keyboard is up.

#### Scenario: the tabs on first open

- **WHEN** the mobile app opens on a note
- **THEN** the bottom tab bar shows Home, All docs, Search, Journal, the agents tab and the new-page tab

#### Scenario: a share link

- **WHEN** the app is opened at `/share/w1/p1`
- **THEN** it goes to `/workspace/w1/p1`

### Requirement: What each custom tab does

The Journal tab SHALL open `/journals`. The Agents tab SHALL open `/agents` and SHALL carry a dot while an agent run is going or a finished run waits to be reviewed. The New page tab SHALL create a note and open it, from the page template when the page-template setting is on and a template is chosen.

#### Scenario: a run is going

- **WHEN** one agent run session is running
- **THEN** the Agents tab shows its dot

#### Scenario: new page with a template set

- **WHEN** the page template setting is on with a template note chosen and the New page tab is pressed
- **THEN** a copy of the template is created and opened

### Requirement: The back button never dead-ends

The page header's back button SHALL go back in history, except at the first history entry, where it SHALL open `/home` of the workspace (or `/` outside a workspace). A page that sets its own back action SHALL use that instead; the capture page's goes to `/home`.

#### Scenario: a cold start on a note

- **WHEN** the app was opened straight on a note and back is pressed
- **THEN** the workspace's `/home` opens

### Requirement: Keyboard changes are reported in order

The app SHALL report the keyboard as visible only when its height is not 0, with the height less the system navigation bar. A hide that arrives while a show is still being measured SHALL win, and of two overlapping shows only the newer SHALL be reported. Going to the background SHALL count as a hide.

#### Scenario: a hide during the measurement

- **WHEN** the keyboard shows, hides before its height is measured, and the measurement then says 300
- **THEN** the only change reported is `{visible: false, height: 0}`

#### Scenario: two overlapping shows

- **WHEN** two shows overlap and the second is measured (280) before the first (300)
- **THEN** only `{visible: true, height: 280}` is reported

### Requirement: Requests carry the native sign-in token

The app SHALL sign in through the server's native flow and keep one token per server, encrypted with a key in the Android Keystore. Every `fetch` and `XMLHttpRequest` to an `http` or `https` origin with a stored token SHALL carry `Authorization: Bearer <token>`, also from the storage worker. On a 401 a `fetch` SHALL ask `POST /api/auth/native/refresh` once (concurrent 401s for one server share the call), store the new token and retry once; when the refresh fails the 401 SHALL be returned.

#### Scenario: an expired token

- **WHEN** a request with a stored token answers 401 and the refresh returns a new token
- **THEN** the new token is stored and the request is sent once more with it

#### Scenario: the refresh fails

- **WHEN** a request answers 401 and the refresh does not return a token
- **THEN** the caller gets the 401

### Requirement: Sign-in callbacks arrive on the notesgraph scheme

The app SHALL take `notesgraph://authentication` links. It SHALL close the in-app browser, read `method` (`magic-link` or `oauth`), the JSON `payload` and an optional `server`, and finish the sign-in on that server, or on the default server when none is named. A link with another method or no payload SHALL show "Invalid authentication url"; a `server` the app does not know SHALL show "Authentication callback server not found: <server>".

#### Scenario: a magic link comes back

- **WHEN** the app is opened with `notesgraph://authentication?method=magic-link&payload={"email":…,"token":…}`
- **THEN** the magic-link sign-in is finished on the default server

#### Scenario: an unknown method

- **WHEN** the link's `method` is `password`
- **THEN** a failure toast says "Invalid authentication url" and no sign-in is tried

### Requirement: Signing out forgets the server on this phone

Signing out of a server SHALL first ask that server to stop agent pushes to this phone (best effort: a failure does not stop the sign-out), then sign out at the server with the stored token, and SHALL delete the stored token whether or not the server's sign-out succeeded.

#### Scenario: the server cannot be reached

- **WHEN** the user signs out and the server's sign-out call fails
- **THEN** the stored token for that server is still deleted

### Requirement: The app takes text, images and chat exports shared from other apps

The app SHALL appear in the share sheet for `text/plain`, for one or several `image/*`, and for `application/zip` and `application/x-zip-compressed`. A share whose type starts with `image/` is an image share; one with an attached file of type `text/plain`, `application/zip`, `application/x-zip` or `application/x-zip-compressed` (parameters ignored) is a file share; other `text/*` with text is a text share. The title SHALL be the share's subject, else its title. One share SHALL be handled once.

#### Scenario: a WhatsApp export

- **WHEN** another app sends a file with type `application/zip`, `application/x-zip-compressed` or `text/plain; charset=utf-8`
- **THEN** it is taken as a file share

#### Scenario: text with no file

- **WHEN** another app sends `text/plain` with no attached file
- **THEN** it is not a file share and goes in as text

#### Scenario: several images

- **WHEN** another app sends several items with type `image/*`
- **THEN** it is taken as an image share

### Requirement: Shared images and files are copied into the app's cache

Each shared image SHALL be copied to the cache folder `shared-images` under a random name with its type's extension (`jpg` for JPEG, `svg` for SVG, `img` when unknown), and each shared file to `shared-files` keeping its extension (at most 8 letters or digits, `bin` when it has none). A file with no name SHALL be named after the share's subject, or `shared`, with `.zip` or `.txt`. An item that cannot be read SHALL be left out. Copies older than 24 hours SHALL be deleted at the next share.

#### Scenario: extensions

- **WHEN** images of type `image/jpeg`, `image/svg+xml`, `image/HEIC` and `image/*` are shared
- **THEN** their copies end in `jpg`, `svg`, `heic` and `img`

#### Scenario: a file with no name

- **WHEN** a zip with no display name is shared with the subject "WhatsApp Chat with Mom"
- **THEN** it is handed on as "WhatsApp Chat with Mom.zip"; with no subject and type `text/plain` it is "shared.txt"

### Requirement: A share is handed to the web app, which waits for it

The shell SHALL pass a share to `window.notesgraphReceiveShare` as `{text?, title?, images?: [{path, type}], files?: [{path, type, name}]}`, asking every 500 ms, up to 60 more times, until the function exists. When no workspace is open yet, the web app SHALL keep the share in local storage under `notesgraph:pendingShare`, try again every 2 seconds, also after a restart, and drop it after 24 hours.

#### Scenario: a share on a cold start

- **WHEN** text is shared while the app is not running
- **THEN** the shell keeps asking until the web app has booted, then hands the share over

#### Scenario: a share before signing in

- **WHEN** a share arrives and no workspace is open
- **THEN** it is stored with the time it arrived and made into a note once a workspace is open

### Requirement: A share becomes a note in the open workspace

From a share the app SHALL create a note in the current workspace, add it to today's journal and open it. Links SHALL become bookmark cards, other text paragraphs, and images image blocks after the text. The title SHALL be the shared title (at most 200 characters), else the first text (at most 80), else the first link's host, else "Shared image" or "Shared images", else "Shared note". A shared text file SHALL give its text when the share has none. WhatsApp exports SHALL go to the chat import.

#### Scenario: text with a link

- **WHEN** "Look at this" and, on the next line, `https://example.com/a b` are shared
- **THEN** the note has the paragraph "Look at this", a bookmark for `https://example.com/a` and the paragraph "b"

#### Scenario: titles

- **WHEN** a link to `https://example.com/a` is shared with the title " Article ", then with no title, and then three images are shared with no text
- **THEN** the notes are titled "Article", "example.com" and "Shared images"

#### Scenario: a file that is not an image among the images

- **WHEN** a PDF is passed where an image is expected
- **THEN** no block is added for it

### Requirement: A second launcher icon opens capture

The app SHALL install a second launcher icon, "NG Capture", that opens the same app on `/capture`, listening at once. On a cold start from that icon the first page SHALL be capture instead of home.

#### Scenario: a cold start from the capture icon

- **WHEN** the app is not running and "NG Capture" is pressed
- **THEN** the app opens on the capture page with dictation listening

### Requirement: Notifications, widgets and the capture icon open one target

A notification, widget or launcher icon SHALL name its target as `{workspaceId, docId, blockId, journal, jobId, askQuestionId, capture}`. The shell SHALL hand it once to `window.notesgraphOpenFromNotification`, asking every 500 ms, up to 60 more times, until it returns true. `capture` opens `/capture`; `journal` opens `/journals?date=<day>`; `jobId` opens `/agents?job=<id>`, plus `&ask=<id>` for an `askQuestionId`, ahead of a note; a `docId` opens that note at `blockId`; nothing opens `/agents`.

#### Scenario: the page for each kind of target

- **WHEN** the targets are `{capture: true}`, `{journal: "2026-12-24"}`, `{jobId: "a b", docId: "doc-1"}` and `{docId: "doc-1"}`
- **THEN** the pages are `/capture`, `/journals?date=2026-12-24`, `/agents?job=a%20b`, and for the last the note itself

#### Scenario: a note at its block, and nothing in particular

- **WHEN** the target is `{docId: "doc-1", blockId: "block-1"}`, and then `{}`
- **THEN** the note `doc-1` opens at `block-1`, and then `/workspace/ws-1/agents` opens

### Requirement: A target waits for its workspace's page

The web app SHALL answer false, so that the shell asks again, while no workspace is open or the workspace's page is not yet on screen. A target in another workspace SHALL be opened by loading `/workspace/<id>/…` for it.

#### Scenario: the target arrives before the page shows

- **WHEN** `{jobId: "job-1", askQuestionId: "question-1"}` arrives before workspace `ws-1` is on screen, and again after
- **THEN** the first answer is false and the page stays, and the second opens `/workspace/ws-1/agents?job=job-1&ask=question-1`

### Requirement: The app lock is turned on only after a successful unlock

Settings SHALL show an app lock switch where the app has one. Its state SHALL be `{available, enabled}`, `available` meaning the phone has a biometric or a screen lock to ask for. Turning it on SHALL first raise the unlock prompt and turn on only when that succeeds; on a phone with nothing to ask for it SHALL stay off. Turning it off SHALL ask for nothing. Changing it SHALL start a refresh of the home-screen widgets at once.

#### Scenario: the prompt is cancelled

- **WHEN** the switch is turned on and the unlock prompt is cancelled
- **THEN** the lock stays off and the switch shows off

#### Scenario: a phone with no screen lock

- **WHEN** the phone has no screen lock and the lock is off
- **THEN** the switch is disabled with a note that it is not available

### Requirement: A locked app shows a cover until it is unlocked

With the lock on, the app SHALL lock on a cold start and on coming back after 60 seconds or more in the background, counted for the whole app. Locked, it SHALL cover the notes with "NotesGraph is locked" and an Unlock button, ask for the fingerprint, face or screen lock once by itself, and make Back leave the app. The system's unlock screen SHALL NOT count as leaving. If the phone no longer has a screen lock, the app SHALL NOT lock.

#### Scenario: back within the minute

- **WHEN** the app is left and opened again within 60 seconds
- **THEN** no unlock is asked for

#### Scenario: the prompt is dismissed

- **WHEN** the unlock prompt is dismissed
- **THEN** the cover stays and the prompt comes back only when Unlock is pressed

### Requirement: A locked app keeps its notes out of the recents screen

While the lock is on, the app SHALL put the cover up as it goes to the background, and on Android 13 and later SHALL turn off its screenshot in the recent-apps screen, also for the widget's chooser and the agent question screen. The cover SHALL take the app's own light or dark mode.

#### Scenario: leaving a locked app

- **WHEN** the lock is on and the user switches to another app on Android 13
- **THEN** the recent-apps screen shows no picture of the notes

### Requirement: A widget shows one note or today's journal

The app SHALL offer a home-screen widget, "Note", resizable both ways. Its chooser SHALL offer today's journal or a note found by title (searched 300 ms after typing stops), and a look: text size Small, Medium or Large (12, 14, 16 sp), line spacing Compact, Normal or Roomy, and colours Phone, Light or Dark. A widget SHALL keep the workspace it was set up with. With no cloud workspace open in the app, a new widget's chooser SHALL only offer to open the app. The app lock SHALL guard the chooser.

#### Scenario: no cloud workspace

- **WHEN** a widget is added while the app has only a local workspace open
- **THEN** the chooser says to open NotesGraph and sign in to a cloud workspace first

#### Scenario: a new look for the same note

- **WHEN** a placed widget is reconfigured and "Keep showing" is pressed with another text size
- **THEN** the widget redraws the copy it has in the new size and keeps its note

### Requirement: A widget reads its note from the server

A widget SHALL read with the app's sign-in from the notes API: `GET /api/notes/workspaces/:id/docs/:docId/markdown` for a note, `GET /api/notes/workspaces/:id/journal?date=<the phone's day>` for a journal, and `GET /api/notes/workspaces/:id/docs?q=` for the chooser's search. A journal SHALL also get the day's calendar events and, when the app's journal weather is on, the weather from Open-Meteo (8 second time limits); when either fails the journal SHALL show without it.

#### Scenario: the calendar cannot be read

- **WHEN** a journal widget refreshes and the events query fails
- **THEN** the journal's text is shown with no events

### Requirement: When a widget refreshes

Widgets SHALL refresh, only with a network connected, every 30 minutes, 20 seconds after the app is left, when the refresh button is pressed, when a widget is added or changed, and when the app's workspace, weather setting or lock changes. A newer refresh SHALL replace one still running. A refresh that lost its connection SHALL be tried again up to 4 times, backing off from 30 seconds. Removing a widget SHALL delete what was kept for it; removing the last SHALL stop the half-hourly refresh.

#### Scenario: leaving the app

- **WHEN** the app goes to the background and a widget is placed
- **THEN** a refresh is queued for 20 seconds later

#### Scenario: no connection

- **WHEN** a refresh fails with a connection error
- **THEN** it is tried again later, up to 4 times

### Requirement: A widget shows the note's Markdown as plain lines

A widget SHALL show at most 200 lines, each cut to 500 characters ending in "…". Headings SHALL be bold, tasks "☐" or "☑", bullets "•", quotes "│", and a table its rows as cells joined by " · " with the first row bold. Links and inline marks SHALL show as their text; images SHALL be left out; code SHALL be kept as written. Blank lines, tasks and bullets with no text, tables with no rows, and headings with nothing under them SHALL be left out.

#### Scenario: a journal's empty scaffolding

- **WHEN** the Markdown has "## Work" over an empty task and an empty table, then "## notes graph" over the task "the phone widget:" with a nested task
- **THEN** the lines are "notes graph", "☐ the phone widget:" and the nested task indented

#### Scenario: a table with rows

- **WHEN** the Markdown is `|Status|Deadline|`, `|---|---|`, `|open|Friday|`
- **THEN** the lines are "Status · Deadline" and "open · Friday"

#### Scenario: a heading with nothing under it

- **WHEN** the Markdown is "# A", "## B", "x", "# C"
- **THEN** the lines are "A", "B" and "x"

### Requirement: A widget keeps its last copy and says when it is stale

A widget SHALL keep its last copy (at most 32,000 characters of Markdown) and show it when a refresh fails, under "Couldn't refresh (<reason>). Showing the last copy."; with no copy it SHALL say "Couldn't load this note. Tap refresh to try again." The reason SHALL be the server's message, or "no network", "the server took too long", "can't reach the server", "secure connection failed" or "connection failed".

#### Scenario: offline with a copy

- **WHEN** a refresh fails because the server's name cannot be resolved and a copy is kept
- **THEN** the copy is shown under "Couldn't refresh (no network). Showing the last copy."

### Requirement: A widget says when there is nothing to show

A widget SHALL say "Loading…" until its first copy arrives, "This note is empty. Tap to write in it." for a note with no lines, and "Nothing written today yet. Tap to start today's page." for a day with no journal. Its title SHALL be the note's title from the server, else today's date for a journal, else the title it was chosen by, else "Untitled".

#### Scenario: a day with no journal page

- **WHEN** a journal widget refreshes on a day whose journal has not been started
- **THEN** it shows the date as its title and "Nothing written today yet. Tap to start today's page."

### Requirement: A journal widget shows today's events and weather

A journal widget SHALL list today's calendar events above the notes, all-day ones first and then by start time, as "<start>–<end>  <title>" or "All day  <title>", leaving out cancelled events. With weather it SHALL show a band across the top: a sky for the kind of weather and day or night, the temperature, the condition, "H <high>° · L <low>°" and a what-to-wear line. Events and weather kept from an earlier day SHALL NOT be shown.

#### Scenario: a copy from yesterday

- **WHEN** a journal widget draws a copy whose date is not today
- **THEN** it shows neither that copy's events nor its weather

#### Scenario: the weather band's words

- **WHEN** the forecast now is 11.6°, rain, by day, with a high of 14.4° and a low of 7.5°
- **THEN** the band reads "12°", "🌧 Rain" and "H 14° · L 8°"

### Requirement: The widget's what-to-wear line

The line SHALL name a garment for the coldest hour still to come from 07:00 to 21:00 (later, the hours left), by how it feels: under 0 °C heavy coat, under 5 winter coat, under 10 coat, under 15 light jacket, under 20 long sleeves, under 25 T-shirt, else shorts and T-shirt. When the warmest hour is 8 °C or more above the coldest and calls for another garment, the line SHALL read "Layers: <first worn>, <second> by <hour>".

#### Scenario: after nine in the evening

- **WHEN** it is 22:00 and the hours from 22:00 feel like -2 °C
- **THEN** the line reads "Heavy coat · hat and gloves"

#### Scenario: a day that warms

- **WHEN** it is 6 °C at 07:00 rising to 17 °C at 15:00 and the clock has twelve hours
- **THEN** the line reads "Layers: coat, long sleeves by 3 PM"

### Requirement: What to take along is added to the what-to-wear line

After the garment the line SHALL add, joined by " · ": "hat and gloves" with a heavy coat; "umbrella" when an hour still to come has a 50% or higher chance of rain or snow; "wind layer" when the wind reaches 30 km/h and the garment is long sleeves or lighter; and "sunglasses, sunscreen" when the UV index reaches 6 in a daytime hour. A forecast in Fahrenheit and mph SHALL be converted before these rules are applied.

#### Scenario: a wet afternoon

- **WHEN** every hour feels like 6 °C, 16:00 has a 70% chance of rain, and it is 09:00, then 17:00
- **THEN** the line reads "Coat · umbrella", then "Coat"

#### Scenario: a jacket already keeps the wind out

- **WHEN** every hour is 12 °C with wind at 40 km/h
- **THEN** the line reads "Light jacket"

#### Scenario: a windy summer day in Fahrenheit

- **WHEN** every hour is 77 °F with wind at 20 mph and UV 8 at 13:00
- **THEN** the line reads "Shorts and T-shirt · wind layer · sunglasses, sunscreen"

### Requirement: Pressing a widget opens its note, and a locked app hides it

Pressing a widget SHALL open the app on its note, or on today's journal page for a journal widget; a widget with nothing chosen SHALL open the chooser and say "Tap to choose a note or today's journal." From the first refresh after the app lock is turned on, every widget SHALL show only "NotesGraph is locked. Tap to open it." and the copy kept for it SHALL be deleted. That refresh, like every refresh, waits for a network.

#### Scenario: the lock is turned on

- **WHEN** the app lock is turned on with a widget placed and the phone online
- **THEN** the widget is redrawn at once with the locked message and its kept copy is gone

#### Scenario: the lock is turned on offline

- **WHEN** the app lock is turned on with no network
- **THEN** the widget keeps showing its note until a network is there and the refresh runs

### Requirement: Notes are kept on the phone in SQLite

The app SHALL keep each space's notes, attachments, sync clocks and keyword index in one SQLite file at `workspaces/<space type>/<peer>/<space id>.db` in the app's files folder, with characters in the peer that are unsafe in a path turned into `_`. The web app SHALL reach it through the native plugin `NbStoreDocStorage`. The record of which notes have been indexed SHALL be kept in the WebView's IndexedDB, not in that file.

#### Scenario: a cloud workspace is opened

- **WHEN** the web app connects the store for workspace `w1` of a server
- **THEN** the file `workspaces/workspace/<server id>/w1.db` is opened, and created with its folder when it is not there

### Requirement: Offline edits are pushed in the background

A setting, on by default (`notesgraph:setting:background-sync-enabled`), SHALL let the app push local edits while it is closed. One second after the setting, the workspaces or the accounts change, the app SHALL give the shell a manifest `{serverBaseUrl, clientVersion, spaces}` for the first signed-in cloud server with a workspace, each space as `{universalId, spaceType, spaceId, dbPeer, peerId}`. With the setting off or no cloud space to sync it SHALL cancel the work and delete the manifest.

#### Scenario: the setting is turned off

- **WHEN** background sync is switched off in settings
- **THEN** the manifest is deleted and the periodic work is cancelled

#### Scenario: only a local workspace

- **WHEN** the only workspace is local
- **THEN** no manifest is built and the work is cancelled

### Requirement: The background push runs every 15 minutes with a network

The shell SHALL run the push every 15 minutes when a network is connected, without the WebView. A run SHALL do nothing with no manifest, no server address, or neither a stored token nor a stored session cookie, and SHALL skip a space whose database file does not exist. It SHALL only send local edits, never fetch. When some notes could not be pushed, or the run throws, it SHALL be retried.

#### Scenario: signed out

- **WHEN** a run finds a manifest but no token and no session cookie for its server
- **THEN** it ends without pushing and without asking for a retry

#### Scenario: some notes fail

- **WHEN** a run pushes and reports one note failed
- **THEN** the run asks to be retried

### Requirement: The web app reaches the shell through named native plugins

The shell SHALL register these Capacitor plugins for the web app: `AgentPush`, `AIButton`, `AppLock`, `Auth`, `HashCash`, `LocalSpeechToText`, `NbStoreDocStorage`, `NoteWidget`, `NotesGraphTheme`, `Preview`, `ReadAloud` and `SpeechToText`. `Preview` SHALL render Mermaid and Typst code to SVG (`renderMermaidSvg`, `renderTypstSvg`, each `{code, options}` to `{svg}`), and `HashCash.hash` SHALL mint the proof-of-work stamp for a `{challenge}`, at 20 bits unless `bits` is given.

#### Scenario: a Mermaid preview fails

- **WHEN** the web app calls `Preview.renderMermaidSvg` with code that cannot be rendered
- **THEN** the call is rejected with "Failed to render Mermaid preview."

### Requirement: Pages meant for another window open in the in-app browser

A page the web app would open in a popup window, such as a sign-in provider's page, SHALL open in the in-app browser. The app SHALL give `notesgraph` as its link scheme, so that such a page comes back through a `notesgraph://` link, and SHALL close the in-app browser when any such link opens the app.

#### Scenario: signing in with a provider

- **WHEN** the user starts an OAuth sign-in
- **THEN** the provider's page opens in the in-app browser, and it is closed when `notesgraph://authentication` brings the user back

### Requirement: The app declares six permissions

The app's own manifest SHALL ask for `INTERNET`, `POST_NOTIFICATIONS`, `RECORD_AUDIO`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK` and `WAKE_LOCK`, and no others. It SHALL NOT ask for storage, contacts or location: shares arrive as content lent by the sharing app, and the widget's weather uses the place set in the app.

#### Scenario: an image is shared

- **WHEN** another app shares an image
- **THEN** the app copies it from the content the share lends it, with no storage permission

### Requirement: The app recovers from a dead WebView renderer

When the WebView's renderer process dies (reported on Android 8 and later), the app SHALL drop the WebView and recreate its screen, which reloads the notes. A second death within 10 seconds of a recovery SHALL close the screen instead.

#### Scenario: the renderer is killed for memory

- **WHEN** the renderer dies and none died in the last 10 seconds
- **THEN** the screen is recreated and the app loads again

### Requirement: Release builds keep a log and upload earlier days

A release build SHALL write log lines of level info and above to one file per day under `logs` in its files folder and to Crashlytics; a debug build SHALL log to the console only. After the first page load, log files of earlier days SHALL be uploaded to the app's Firebase storage under `android_log/<user id>/` and each deleted once uploaded. An on-screen debug console SHALL appear when the flag `enable_debug_console` is on.

#### Scenario: yesterday's log

- **WHEN** a release build finishes its first page load and holds a log file from yesterday
- **THEN** that file is uploaded and, when the upload succeeds, deleted
