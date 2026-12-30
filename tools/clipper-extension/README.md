# NotesGraph Web Clipper (in-repo)

A Manifest V3 Chrome/Edge extension that clips the current page — its title,
readable text and images — into NotesGraph. It runs in **your own logged-in
browser session**, so it captures content on sites a server crawler can't reach
(LinkedIn, Facebook, paywalled pages).

## Where a clip goes: the server, or a NotesGraph tab

**Settings → Clip into** picks the workspace.

- **A cloud workspace:** the clip goes straight to the server's clipper API
  (`clip-api.js` → `/api/clipper/…`, in
  `packages/backend/server/src/core/clipper-api`), sent with this browser's
  NotesGraph cookies, and no tab opens. The note is made from the tab's
  title and link at once; the page is read meanwhile; its images and videos
  are uploaded as workspace blobs (keyed by SHA-256, as the app keys them, so
  a file already there isn't sent again) and the note is filled: images as
  `blob://` references, each video as a player below the Original link,
  YouTube players, and the `clipSource` property. Filing under a parent
  note and its project goes through the same API.
- **A local workspace:** it lives only in the app's own storage in this
  browser, which an extension can't open (Chrome keeps each site's storage to
  that site). Each clip opens a NotesGraph tab as below, which saves it to
  the workspace last open there. Settings says so when it's picked.
- **Automatic** (the default): your only cloud workspace; with several, the
  tab, and the popup asks you to pick one in Settings.

A cloud clip of an article keeps its headings, links, lists, code and images
in place. For that the extension sends the page's HTML to the server's
`/clip/read`, without scripts, form fields, hidden parts or CSRF tokens. When
the page isn't an article or the server can't say, the note gets the page's
plain text, as do X, LinkedIn, Facebook and YouTube pages. A local-workspace
clip never sends the page.

A cloud clip still uses the tab when the server can't take it at the start:
not signed in (the tab lets you sign in) or the server unreachable (the app
writes the note offline and syncs it later). The popup says why. A file the
server refuses (over 100 MB, or over the storage quota) is left out, and the
note says so.

## How it works (the tab)

1. `background.js` opens the app's **`/clipper/import`** page in a background
   tab and posts it a pending `ClipperInput` (`pending: true`, the tab's title
   and link) via `window.postMessage`. The app creates the note from that
   straight away and answers with the note's workspace and id. The popup shows
   the clip's progress from then on; it doesn't hold the clip up, and can be
   closed.
2. Meanwhile `extract-clip.js` reads the live DOM (title, `<article>/<main>`
   text, og + in-page images, direct `<video>` sources). Injected as a plain
   content script — no page-CSP exceptions needed. The note's title is the
   page's `og:title`, else the tab's title without its unread count; on
   YouTube it is the video's title and on a LinkedIn post the post's first
   line, since those sites' own titles say "YouTube" and "Post | LinkedIn".
3. `background.js` fetches each image **in the page** (so your cookies/referer
   apply), turns them into data URLs, builds a markdown body that references
   them, and posts the full
   `ClipperInput { title, contentMarkdown, contentHtml, attachments }`.
4. The app (`ImportClipperService.fillClippedDoc`) replaces the note's body with
   it and stores the attachments as **workspace blobs**, so the clipped images
   are archived and survive the original being deleted. If reading the page
   fails, the note keeps its title and link plus the reason.

If the app can't create the note by itself (you're signed out, or there's no
last-used workspace), the tab is brought to the front so you can finish there.
The app must be deployed with `pending` support before this extension is used:
an older app would save the title-and-link note as the whole clip.

## Parent note, and its project

Clicking the toolbar button clips the page at once: the popup has no button to
press. While the page is clipped, and after, the popup has one dropdown:

- **Parent note** searches the workspace's notes by title (most recently
  edited first; journal pages and agent conversations are left out). Picking
  one links the clip under it; picking another moves it; "No parent (Inbox)"
  takes it out. A name no note has adds "Create “name”" under the matches, as
  the app's quick search does: picking it makes that note and files the clip
  under it (the app needs to be from after this was added).

The clip joins its parent's project, the project that note is one of, and
leaves any other; a parent in no project, or no parent, leaves the clip in
no project, so with no parent it is in the Inbox. The line under the
dropdown names the project. An app from before this sends no project back,
and files only the parent.

