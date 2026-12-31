# link-cards: sources

## Code

- `tools/link-card-server/src/server.ts`: the HTTP server and every route: `handle`, `preview`, `sendImage`, `getImage`, `newsImage`, `decodeGoogleNewsUrl`, `withGnewsSlot`, the caches and `/clip/imap`.
- `tools/link-card-server/src/error-log.ts`: `createErrorLog`, the `/clip/log` route and its limits.
- `tools/link-card-server/src/respond.ts`: `CORS`, `sendJson`, `readBody`, `isHttpUrl`.
- `tools/link-card-server/src/clip-proxy.ts`: `proxyFetch` and `proxyImage`, `OPEN_HOSTS`, the inert headers, the size limits and the status of each failure.
- `tools/link-card-server/src/session.ts`: `hasSession`, the check of a caller's session with the app.
- `tools/link-card-server/src/public-proxy.ts`: `createPublicProxy`, the loopback proxy the screenshot browser goes through.
- `tools/link-card-server/src/read-pages.ts`: `readPages`, `readHtml`, `decodeBody`, `fetchReason`, the limits and the failure reasons of `/clip/read`.
- `tools/link-card-server/src/news-feed.ts`: `NewsFeedCache`, `parseGoogleNewsRss`, `directArticleUrl`, `NEWS_FEED_TTL_MS`.
- `tools/link-card-server/src/youtube-captions.ts`: `fetchYoutubeCaptions`, `captionsArgs`, `parseVtt`, `pickCaptionsFile`.
- `tools/link-card-server/src/youtube-video.ts`: `downloadYoutubeVideo`, `ytDlpArgs`, `youtubeVideoId`, `netscapeCookieFile`, `downloadFailure`, `startVideoJob`, `videoJob`, `takeVideoJob`, `VideoDownloadError`.
- `tools/link-card-server/Dockerfile`: the image the sidecar runs in, with the browser, yt-dlp and ffmpeg, and its environment.
- `tools/link-card-server/package.json`: the package and its scripts.
- `packages/common/link-card/src/public-fetch.ts`: `publicFetch`, `asFetch`, `refusal`, `publicAddress`, `publicLookup`, `isPrivateAddress`, the private ranges, the redirect, time and size limits.
- `packages/common/link-card/src/extract.ts`: `extract`, a link's title, description, site name, image and icon.
- `packages/common/link-card/src/favicon.ts`: `fetchFaviconDataUrl`, the inline 64 by 64 icon.
- `packages/common/link-card/src/card.ts`: `renderCard` and `renderCardFromPreview`, the 1200 by 630 card.
- `packages/common/link-card/src/template.ts`: `cardMarkup`, the layout of the card.
- `packages/common/link-card/src/fonts.ts`: the fonts the card is drawn with.
- `packages/common/link-card/src/screenshot.ts`: `renderScreenshot`, the headless browser screenshot.
- `packages/common/link-card/src/constants.ts`: the browser user agent and the styles that hide consent overlays.
- `packages/common/link-card/src/embeddable.ts`: `isEmbeddable`.
- `packages/common/link-card/src/archive.ts`: `extractArchive`, the title, article, images and videos of a page; `keepHeadingsAndCode`; `isArchivableSocialUrl`.
- `packages/common/link-card/src/markdown.ts`: `nodeToMarkdown`, HTML to markdown.
- `packages/common/link-card/src/youtube-transcript.ts`: `fetchYoutubeTranscript`, the captions read from the server.
- `packages/common/link-card/src/types.ts`: `LinkPreview`, `ClipMode`.
- `packages/common/link-card/src/index.ts`: what the package exports.
- `packages/common/link-card/package.json`: the package and its entry points (`.`, `./public-fetch`, `./screenshot`).
- `packages/frontend/core/src/modules/link-card/utils.ts`: `getLinkCardBaseUrl` and the addresses of the routes the app calls.
- `packages/frontend/core/src/modules/link-card/services/link-card.ts`: `LinkCardService`, the same addresses for the editor.
- `tools/cli/src/dev.ts`: starts the sidecar on port 8088 beside the dev server.

## Tests

- `tools/link-card-server/src/clip-proxy.spec.ts`: `/clip/fetch` and `/clip/image-proxy`: refused addresses, the size cap, who needs a session, the inert headers.
- `tools/link-card-server/src/error-log.spec.ts`: what a report leaves, the size, rate and disk limits, over a real port.
- `tools/link-card-server/src/session.spec.ts`: the session check.
- `tools/link-card-server/src/public-proxy.spec.ts`: the screenshot browser's proxy refuses a private address.
- `tools/link-card-server/src/read-pages.spec.ts`: results and failure lines, the cut, Google News links, plain text, charsets.
- `tools/link-card-server/src/news-feed.spec.ts`: the RSS items, a publisher's link, the 3 hour cache and refresh, pictures added to a cached feed.
- `tools/link-card-server/src/youtube-captions.spec.ts`: the captions file and its lines, what yt-dlp is asked, the failures.
- `tools/link-card-server/src/youtube-video.spec.ts`: the cookie file, the sign-in message, download jobs.
- `packages/common/link-card/src/public-fetch.spec.ts`: private addresses, redirects, credentials, the size and time limits.
- `packages/common/link-card/src/archive.spec.ts`: the title, the article as markdown, headings and framed code, images and videos of a page.
- `packages/common/link-card/src/markdown.spec.ts`: HTML to markdown: marks, links, lists, quotes, code, tables, images.

## Related specs

