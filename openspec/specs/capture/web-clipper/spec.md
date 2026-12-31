# web-clipper Specification

## Purpose

A browser extension that turns the open page into a NotesGraph note: its text, images, videos and, for a YouTube video, an optional transcript. The note is made first and filled in afterwards. The extension writes through the server's `/api/clipper` routes, or through the app in a tab at `/clipper/import` when it cannot. The popup also files the new note under a parent note.

## Requirements

### Requirement: Clipping starts when the popup opens

The extension SHALL start clipping the active tab as soon as its popup opens, with no button to press, and when the `clip-page` command runs (Ctrl+Shift+Y, or Command+Shift+Y on a Mac). When the clip does not start within 10 seconds the popup MUST show `The clipper didn't start. Reload the page and try again.`

#### Scenario: Opening the popup clips the page

- **WHEN** the popup is opened on a web page
- **THEN** the page is clipped, the popup shows `Clipped to NotesGraph.` and a link to the note at `<app address>/workspace/<workspace id>/<note id>`

### Requirement: Pages that cannot be clipped

The extension MUST refuse a tab whose address starts with `chrome:`, `chrome-extension:`, `edge:` or `about:`, and a missing tab, with the error `This page cannot be clipped.`

#### Scenario: A browser page

- **WHEN** the popup is opened on a `chrome:` page
- **THEN** no note is made and the error is `This page cannot be clipped.`

### Requirement: One clip of a page at a time

While a tab's page is still being clipped, opening the popup again on the same tab and address SHALL show the clip in progress and MUST NOT start another. The current clip is kept in `chrome.storage.session` under `clip`, with a phase of `starting`, `reading` (the note exists), `done`, `failed` or `existing`, and a mode of `api` or `tab`.

#### Scenario: Popup reopened mid-clip

- **WHEN** the popup is reopened while the same tab at the same address is still in phase `reading`
- **THEN** the popup shows that clip and no second note is made

### Requirement: Where a clip goes

The `clipWorkspace` setting SHALL decide the destination. A saved cloud workspace is written through the server API. `local` goes through a NotesGraph tab, with no reason shown. Unset uses the user's only cloud workspace, else a tab. Such a tab MUST carry a reason the popup shows: `Choose a workspace in Settings to clip without opening a NotesGraph tab.`, `Not signed in to NotesGraph: finish in the NotesGraph tab.`, or `<error> The clip went through a NotesGraph tab instead.`

#### Scenario: The workspace list cannot be read

- **WHEN** `clipWorkspace` is unset and the server answers 502 to the workspace list
- **THEN** the clip goes through a NotesGraph tab with the reason `NotesGraph answered 502; try again shortly. The clip went through a NotesGraph tab instead.`

#### Scenario: Several workspaces and none chosen

- **WHEN** `clipWorkspace` is unset and the server lists two workspaces
- **THEN** the clip goes through a NotesGraph tab and the popup shows `Choose a workspace in Settings to clip without opening a NotesGraph tab.`

#### Scenario: A local workspace chosen in Settings

- **WHEN** `clipWorkspace` is `local`
- **THEN** the clip goes through a NotesGraph tab, the workspace list is not asked for, and the popup shows no reason

### Requirement: How a failed server call is sorted