The dropdown can be hidden in the extension's **Settings** ("Show the parent
note dropdown").

How it works: once the note exists, `background.js` asks the app tab for the
lists (`notesgraph-clipper:request`, action `targets`) and sends each pick as
a request too (action `file`); the app does the work in
`ImportClipperService.listClipTargets` / `fileClippedDoc`. The app tab closes
when the clip is in, so a pick made after that goes through a background tab
opened for it and closed again. The lists of the last clip are kept, so the
next popup can show them before its own note exists; a pick made that early
is filed once the note is made. The clip's state lives in
`chrome.storage.session` (`clip`), which is what the popup renders.

Opening the popup again while its page is still being clipped shows that clip
instead of starting a second one. An app from before this feature answers
without the note's id: the clip works and the dropdowns stay hidden.

## The note's link, and pages clipped before

Once the app has made the note, the popup links to it ("Open the note").

A page clipped before isn't clipped again. The pending clip asks the app to
reuse an earlier note (`reuseExisting`); the app looks for a note whose
`clipSource.url` is the same address, ignoring the `#` part, a trailing slash
and the host's case (`ImportClipperService.findClippedDoc`), and answers with
that note and `existing: true` instead of making one. The clipper then closes
the app tab, sends no content (and downloads no video), and the popup says
"You clipped this page before." with the link and a **Clip again** button,
which clips the page into a new note. An app from before this makes a new
note as it always did.

## Load it (unpacked)

1. `chrome://extensions` → enable **Developer mode**.
2. **Load unpacked** → select this `tools/clipper-extension` folder.
3. (Optional) Extension **Settings** → set the app URL (default
   `https://app.notesgraph.com`; use `http://localhost:8080` for local dev).
4. Open any page → click the toolbar icon (or `Ctrl/⌘+Shift+Y`). The clip
   starts at once: a NotesGraph tab opens behind the current one and imports
   the page into your last workspace.

You must be **signed in** to NotesGraph in that browser.

## Verify the extractor

`extract-clip.js` mirrors the unit-tested server extractor in
`packages/common/link-card/src/archive.ts`. A DOM smoke test:

```bash
node tools/clipper-extension/smoke-test.mjs
```

End to end, with the real extension in a throwaway Chromium (signed in to
nothing): `e2e.mjs` clips a page and prints what reached the app tab. See its
header for the arguments.

```bash
node tools/clipper-extension/e2e.mjs tools/clipper-extension <url-to-clip>
```

The popup, its dropdowns and the settings that hide them, against a stand-in
for the app (`CLIP_E2E_SHOTS=<dir>` saves pictures of the popup):

```bash
node tools/clipper-extension/e2e-popup.mjs
```

## Video download (LinkedIn / Facebook / X / any plain `<video>` file)

Clipping a video page first looks for the **page's own video file**
(`video-source.js`) and downloads the whole thing, with audio, whether or not
you played it:

- **LinkedIn:** the player's `data-sources` and the
  `dms.licdn.com/playlist/vid/…` progressive links in the page's data
  (highest resolution up to 1080p first).
- **Facebook:** the `playable_url_quality_hd` / `playable_url` /
  `browser_native_*_url` fields, taking the ones next to the video id in the
  address bar (`/videos/<id>`, `/reel/<id>`, `?v=<id>`) over suggested videos.