- `capture/discover-feed`: calls `/clip/news-feed`, `/clip/news-image`, `/clip/read` and `/clip/fetch`.
- `capture/web-clipper`: the browser extension that calls `/clip/captions`, `/clip/video/jobs` and `/clip/read` with the page's HTML and cookies.
- `capture/virtual-views`: the crawlers that call `/clip/fetch` and `/clip/imap`.
- `inherited/block-editor`: the bookmark and embed blocks that show a preview, a card image or a framed page.
- `apps/desktop-app`: makes previews and card images inside the desktop app, with the same package and no sidecar.
- `mcp/mcp-read-and-search`: the `read_url` tool, which calls `/clip/read`.
- `automations/automations`: templates that call `/clip/transcript` and the news routes.
- `automations/block-monitors`: the page monitor, which calls `/clip/read`.
- `runners/cloud-agent-runner`: `verify_sources`, which uses the same public-address fetch.
- `platform/production-operations`: how the sidecar is deployed and reached under `/clip/` on the app's address.
- `inherited/accounts-workspaces-sharing`: `/api/auth/check`, the session the sidecar asks about.

## Requirements with no test

- The sidecar answers JSON with open CORS.
- /clip/preview describes a link.
- A preview's text comes from the page's meta tags and article.
- A preview's icon is sent inline.
- /clip/image serves a card or a screenshot as JPEG.
- A card is drawn without a browser.
- A screenshot is taken in a headless browser that reaches public sites only: the browser itself; the proxy is tested.
- Each redirect is checked and at most five are followed: a `POST` that goes on as a `GET`.
- A fetch is limited in time and size: the 20 second and 10 MiB defaults; the limits are tested with other values.
- /clip/embeddable says whether a page may be framed.
- /clip/image-proxy passes on images only: the 400 and 502 answers and the upstream failure status.
- The image proxy renders the sidecar's own image address itself.
- /clip/fetch passes on text from another site: the content type when there is none, and a status that is not 2xx.
- A /clip/fetch that fails answers with a status for the reason: the 400 and 502 answers.
- A session is checked with the app: the 5 second limit.
- /clip/read takes up to ten addresses or one page's HTML: the route's checks of the request; the reading is tested.
- A page that fails says why in fixed words: "it is not a URL", "only http and https addresses are fetched", "the host does not resolve", "it is larger than 5 MB", "it took longer than 20 seconds", "it has more than 5 redirects" and "the connection failed (<code>)".
- Text, JSON, XML and YAML are returned as they are: XML, YAML, other `text/*` types and a page with no content type; JSON and the charsets are tested.
- A page's text is cut at maxCharacters: the 100,000 limit and where the cut falls.
- A Google News link is read as the article it points to: the look-up at Google News, its limit of 2 at once and the 10 minute pause.
- /clip/news-feed serves the news on a topic for three hours: the 400 and 502 answers.
- /clip/news-image finds a story's picture: the route, the search and the 24 hour and 10 minute caches.
- A feed carries the pictures already found: a picture found for a publisher's own address.
- /clip/transcript reads a YouTube video's captions from the server.
- A transcript that cannot be read says why.
- /clip/captions reads English captions with the caller's YouTube session: the route and the time limit itself.
- Only YouTube video links and YouTube cookies reach yt-dlp: the 300 cookie limit and the link forms other than `watch?v=` and `youtu.be/`.
- yt-dlp is the program named by YT_DLP_BIN.
- /clip/video downloads a YouTube video as mp4: the download itself, the limits and the 413 and 422 answers.
- A video can be downloaded as a job and collected once: the 202, 404, 409 and 429 answers of the routes; the jobs are tested.
- /clip/imap lists the newest messages of a mailbox.
- The app finds the sidecar in a fixed order.

## Open questions

- Asking `/clip/video/jobs/<id>/file` for a failed job forgets the job and answers 409 "The video is not ready", so the error can only be read through the state route, and only before the file is asked for.
- The 20 job limit counts running, done and failed jobs alike.
- A video that comes in no mp4 form is downloaded in another format; the sidecar then finds no mp4 file and answers 413 "Video is larger than the workspace file limit". Whether that case should have its own answer is not decided.
- A `/clip/video` download stopped at its time limit is answered 422 "yt-dlp exited with null"; `/clip/captions` says "YouTube took too long to answer" for the same case.
- `/clip/preview` and `/clip/imap` answer 500 with the parser's message for a body that is not JSON; `/clip/read`, `/clip/captions` and `/clip/video/jobs` answer 400 `Invalid JSON body`.
- `/clip/read` has the reason "it took longer than 20 seconds" for an error named `TimeoutError`. The test for the time limit uses a stand-in for the network; whether the real connection reports a timeout under that name, or as "the connection failed (<code>)", was not checked.
- The reader also collects up to 24 images and 8 videos of a page and its plain text; no route returns them.
- The Android and iOS apps call a fixed deployed address written in `packages/frontend/core/src/modules/link-card/utils.ts`, whatever server the app is signed in to.
- `tools/link-card-server/Dockerfile` sets the sidecar's base address and the app's address to fixed values; another deployment has to override both.
- The news feed is asked from Google News in US English only.
- `/clip/embeddable` answers true when the page cannot be fetched, which includes an address the public-address check refused.
- The session check sends a fixed `x-notesgraph-version` header (from `NOTESGRAPH_VERSION`, with a default written in the code); what the app does with an old value was not checked.
- `isArchivableSocialUrl` in `packages/common/link-card/src/archive.ts` is used only by its own test.
- `scripts/prod/market-sidecar.md` checks the sidecar at `/clip/health`. The sidecar's health route is `/health`; whether the web server in front rewrites the path was not checked here.