The extension SHALL send every `/api/clipper` and `/graphql` call with the browser's NotesGraph cookies and sort a failure into one of three kinds. A 401 is `signed-out` (`Sign in to NotesGraph first.`). No answer, or a status of 500 or more, is `unreachable` (`NotesGraph can't be reached (<cause>).` or `NotesGraph answered <status>; try again shortly.`). Any other refusal is `failed`, with the server's own message or `NotesGraph answered <status>.`

#### Scenario: The server is restarting

- **WHEN** the server answers 502 to a clipper call
- **THEN** the failure is of the kind `unreachable`

#### Scenario: No session

- **WHEN** the server answers 401 to a clipper call
- **THEN** the failure is of the kind `signed-out`

### Requirement: The note is made before the page is read

A clip written through the API SHALL first create the note with the tab's title (or `Clipped page`), a link `[Original](<page address>)` and the line `_Clipping the page…_`, then replace that body once the page is read. If creating the note fails because the user is signed out or the server cannot be reached, the clip MUST switch to a NotesGraph tab. Any other error fails the clip.

#### Scenario: Signed out when the note is made

- **WHEN** the server answers 401 to the request that creates the note
- **THEN** a tab opens at `/clipper/import`, the clip's mode becomes `tab` and its reason is `Not signed in to NotesGraph: finish in the NotesGraph tab.`

### Requirement: A page clipped before is not clipped again

Unless the user chose `Clip again`, the extension SHALL ask for the earlier clip of the same page. When there is one, the clip ends in phase `existing` on that note: no content is sent, no video is fetched, and a tab opened for the clip is closed. The popup MUST show `You clipped this page before.`, a link to the note and a `Clip again` button, and MUST hide the parent picker.

#### Scenario: Second clip of one page

- **WHEN** the popup is opened on a page that was clipped before
- **THEN** the popup links to the earlier note and offers `Clip again`, and no new note is made

#### Scenario: Clip again

- **WHEN** the user presses `Clip again`
- **THEN** a new note is made for the page and the parent picker is shown

### Requirement: Clipping through a NotesGraph tab

For a tab clip the extension SHALL open `<app address>/clipper/import` in a background tab and post `{type: 'notesgraph-clipper:import', payload}` to it with a reply port, every 500 ms for up to 20 seconds. The first payload has `pending: true`, `reuseExisting`, and `workspace: 'last-open-workspace'`. The full payload follows with the markdown, attachments and source address. If the app does not answer the first message, the tab MUST be brought to the front and the content still sent.

#### Scenario: The app does not answer

- **WHEN** the import page gives no answer to the pending message
- **THEN** the NotesGraph tab is brought to the front and the full clip is posted to it

### Requirement: The app's import page

The page at `/clipper/import` SHALL import by itself only when the user is signed in, the payload names `last-open-workspace` and that workspace is the one last open; otherwise it shows sign-in or a workspace chooser. It MUST answer the pending message with `notesgraph-clipper:import:created` carrying the workspace, the note id and `existing` when an earlier clip was found, answer the full one with `notesgraph-clipper:import:success`, and then close its window.

#### Scenario: Earlier clip found by the app

- **WHEN** the pending message has `reuseExisting` and the workspace holds a clip of the same address
- **THEN** the page answers `notesgraph-clipper:import:created` with that note's id and `existing: true`, and makes no note

### Requirement: Requests to the app in a tab

For a tab clip the extension SHALL list parents and file the note by posting `{type: 'notesgraph-clipper:request', request: {id, action, workspace, docId, filing}}` with `action` `targets` or `file`. The app answers `notesgraph-clipper:answer`, runs each request id once, and ignores messages from another window. The extension waits 15 seconds in the clip's own tab and 30 seconds in a tab it opens for the request and then closes. With no answer, filing MUST fail with `NotesGraph didn't answer.`

#### Scenario: Filing after the clip's tab closed

- **WHEN** a parent is picked after the clip's tab has closed
- **THEN** a NotesGraph tab is opened for the request, the note is filed, and that tab is closed

### Requirement: Failures are shown on the toolbar button

