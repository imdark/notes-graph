# web-clipper: sources

## Code

- `tools/clipper-extension/manifest.json`: the extension's permissions, the `clip-page` command and its keys, the pages the recording script runs on.
- `tools/clipper-extension/background.js`: the clip itself: `clipActiveTab`, `clipDestination`, `finishClipViaApi`, `finishClipWhileAwake`, `readClip`, `downloadPageVideos`, `readVideoBody`, `fetchVideoInPage`, `buildMarkdown`, `noteCreated` (the `targetsCache`), `fileClip`, `reportClipFailure`, the time and size limits.
- `tools/clipper-extension/clip-api.js`: calls to `/api/clipper` (`apiCall`, `ClipApiError` and its three kinds), blob upload (`blobKey`, `uploadClipBlob`), `sendClipContent`, `readArticle`.
- `tools/clipper-extension/extract-clip.js`: what is read in the page: title rules, images, video links, `readXThread`, `readablePageHtml`.
- `tools/clipper-extension/video-source.js`: finding a page's whole video files on LinkedIn, Facebook, X and plain pages.
- `tools/clipper-extension/mse-hook.js`: recording of playing video and the links kept for Facebook and X.
- `tools/clipper-extension/youtube-video.js`: the server download job for a YouTube video and its failure reasons.
- `tools/clipper-extension/youtube-transcript.js`: the captions request and the `## Transcript` section.
- `tools/clipper-extension/popup.js`: the popup: starting the clip, the parent picker, the transcript box.
- `tools/clipper-extension/popup-lib.js`: the popup's status lines, filing lines and tab hint.
- `tools/clipper-extension/popup.html`: the popup's elements and fixed texts.
- `tools/clipper-extension/options.js`: the settings page and its storage keys.
- `tools/clipper-extension/options.html`: the settings page's fields.
- `packages/backend/server/src/core/clipper-api/controller.ts`: the `/api/clipper` routes, `clipYoutubePlayers`, `youtubeVideoId`, the limits `MAX_CLIP_FILES`, `MAX_YOUTUBE`, `MAX_TITLE`.
- `packages/backend/server/src/core/clipper-api/index.ts`: the module that registers the controller.
- `packages/backend/server/src/core/doc/clip-notes.ts`: `clipUrlKey`, `findClipNote`, `clipParents`, `findNoteByTitle`.
- `packages/backend/server/src/core/doc/blocksuite-headless.ts`: `insertClipPlayers`, where players go in a clipped note.
- `packages/backend/server/src/core/doc/writer.ts`: the note writer the routes call (`setClipSource`, `listClipParents`, `insertClipPlayers`, `unlinkDoc`, `linkDoc`).
- `packages/frontend/core/src/desktop/pages/import-clipper/index.tsx`: the `/clipper/import` page: the import and request messages, sign-in and workspace chooser.
- `packages/frontend/core/src/desktop/router.tsx`: the `/clipper/import` route.
- `packages/frontend/core/src/modules/import-clipper/services/import.ts`: `ImportClipperService`: finding an earlier clip, listing targets, filing, filling the note in the app.
- `packages/frontend/core/src/modules/import-clipper/utils/playable-video.ts`: `addPlayableVideos`, the app's copy of the player rules.

## Tests

- `tools/clipper-extension/smoke-test.mjs`: page reading, video sources, the YouTube job, the transcript section, titles, popup lines, the API client and uploads, X threads, article placement.
- `tools/clipper-extension/e2e-popup.mjs`: the popup in a real browser: clip on open, the link to the note, the parent picker, a new parent, a page clipped before, `Clip again`, the transcript box, a cloud clip with the reader's article.
- `tools/clipper-extension/e2e.mjs`: a whole clip through a NotesGraph tab, with a YouTube download.
- `packages/backend/server/src/core/clipper-api/__tests__/controller.spec.ts`: YouTube ids and which YouTube players a clip gets.
- `packages/backend/server/src/core/doc/__tests__/clip-notes.spec.ts`: the address key, the latest live clip, parents offered, title match, where players go, unlinking.
- `packages/frontend/core/src/modules/import-clipper/services/import.spec.ts`: the app's import service: earlier clips, targets, filing and the project that follows the parent.
- `packages/frontend/core/src/modules/import-clipper/__tests__/playable-video.spec.ts`: the app's player rules.

## Related specs

- `capture/link-cards`: serves `/clip/read`, `/clip/video/jobs` and `/clip/captions`, which the extension calls.
- `inherited/blob-storage-and-quota`: the blob upload calls (`createBlobUpload`, `completeBlobUpload`, `setBlob`) and the size and quota limits behind a refused file.
- `notes/projects-and-boards`: projects, their members and moving a note between projects.
- `inherited/accounts-workspaces-sharing`: sign-in, the session cookie and workspace roles the routes check.
- `inherited/doc-organization`: links between notes and the Inbox a clip with no parent stays in.

## Requirements with no test

- Pages that cannot be clipped
- One clip of a page at a time
- Where a clip goes (only the popup's hint line is tested, not the choice of destination)
- The note is made before the page is read: the switch to a tab when the note cannot be made
- The app's import page (the service under it is tested; the page's messages are answered by a stand-in page in `e2e-popup.mjs`)
- Failures are shown on the toolbar button (only the popup's line is tested)
- Images kept with the clip
- What counts as a video file
- A page's own video files: the 150 MiB and 120 second limits (finding the files is tested)
- Recorded playback as a fallback
- Layout of a clipped note
- Settings page
- Listing workspaces for the clipper (the route; the extension's call is tested)
- Creating a clip note (the route; finding an earlier clip is tested)
- Filling a clip note
- Filing a clip under a parent (the route and its rights; unlinking and the app's own filing are tested)
- A parent named by its title: making the note and the right it needs (the title match is tested)
- A clip's project follows its parent (tested for the app's filing only, not the route or its rights)

## Open questions

- `tools/clipper-extension/README.md` says the server refuses a file over 100 MB, while the extension downloads up to 150 MiB of video for one clip. The 100 MB figure is not in the extension or in the clipper routes; a video between the two sizes would be downloaded and then left out.
- `tools/clipper-extension/README.md` says the captions request is answered "within 25 seconds or not at all". The extension sets no time limit of its own on `/clip/captions`.
- The player rules exist twice, in the server and in the app (`addPlayableVideos`). Nothing checks that the two stay the same.
- A comment in `packages/backend/server/src/core/clipper-api/controller.ts` says the clipper downloads at most 4 videos a post, while the route accepts 8 video files. Which number is meant as the limit is not stated.
- The extension's own request refuses a video whose first box is `styp`, `moof` or `sidx`, but the second try from inside the page checks only the content type, so a stream piece served as `video/mp4` can still be attached that way. It is not clear whether that is intended.
- The failed clip's tooltip on the toolbar button is not reset by the next clip; only the `!` badge is cleared.