- **X:** the player streams (`blob:`), but the post data X's API answers
  with lists each video as whole MP4 files on `video.twimg.com`.
  `mse-hook.js` keeps those links as the page loads; each player's poster
  names its media id. Every video in the post's own article is downloaded
  (not the replies' further down the thread), largest file up to 1080p
  first. A tab opened before the extension was loaded or updated has no
  links kept: reload it before clipping.
- **Any site:** a `<video src>` / `<source>` that is a plain file (not
  `blob:`, `.m3u8` or `.mpd`).

The background worker fetches the file (falling back to a fetch inside the
page, with its cookies), capped at 150 MB for all of a clip's videos
together, and sends it to the app tab in 16 MB pieces. Each video becomes a
player in the note, in the post's order. The note says "Video downloaded"
(or "2 videos downloaded"). When no file comes through, the clip falls back
to the playback capture below.

## YouTube video (downloaded by the server, signed in as you)

A YouTube page hands the browser streams, not a file, so the NotesGraph
server downloads the video (`/clip/video/jobs` on the link-card sidecar:
yt-dlp, up to 720p mp4 with audio) and the clip attaches it.

YouTube answers a server's address with "Sign in to confirm you're not a bot"
unless the request is signed in. Measured 2026-11-28 from one Mac with one
yt-dlp: direct from a home connection it works, through the prod server's
address it gets the bot check, and through that address with the browser's
YouTube cookies it works. So `youtube-video.js` sends **this browser's
youtube.com cookies** with the request (the `cookies` permission). The server
writes them to a file only it can read, uses them for that one download and
deletes them; they are never logged.

- Be signed in to YouTube in the browser you clip from. Signed out, the note
  says "The video wasn't downloaded" and why.
- The setting "Download YouTube videos as me" (extension options) turns the
  cookies off, for a server that isn't yours to trust.
- The download runs as a job the extension asks about every few seconds: the
  browser stops a background worker whose request waits 30 seconds for an
  answer. The toolbar button shows "…" meanwhile.
- Same 150 MB cap as other videos.
- When the download doesn't come, the note keeps YouTube's own player instead
  (below).

## YouTube transcript (the video's captions, in the note)

On a YouTube video page the popup has a checkbox, **Add the video's
transcript**, off until you tick it and remembered after that
(`addYoutubeTranscript` in the extension's synced storage). With it on, the
clip adds a **Transcript** section at the end of the note: the video's
English captions, a person's when there are any and YouTube's automatic ones
otherwise, in paragraphs that start with the time they are said at.

The server fetches them (`POST /clip/captions` on the link-card sidecar:
`yt-dlp --skip-download --write-subs --write-auto-subs`), signed in as you
with the same cookies as the video download above and under the same
setting, because YouTube gives a server's address the same bot check for
captions. The worker asks once the video has come, when it sends the page's
content: a box ticked while the video downloads still counts for that clip,
one ticked after the note is done is for the next clip (the popup says
which). The server answers within 25 seconds or not at all. With no
transcript the note says why ("No transcript: The video has no English
captions").

## The video plays in the note

The app (`addPlayableVideos` in
`packages/frontend/core/src/modules/import-clipper/utils/playable-video.ts`)
puts the video right below the note's **Original** link:

- A downloaded or recorded video file becomes an **inline player** (an
  embedded attachment; the file is kept as a workspace blob).
- Clipping a **YouTube video page** (`watch`, `shorts`, `live`, `youtu.be`)
  whose video wasn't downloaded adds YouTube's player for that video, titled
  with the page title. When the file came, it is that video, so the note gets
  only the file's player.
- Any page with **YouTube players embedded** (`<iframe src=".../embed/<id>">`)
  keeps up to four of them, each once. The extractor sends them as
  `videoEmbeds`.

A YouTube player streams from YouTube, so it stops working if the video is
taken down; a downloaded file doesn't.

## Video capture fallback (LinkedIn / Facebook / X)

LinkedIn/Facebook stream video via **MSE** (a `<video>` playing a `blob:` URL fed
JS-fetched HLS/DASH segments) — there's no file URL to download, and DASH streams
audio in a _separate_ buffer from video. `mse-hook.js` (MAIN world,
`document_start`, scoped to linkedin.com / facebook.com / fb.watch / x.com /
twitter.com) captures it
two ways:

1. **Preferred — with audio.** When a `<video>` starts playing, it records that
   element's `captureStream()` with a `MediaRecorder`. That stream carries
   **both audio and video** tracks and the recorder muxes them into a single
   **WebM** — no ffmpeg needed. Realtime, so it captures what you've played.
2. **Fallback — video only.** If `captureStream`/`MediaRecorder` is blocked or
   the media is tainted, it keeps a copy of the appended MSE segments and
   concatenates the video buffer into an MP4 (no audio).

**To capture a video:** open the post and **let the video play through** before
clicking Clip. The result shows "+ video"; the note says "(with audio)" or
"(video only)".

**Honest limits:**

- The audio path is **realtime** — only the portion you actually played is
  recorded.
- Output is **WebM** (audio path) or MP4 (fallback); capped at ~80 MB.