When a clip fails the extension SHALL set the phase to `failed`, put a red `!` badge on its toolbar button and set the button's tooltip to `Last clip didn't reach NotesGraph: <reason>`, cut to 300 characters. The popup shows `The clip didn't reach NotesGraph: <error>` with a `Try again` button. The next clip clears the badge. A page that cannot be read does not fail the clip: the note MUST say `Couldn't clip the page: <reason>`.

#### Scenario: The page does not answer

- **WHEN** the page gives nothing back within 30 seconds
- **THEN** the note's body is the title, the `Original` link and `Couldn't clip the page: The page didn't respond. Reload it and try again.`

### Requirement: What is read from a page

The extension SHALL read the title, text, images and videos in the page. The title is the page's `og:title`, else the tab title without a leading unread count like `(3)`; YouTube, LinkedIn and Facebook pages have their own rules. Text comes from `<article>`, else `<main>`, else the body. It MUST collect at most 24 image addresses (`og:image`, `twitter:image`, then `<img>`; no `data:` or `blob:` addresses, nothing 2 pixels or smaller), 8 direct video links and 8 embedded YouTube players.

#### Scenario: A LinkedIn post

- **WHEN** a LinkedIn post page is clipped
- **THEN** the title is the post's first line, cut at a word to at most 120 characters and ended with `…` when cut

### Requirement: Images kept with the clip

The extension SHALL download up to 12 images per clip, or 24 for an X thread, in the page with the user's cookies and then without. It MUST keep only responses of an `image/*` type of at most 8,000,000 bytes, give each 8 seconds, and name them `image-<n>.<extension>`.

#### Scenario: An oversized image

- **WHEN** an image on the page is larger than 8,000,000 bytes
- **THEN** it is left out of the clip and the other images are kept

### Requirement: X threads

On an `x.com` or `twitter.com` post page the extension SHALL clip the author's run of posts around the open one. It scrolls for up to 12 seconds and reads at most 150 posts. Photos are taken at `name=large` and placed after their post's text. The note MUST say `> 🧵 Thread of N posts.`, or `> 🧵 The first N posts of the thread: the rest didn't load in time.` when the scroll ran out.

#### Scenario: A photo stays with its post

- **WHEN** a thread of three posts `Part one`, `Part two` and `Part three` has one photo, on the first post
- **THEN** the note's text has the photo right after `Part one` and before `Part two`

### Requirement: The article of a cloud clip

For an API clip that is not a thread, the extension SHALL send the page's HTML, without scripts, styles, form fields and hidden parts, to `POST <app address>/clip/read` with `images: true` and `maxCharacters: 100000`, and use the returned markdown as the note's text when it is a whole article. It MUST NOT send the page for a tab clip, for x.com, twitter.com, linkedin.com, facebook.com, fb.watch, youtube.com or youtu.be, or when the HTML is over 6,000,000 characters.

#### Scenario: A cloud clip keeps the reader's article

- **WHEN** an article page is clipped into a cloud workspace and the reader answers with markdown ending `## From the reader`
- **THEN** the HTML sent held the page's `<h1>An article</h1>` and the note's markdown ends with `## From the reader`

#### Scenario: Not a whole article

- **WHEN** the reader answers that the page is not an article, or that its text was cut, or does not answer within 15 seconds
- **THEN** the note keeps the text the extension read from the page

### Requirement: A page's own video files

The extension SHALL attach a page's whole video files when it can find them: LinkedIn's progressive MP4 sources, Facebook's playable links nearest the open video with HD first, X's MP4 links matched to the post's own players (up to 4 videos, largest up to 1080p first), and any plain `<video>` source that is not `blob:`, `.m3u8` or `.mpd`. All of a clip's videos together MUST stay within 150 MiB and 120 seconds of download time.

#### Scenario: Two videos in one post

- **WHEN** a post with two downloadable videos is clipped
- **THEN** both are attached in the post's order and the note says `> 📹 2 videos downloaded.`

#### Scenario: A stream-only page

- **WHEN** a page's only `<video>` plays a `blob:` address and the page names no file
- **THEN** no whole file is found for it

### Requirement: What counts as a video file

The extension SHALL try each candidate file first with its own request, sent with cookies, then from inside the page, with cookies and then without. It MUST keep a response only when it is OK, not empty, and of type `video/*` (but not one containing `segment`), `application/octet-stream` or no type. Its own request also refuses a file whose first box is `styp`, `moof` or `sidx`; the try from inside the page does not check that. A WebM file is attached as `.webm`, any other as `.mp4`.

#### Scenario: A candidate that is not a video

- **WHEN** a candidate answers with type `text/html` to both tries
- **THEN** it is not kept and the next candidate of that video is tried

#### Scenario: A stream segment answered to the extension's own request

- **WHEN** the extension's own request gets type `video/mp4` and bytes whose first box is `moof`
- **THEN** that answer is not kept and the same address is tried from inside the page

### Requirement: Layout of a clipped note

The extension SHALL build the note's markdown in this order: `# <title>` (the page's title, else its site name, else `Clipped page`); `[Original](<address>)`; one line about video (`> 📹 Video downloaded.`, `> 📹 N videos downloaded.`, the recording line or the failure line); the thread line; images not placed in the text as `![](image-<n>.<ext>)`; a `Video: <address>` line for each direct video link; the text; and last the transcript section or its `No transcript` line.

#### Scenario: One video downloaded

- **WHEN** a page with one downloadable video and no transcript is clipped
- **THEN** the line under the `Original` link is `> 📹 Video downloaded.`

### Requirement: YouTube videos are downloaded by the server

On a YouTube video page with no downloaded file of its own, the extension SHALL send `POST <app address>/clip/video/jobs` with `{url, maxBytes, cookies}`: `https://www.youtube.com/watch?v=<id>`, 150 MiB, and the browser's `youtube.com` cookies (none when `sendYoutubeCookies` is off). It asks `<jobs>/<id>` every 3 seconds for up to 10 minutes, then fetches `<jobs>/<id>/file`. The toolbar badge shows `…` meanwhile. On failure the note MUST say `> 📹 The video wasn't downloaded: <reason>`.

#### Scenario: Server without video download

- **WHEN** the server answers 404 or 405 to the job request
- **THEN** no video is attached and the reason is `this NotesGraph server can't download YouTube videos`

#### Scenario: The finished file is too large

- **WHEN** the job ends as `done` with a `size` over the limit sent
- **THEN** the file is not fetched and the reason is `the video is too large to attach`

#### Scenario: The job never finishes

- **WHEN** the job is still not `done` or `failed` when the 10 minutes have passed
- **THEN** the reason is `the download took too long`

#### Scenario: The job fails

- **WHEN** the job's state is `failed`
- **THEN** the reason is the job's `error`, or `the download failed` when it has none

### Requirement: Recorded playback as a fallback

On linkedin.com, facebook.com, fb.watch, x.com and twitter.com the extension SHALL record each video that starts playing, as WebM when the browser can, up to 80 MiB, keeping the last 3 recordings. It also copies the player's media segments, up to 80 MiB, and uses them, without audio, when there is no recording. A recording is used only when no whole file was downloaded, and the note MUST say `> 📹 Recorded the played part of the video (with audio).`, or `(video only)` when it has no audio track.

#### Scenario: No downloadable file

- **WHEN** a post's video has no whole file and part of it was played before clipping
- **THEN** the recorded part is attached and the note says it holds the played part of the video

### Requirement: YouTube transcript on request

On a YouTube video page the popup SHALL show the box `Add the video’s transcript`, stored as `addYoutubeTranscript` and off by default. When it is on as the content is sent, the extension asks `POST <app address>/clip/captions` and adds a `## Transcript` section of paragraphs of about 500 characters, each starting with its time as `[m:ss]` or `[h:mm:ss]`. Without captions the note MUST say `> 📝 No transcript: <reason>`.

#### Scenario: Time stamps

- **WHEN** captions start at 0 seconds with `Hello and welcome.` and one starts at 3723 seconds with `Goodbye.`
- **THEN** the section has a paragraph starting `[0:00] Hello and welcome.` and one that is `[1:02:03] Goodbye.`

#### Scenario: Server without a captions route

- **WHEN** the server answers 404 or 405 to `/clip/captions`
- **THEN** the note says `> 📝 No transcript: this NotesGraph server can't fetch transcripts yet`

#### Scenario: No captions

- **WHEN** the server answers with no caption segments
- **THEN** the note says `> 📝 No transcript: The video has no English captions`

#### Scenario: Box ticked after the note is made

- **WHEN** the box is ticked once the note is already filled
- **THEN** the popup says `This note is made already. The next video you clip gets its transcript.`

### Requirement: Files are uploaded before the note is filled

For an API clip the extension SHALL upload each image and video to the workspace's blobs under a key that is the SHA-256 of its bytes in URL-safe base64, skipping files already there. Images are referenced as `blob://<key>`; videos are sent as `videos: [{key, name}]`. A file the server refuses is left out, and a lost video MUST add `> 📹 The video wasn't saved: <reason>` under the `Original` link.

#### Scenario: Key of a file

- **WHEN** a file with the bytes `hello` is uploaded
- **THEN** its key is `LPJNul-wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ=`

#### Scenario: Two videos refused

- **WHEN** the server refuses the upload of both of a clip's videos
- **THEN** the note is filled without them and says `> 📹 2 videos weren't saved: <the first refusal's message>` under the `Original` link

#### Scenario: Signed out midway

- **WHEN** an upload is answered 401
- **THEN** the clip fails and the note is not filled

### Requirement: Picking a parent in the popup

The popup SHALL offer a parent picker unless `showParentPicker` is off. With nothing typed it lists `No parent (Inbox)` and the first 50 offered notes. Typed text keeps the notes whose title has every typed word, in any letter case, at most 50, and adds `Create “<name>”` when no note has that title, compared in any letter case. A pick made before the note exists MUST be kept and filed once it does.

#### Scenario: A parent that does not exist yet

- **WHEN** the user types `Travel plans`, no note has that title, and picks `Create “Travel plans”`
- **THEN** a note titled `Travel plans` is made and the clip is filed under it

#### Scenario: Picker turned off

- **WHEN** `showParentPicker` is off in the settings
- **THEN** the popup shows no parent picker

#### Scenario: Every typed word, in any case

- **WHEN** `NETWORK sec` is typed and one offered note's title holds both `network` and `sec`
- **THEN** only that note is listed

### Requirement: What the popup says about filing

Under the parent picker the popup SHALL show one line about filing: `Will be set once the note is made.` for a pick waiting for the note, `Saving…` while the request runs, then `Saved, in the <name> project.` when the answer names a project, `Saved, in the Inbox.` when it names none and the note has no parent, `Saved.` otherwise, or `Not saved: <error>`. With no answer the error MUST be `NotesGraph didn't answer.`

#### Scenario: Filed under a parent in a project

- **WHEN** a filing is answered with the project named `Alpha`
- **THEN** the line is `Saved, in the Alpha project.`

#### Scenario: Parent removed

- **WHEN** a filing that removes the parent is answered with `project: null`
- **THEN** the line is `Saved, in the Inbox.`

#### Scenario: A NotesGraph that cannot make the parent

- **WHEN** a filing with `newParentTitle` is answered as done but without a `parentId`
- **THEN** the line is `Not saved: Update NotesGraph to create a parent note from here.`

### Requirement: Parent lists are remembered for the next clip

When a clip's note is made the extension SHALL ask what it can be filed under and keep the answer in `chrome.storage.local` under `targetsCache`, as `{appBase, parents, projects}`. The next clip's popup MUST show those lists until that clip has its own, and only when the app address is the same. A parent made from the popup is put first in both the clip's list and the kept one.

#### Scenario: Picking before the note exists

- **WHEN** a clip is still in phase `starting` and the earlier clip left its lists behind
- **THEN** the picker lists those notes, and a pick is filed once the note is made

### Requirement: What the popup says about a clip

The popup SHALL show one status line for the clip: `Creating the note…` before the note exists, `Note created. Adding the page’s text and images…` in phase `reading`, `Clipped to NotesGraph.` in `done`, `You clipped this page before.` in `existing`, and `The clip didn't reach NotesGraph: <error>` in `failed`. Once the note is known it MUST show the link `Open the note`, which opens the note in a new browser tab.

#### Scenario: A failed clip

- **WHEN** the clip is in phase `failed` with the error `no tab`
- **THEN** the status line is `The clip didn't reach NotesGraph: no tab`

### Requirement: Settings page

The options page SHALL keep these in `chrome.storage.sync`: `appBaseUrl` (trailing slashes removed), `clipWorkspace` (a cloud workspace `{id, name}`, `local`, or absent for automatic), `sendYoutubeCookies` (on by default) and `showParentPicker` (on by default). The workspace list comes from the server; a saved workspace that is no longer listed MUST stay selectable. Signed out, the page says to sign in at the app address and reopen the page.

#### Scenario: Signed out

- **WHEN** the options page opens and the server answers 401 to the workspace list
- **THEN** the page shows `Sign in to NotesGraph at <app address> to list your cloud workspaces, then reopen this page.`

#### Scenario: The list cannot be read

- **WHEN** the workspace list fails for another reason
- **THEN** the page shows `Couldn't list your workspaces: <error>`

### Requirement: Listing workspaces for the clipper

`GET /api/clipper/workspaces` SHALL return `{workspaces: [{id, name}]}` for the signed-in user: the workspaces they are an active member of and may create notes in. A workspace with no name is listed as `Workspace`. Every `/api/clipper` route MUST need a signed-in session.

#### Scenario: Not signed in

- **WHEN** the route is called with no session
- **THEN** the server answers 401

### Requirement: Creating a clip note

`POST /api/clipper/workspaces/:workspaceId/clips` with `{title, markdown, sourceUrl, reuseExisting}` SHALL need the right to create notes in the workspace. It makes a note with the title trimmed and cut to 500 characters (`Clipped page` when empty), records the source address and the clip time on it, and returns `{docId, existing: false}`. With `reuseExisting` and an earlier clip of that address the user can read, it MUST make nothing and return that note with `existing: true`.

#### Scenario: Latest live clip wins

- **WHEN** three notes hold clips of one address, made on 1, 10 and 20 December, and the last one is in the trash
- **THEN** the earlier clip found is the note of 10 December

### Requirement: Matching an earlier clip by address

Two addresses SHALL count as the same page when they differ only in the part after `#`, a trailing slash or the letter case of the host. Clips in the trash MUST NOT match. Text that is not an address matches nothing.

#### Scenario: Fragment, slash and host case

- **WHEN** a note was clipped from `https://example.com/a` and `https://Example.com/a/#top` is clipped
- **THEN** the earlier note is found

### Requirement: Filling a clip note

`PUT /api/clipper/workspaces/:workspaceId/clips/:docId` with `{title, markdown, sourceUrl, videos, videoEmbeds}` SHALL need the right to edit the note. It replaces the note's body with the markdown and sets the title when given. It MUST answer 400 `markdown is required` without markdown, 400 `too many videos` for more than 8 `videos` or 100 `videoEmbeds`, and 400 `No file with key <key> in this workspace: upload it first.` for a video key that is not a finished upload in the workspace.

#### Scenario: Video not uploaded

- **WHEN** `videos` names a key that has no finished blob in the workspace
- **THEN** the answer is 400 and the note is not changed

### Requirement: Players in a clipped note

When a clip is filled the server SHALL add a player for each video file, then YouTube players: one for the clipped page itself when it is a YouTube video and no file came along, titled with the clip's title, then one for each YouTube video embedded in the page, each once, as `https://www.youtube.com/watch?v=<id>`. There MUST be at most 4 YouTube players. Players go right below the link to the source, else below the title, and one already in the note is not added twice.

#### Scenario: A YouTube page with a file

- **WHEN** a clip of a YouTube video page titled `Talk` comes with a video file
- **THEN** the note gets the file's player and no YouTube player for the page itself

#### Scenario: Five embedded videos

- **WHEN** a page embeds YouTube videos `aaaaaaaaaaa`, `bbbbbbbbbbb`, `ccccccccccc`, `ddddddddddd` and a fifth
- **THEN** players are added for the first four only, the first as `https://www.youtube.com/watch?v=aaaaaaaaaaa`

### Requirement: Listing where a clip can be filed

`GET /api/clipper/workspaces/:workspaceId/clips/:docId/targets` SHALL return `{targets: {parents: [{id, title}], projects: [{id, name}]}}` to a user who can read the workspace. Parents are notes, most recently edited first, at most 2000. They MUST leave out the clip itself, notes in the trash, untitled notes, notes titled as a date `YYYY-MM-DD`, journal pages, specially tagged notes such as AI conversations, calendar-event notes and captured ideas. `projects` lists the workspace's projects.

#### Scenario: Parents offered

- **WHEN** a workspace holds `Reading list` (edited last), `Robotics`, a note titled `2026-12-20`, an untitled note, a journal page, an AI conversation, a calendar-event note, a captured idea and a note in the trash
- **THEN** the parents are `Reading list` then `Robotics`

### Requirement: Filing a clip under a parent

`POST /api/clipper/workspaces/:workspaceId/clips/:docId/filing` with `{parentId, newParentTitle, previousParentId, projectId}` SHALL need the right to edit the clip and each note it changes: the new parent and the one in `previousParentId`. A field left out keeps what the note has; `''` removes it. The clip MUST be linked from the new parent once and unlinked from `previousParentId`, and the answer is `{ok: true}`.

#### Scenario: Changing the parent

- **WHEN** a clip filed under one note is filed under another, with the first as `previousParentId`
- **THEN** the link to the clip is removed from the first note and the second holds exactly one link to it

#### Scenario: Unlinking leaves other lines alone

- **WHEN** the old parent holds the text `Kept text.`, a line that is only a link to the clip and a line that is only a link to another note
- **THEN** only the line that links to the clip is removed

### Requirement: A parent named by its title

In a filing request `newParentTitle`, cut to 500 characters, SHALL win over `parentId`. The parent is a live note with that title, compared without letter case or surrounding spaces and never the clip itself. When there is none, a note with that title MUST be made, which needs the right to create notes in the workspace. The answer carries the parent as `parentId`.

#### Scenario: A title that a note already has

- **WHEN** `newParentTitle` is ` robotics ` and both the clip and one other live note are titled `Robotics`
- **THEN** the other note is the parent and no note is made

#### Scenario: No note with that title

- **WHEN** `newParentTitle` is `Nothing` and no live note has that title
- **THEN** a note titled `Nothing` is made and the clip is filed under it

### Requirement: A clip's project follows its parent

When a filing request has a parent and no `projectId`, the clip SHALL join the parent's project, or leave its project when the parent has none or the parent is removed, and the answer carries `project` as `{id, name}` or `null`. Moving a note between projects MUST need project admin rights or the right to manage the workspace's users. A project in another workspace is refused with 403 `That project is in another workspace.`

#### Scenario: A parent in no project

- **WHEN** a clip in a project is filed under a parent that is in no project
- **THEN** the clip is taken out of its project and the answer has `project: null`

#### Scenario: A project from an older clipper

- **WHEN** a filing request names both a parent and a `projectId`
- **THEN** the clip is put in the named project, not the parent's
