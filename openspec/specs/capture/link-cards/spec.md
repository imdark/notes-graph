# link-cards Specification

## Purpose
The link-card sidecar is a small HTTP service beside the app. Its `/clip/*` routes do what a browser page cannot do across sites: read a link's title, description and icon; render a card image or a screenshot of a page; read pages as markdown; pull a news feed and a story's picture; read a YouTube video's captions and download the video; fetch text and images from other sites; and list a mailbox. It fetches from public addresses only. Who calls each route is specified with the caller.

## Requirements

### Requirement: The sidecar answers JSON with open CORS

The sidecar SHALL listen on `PORT` (default 8088). JSON answers SHALL carry `application/json;charset=UTF-8` and `Access-Control-Allow-Origin: *`. Any `OPTIONS` request SHALL be answered 204 with the methods `GET, POST, OPTIONS` and the headers `Content-Type, Authorization, x-proxy-authorization` allowed. `GET /health` SHALL answer `{ok: true}`. An unknown path SHALL answer 404 `{error: "Not found"}`, and an error nothing else caught SHALL answer 500 `{error}`.

#### Scenario: a path that is not a route

- **WHEN** `GET /clip/nothing` is asked
- **THEN** the answer is 404 with `{error: "Not found"}`

#### Scenario: a route that takes POST only

- **WHEN** `/clip/log`, `/clip/captions`, `/clip/imap` or `/clip/video/jobs` is asked with `GET`
- **THEN** the answer is 404 with `{error: "Not found"}`

### Requirement: /clip/preview describes a link

`/clip/preview`, with the link as `?url=` or as `{url}` in a `POST` body, SHALL answer `{url, title, siteName, description, images, favicons, mediaType: "text/html"}`. `images` SHALL hold the address of the link's card image on this sidecar (`/clip/image?url=…&mode=card` under `LINK_CARD_BASE_URL`) and then the page's own preview image when it has one. It SHALL start rendering the card at once. A link that is not http or https SHALL be answered 400 `Invalid or missing "url"`.

#### Scenario: no link

- **WHEN** `/clip/preview` is asked with no `url`, or with `ftp://example.com/x`
- **THEN** the answer is 400 `Invalid or missing "url"`

### Requirement: A preview's text comes from the page's meta tags and article

The title SHALL be `og:title`, else `twitter:title`, else the article's title, else the host without `www.`, cut to 95 characters. The description SHALL be the article's excerpt, else `og:description` or the meta description, else the article's text, cut to 165 characters. The site name SHALL be `og:site_name`, else the article's, else the host. The page SHALL be fetched within 20 seconds; a page that cannot be read SHALL still give the host as title.

#### Scenario: a page that cannot be fetched

- **WHEN** the link's page does not answer
- **THEN** the title and the site name are the host, and the description is empty

### Requirement: A preview's icon is sent inline

The icon SHALL be the page's `apple-touch-icon`, else its `apple-touch-icon-precomposed`, else its `icon` link, else `/favicon.ico` of the site. The sidecar SHALL fetch it within 12 seconds and send it in `favicons` as a 64 by 64 PNG data URL; an icon that cannot be resized SHALL be sent as a data URL of its own bytes, and one that cannot be fetched as its address.

#### Scenario: an icon that cannot be fetched

- **WHEN** the site's icon answers 404
- **THEN** `favicons` holds the icon's address

### Requirement: /clip/image serves a card or a screenshot as JPEG

`GET /clip/image?url=<link>&mode=card|screenshot` (default `card`) SHALL answer a JPEG with `cache-control: public, max-age=3600`. A link that is not http or https, or another `mode`, SHALL be answered 400 `Invalid "url" or "mode"`. A rendered image SHALL be kept per link and mode for `CLIP_RESULT_TTL` seconds (default 3600), and requests for an image that is being rendered SHALL share that one render.

#### Scenario: an unknown mode

- **WHEN** `/clip/image?url=https://example.com&mode=pdf` is asked
- **THEN** the answer is 400 `Invalid "url" or "mode"`

### Requirement: A card is drawn without a browser

In `card` mode the image SHALL be 1200 by 630 pixels, drawn from the link's title, description, site name, host and icon without opening the page in a browser. When the page's preview image loads, it SHALL fill a 480 by 630 panel of the card. When the icon cannot be drawn, a square with the first letter of the site name SHALL stand in its place.

#### Scenario: a page with a preview image

- **WHEN** a card is rendered for a page whose `og:image` loads
- **THEN** the card is 1200 by 630 with that image on one side

### Requirement: A screenshot is taken in a headless browser that reaches public sites only

In `screenshot` mode the sidecar SHALL load the page in a headless WebKit with a 1280 by 800 window, wait for the network to go quiet for at most 30 seconds (else for the load event), hide cookie and consent overlays, and return a JPEG at most 1280 pixels wide. The browser SHALL reach the network only through the sidecar's own loopback proxy, which answers 403 for a private address written out, and does not connect (502, or a closed tunnel) when a name resolves to one.

#### Scenario: a page that asks for a private address

- **WHEN** a request for a private address is sent through the proxy, plainly or as a tunnel
- **THEN** the plain request is answered 403 or 502, the tunnel is not opened, and the private server is never reached

### Requirement: The sidecar fetches from public addresses only

Fetches on behalf of a caller (previews, icons, cards, pages read, proxied text and images) SHALL take only http and https addresses. The host MUST NOT be `localhost` or a name under `.localhost`, and every address it resolves to MUST be public; a host that does not resolve SHALL be refused. The connection SHALL be refused too when the name resolves to a private address at the time of connecting.

#### Scenario: addresses that are refused

- **WHEN** `http://localhost:3010/api`, `http://169.254.169.254/latest`, `http://2130706433/`, `http://0x7f.1/` or `file:///etc/passwd` is to be fetched
- **THEN** each is refused, the last because only http and https addresses are fetched

#### Scenario: a host with one private address

- **WHEN** a host resolves to a public address and to `10.0.0.5`
- **THEN** the fetch is refused as a private address

#### Scenario: a host that turns private

- **WHEN** the check finds a public address for a host and the connection then finds a loopback one
- **THEN** the fetch fails with "a private address" and the loopback server is never asked

### Requirement: Reserved address ranges count as private

An address SHALL count as private when it is in `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `224.0.0.0/3`, `::/80`, `64:ff9b::/96`, `64:ff9b:1::/48`, `2001::/32`, `2002::/16`, `fc00::/7`, `fe80::/10`, `fec0::/10` or `ff00::/8`, or when it is not an IP address. Any other address SHALL count as public.

#### Scenario: private addresses

- **WHEN** `10.1.2.3`, `100.64.0.1`, `172.20.0.1`, `255.255.255.255`, `::1`, `::ffff:7f00:1`, `fe80::1%lo0` or "not an address" is judged
- **THEN** each counts as private

#### Scenario: addresses next to a private range

- **WHEN** `100.128.0.1` or `172.32.0.1` is judged
- **THEN** each counts as public

### Requirement: Each redirect is checked and at most five are followed

The sidecar SHALL follow a redirect itself, checking the new address like the first, and SHALL fail with "more than 5 redirects" when a sixth comes. `Authorization` and `Cookie` SHALL be dropped on a redirect to another origin. A `POST` redirected with a status of 303 or lower SHALL go on as a `GET` without its body and `Content-Type`; with 307 or 308 it SHALL be repeated.

#### Scenario: a redirect to a private address

- **WHEN** a public page redirects to a loopback address
- **THEN** the fetch is refused and the loopback address is never asked

#### Scenario: a redirect loop

- **WHEN** a page redirects to itself without end
- **THEN** the fetch fails with "more than 5 redirects"

#### Scenario: credentials and another site

- **WHEN** a request with `Authorization: Bearer t` is redirected on its own origin and then to another origin
- **THEN** the first two requests carry the header and the third does not

### Requirement: A fetch is limited in time and size

A fetch SHALL take at most 20 seconds for the whole exchange, redirects and body included, and SHALL read at most 10 MiB of the reply, unless a route sets its own limits. A reply over the size limit SHALL fail the fetch, except for previews, icons and cards, where the reply SHALL be cut at the limit.

#### Scenario: a reply over the limit

- **WHEN** a reply of 100 bytes is fetched with a limit of 10 bytes
- **THEN** the fetch fails; where cutting is allowed, the first 10 bytes are returned

#### Scenario: a body that never ends

- **WHEN** a reply's body is still coming when the time limit passes
- **THEN** the fetch fails with a timeout

### Requirement: /clip/embeddable says whether a page may be framed

`GET /clip/embeddable?url=<link>` SHALL answer `{embeddable}`: false when the page's `X-Frame-Options` holds `deny` or `sameorigin`, or its `Content-Security-Policy` has a `frame-ancestors` without `*`; true otherwise, and true when the page cannot be fetched. A link that is not http or https SHALL be answered 400 `Invalid "url"`.

#### Scenario: a page that forbids framing

- **WHEN** the page answers with `X-Frame-Options: SAMEORIGIN`
- **THEN** the answer is `{embeddable: false}`

### Requirement: /clip/image-proxy passes on images only

`GET /clip/image-proxy?url=<address>` SHALL return the image at a public address, with no session, with its content type, `cache-control: public, max-age=3600`, `content-security-policy: sandbox; default-src 'none'` and `x-content-type-options: nosniff`. A reply that is not `image/*` or an octet stream SHALL be answered 415 `Not an image`; one over 25 MiB 413; a refused address 403; a failure status as it is, with no body; an address that is not http(s) 400 `Invalid "url"`; another failure 502.

#### Scenario: an image

- **WHEN** `https://example.org/a.png` answers `image/png` and the caller has no session
- **THEN** the answer is 200 `image/png` with a `sandbox` content security policy

#### Scenario: a page

- **WHEN** `https://example.org/` answers `text/html`
- **THEN** the answer is 415 and holds none of the page

#### Scenario: an address inside the network

- **WHEN** the address is `http://169.254.169.254/`, or `https://example.org/a` that redirects to `http://127.0.0.1/admin`
- **THEN** the answer is 403 and the inside address is never asked

### Requirement: The image proxy renders the sidecar's own image address itself

When the address given to `/clip/image-proxy` starts with the sidecar's own `/clip/image?` address under `LINK_CARD_BASE_URL`, the sidecar SHALL answer with that card or screenshot as `/clip/image` does, and SHALL NOT fetch the address.

#### Scenario: a card address on a local sidecar

- **WHEN** `LINK_CARD_BASE_URL` is `http://localhost:8088` and the proxy is asked for `http://localhost:8088/clip/image?url=https%3A%2F%2Fexample.com&mode=card`
- **THEN** the answer is the JPEG card of `https://example.com`, not a 403

### Requirement: /clip/fetch passes on text from another site

`/clip/fetch?url=<address>` SHALL fetch the address with `GET`, or with `POST` passing on the caller's body and `Content-Type`, and send the caller's `x-proxy-authorization` header on as `Authorization`. It SHALL return the reply's body and content type (`text/plain;charset=UTF-8` when none) with `cache-control: no-store` and the image proxy's two inert headers, as 200 for a 2xx reply and else with the reply's status.

#### Scenario: a POST to a token exchange

- **WHEN** `grant_type=refresh_token` is posted through `/clip/fetch` to `https://oauth2.googleapis.com/token`
- **THEN** the upstream request is a `POST` with that body and the answer is 200

#### Scenario: a fetched page cannot run as the app

- **WHEN** a signed-in caller fetches a feed that answers `text/html` with a script
- **THEN** the answer carries a `sandbox` content security policy and `x-content-type-options: nosniff`

### Requirement: A /clip/fetch that fails answers with a status for the reason

`/clip/fetch` SHALL answer 400 `Invalid "url"` for an address that is not http or https, 403 for an address refused as not public, 413 for a reply over 10 MiB and 502 for any other failure to fetch, each with `{error}`.

#### Scenario: an address inside the network

- **WHEN** a signed-in caller fetches `http://169.254.169.254/`, or `https://example.org/a` that redirects to `http://127.0.0.1/admin`
- **THEN** the answer is 403, it holds nothing of the inside page, and the inside address is never asked

#### Scenario: a reply over the limit

- **WHEN** a signed-in caller fetches an address that answers 26 MiB
- **THEN** the answer is 413

### Requirement: /clip/fetch needs a signed-in caller except for six hosts

`/clip/fetch` SHALL work without a session only for https addresses on `news.google.com`, `www.youtube.com`, `slack.com`, `oauth2.googleapis.com`, `gmail.googleapis.com` and `www.googleapis.com`. For any other address, at the first request or after a redirect, the caller MUST be signed in; otherwise the answer SHALL be 401 `Sign in to fetch from this site` and that address SHALL NOT be asked.

#### Scenario: another site

- **WHEN** `https://blog.example.org/feed.xml` is fetched without a session, and then with one
- **THEN** the first answer is 401 with nothing fetched, and the second is 200 with the feed and its content type

#### Scenario: an open host with the caller's token

- **WHEN** `https://slack.com/api/auth.test` is fetched signed out with `x-proxy-authorization: Bearer <token>`
- **THEN** the upstream request carries `Authorization: Bearer <token>` and its JSON is returned

#### Scenario: an open host that redirects elsewhere

- **WHEN** a signed-out caller fetches a `www.youtube.com` address that redirects to another site
- **THEN** the answer is 401 and only the first address was asked

### Requirement: A session is checked with the app

With `NOTESGRAPH_URL` set, a caller SHALL count as signed in only when it sent a `Cookie` or `Authorization` header and the app's `/api/auth/check`, asked with those headers within 5 seconds, answers 204. Without `NOTESGRAPH_URL`, only a caller from the loopback address with no `x-forwarded-for` header SHALL count.

#### Scenario: only 204 is a yes

- **WHEN** the app answers the check with 200, 302, 401 or 500, or does not answer
- **THEN** the caller is not signed in

#### Scenario: no credentials

- **WHEN** the caller sent neither `Cookie` nor `Authorization`
- **THEN** the caller is not signed in and the app is not asked

#### Scenario: no app address

- **WHEN** `NOTESGRAPH_URL` is not set
- **THEN** a caller on the same computer is signed in, and one that came through a proxy, or from another computer with a cookie, is not

### Requirement: /clip/read takes up to ten addresses or one page's HTML

`/clip/read` SHALL take `?url=` (repeatable), `maxCharacters` and `images=1` on a `GET`, or a `POST` body `{urls, maxCharacters, images}` or `{url, html, maxCharacters, images}`, and answer `{results}` in the order asked. It SHALL answer 400 `"urls" must be 1 to 10 addresses` unless `urls` is 1 to 10 strings, 400 `Invalid or missing "url"` for `html` without an http or https `url`, 400 `Invalid JSON body`, and 413 `The page is too large` for a body over 8,000,000 bytes.

#### Scenario: eleven addresses

- **WHEN** `urls` holds 11 addresses, or is empty
- **THEN** the answer is 400 `"urls" must be 1 to 10 addresses`

### Requirement: Each page read is a result or a line that says why not

A page SHALL come back as `{url, finalUrl, title, markdown, characters, truncated, isArticle}`, with `url` as it was asked and `finalUrl` the address it was read from after redirects. A page that fails SHALL come back as `{url, error: "Error fetching <url>: <reason>"}` and SHALL NOT fail the others.

#### Scenario: one good page and five that fail

- **WHEN** six addresses are read: an article, a 404, a PDF, an empty page, one whose reading breaks, and a private address
- **THEN** the first is a result with `isArticle: true`, and the others say "HTTP 404", "it is not a web page (application/pdf)", "it has no readable text", "the page could not be read" and "it is a private address"

### Requirement: A page that fails says why in fixed words

The reason of a failed page SHALL be one of "HTTP <status>" (a status outside 200 to 299), "it is not a web page (<type>)", "it has no readable text", "it is a private address", "it is not a URL", "only http and https addresses are fetched", "the host does not resolve", "it is larger than 5 MB" (5,000,000 bytes), "it took longer than 20 seconds", "it has more than 5 redirects", "the connection failed (<code>)", "Google News didn't give the article's address" or "the page could not be read".

#### Scenario: a private address

- **WHEN** `http://169.254.169.254/latest/` is read
- **THEN** the result is `{url, error}` with "Error fetching http://169.254.169.254/latest/: it is a private address"

### Requirement: Text, JSON, XML and YAML are returned as they are

A page whose content type is `text/*` other than HTML, or ends in `json`, `xml` or `yaml`, SHALL come back with its text, trimmed and cut like any page, as `markdown`, an empty `title` and `isArticle: false`. A page with no content type SHALL be read as HTML. A page's bytes SHALL be decoded with the charset of the `Content-Type` header, else of the page's `meta` tag, else as UTF-8.

#### Scenario: JSON

- **WHEN** a page answers `application/json` with `{"a": 1}`
- **THEN** its markdown is `{"a": 1}` and `isArticle` is false

#### Scenario: a page in another charset

- **WHEN** a page is sent as `text/html; charset=ISO-8859-1`, or names `windows-1252` in a `meta` tag, and holds "café" in that encoding
- **THEN** the text reads "café"

### Requirement: A page's text is cut at maxCharacters

Each page's markdown SHALL be cut to `maxCharacters`: 3000 by default, 100,000 at most. The cut SHALL fall at the last line break or space when that is within the last fifth of the limit. `characters` SHALL be the length before the cut and `truncated` whether text was cut.

#### Scenario: a long article

- **WHEN** an article of over 5,000 characters is read with no limit given, and again with `maxCharacters: 50000`
- **THEN** the first markdown has at most 3,000 characters and `truncated: true`; the second is whole, with `truncated: false`

### Requirement: An article is returned as markdown without the page around it

For an HTML page the markdown SHALL be the page's main text, without the page around it; when that text is under 200 characters and the body holds more, it SHALL be the whole body. `isArticle` SHALL be true only when the page reads as an article and its main text has at least 200 characters. The markdown SHALL keep headings, paragraphs, bold, italic and struck text, lists, quotes and code blocks with their language. Images SHALL appear, each on its own line, only when `images` was asked.

#### Scenario: an article with a menu

- **WHEN** a page holds a navigation link "Home" and an article with a heading "Part one", a link to `/src` and a picture, read with images
- **THEN** the markdown has "## Part one", the link and the picture as absolute addresses, and no "Home"; read without images it has no picture

#### Scenario: a page with no article

- **WHEN** the page is a heading "Login" and the line "Please sign in"
- **THEN** `isArticle` is false and the markdown contains "Please sign in"

#### Scenario: text that looks like markup

- **WHEN** a paragraph reads "# not a heading"
- **THEN** the markdown is `\# not a heading`

#### Scenario: a numbered list with a list inside

- **WHEN** a numbered list starts at 3 with the items "a" and "b", and "b" holds the bullets "c" and "d"
- **THEN** the markdown is "3. a", "4. b" and, indented under it, "- c" and "- d"

### Requirement: A read page's title comes from its meta tags

The `title` of an HTML page read SHALL be its `og:title`, else its `twitter:title`, else its `<title>`, with runs of white space made one space. When the page has none of them, it SHALL be the article's own title.

#### Scenario: a page with a title element

- **WHEN** a page whose head holds `<title>News</title>` is read
- **THEN** the result's `title` is "News"

#### Scenario: a page with og:title

- **WHEN** the page holds `og:title` "A great post"
- **THEN** the title is "A great post"

### Requirement: Links in the markdown are absolute

A link SHALL be written with its absolute http, https or mailto address, with round brackets in it as `%28` and `%29`. A link to a place inside the page (`#…`) or with another scheme SHALL be left as its text.

#### Scenario: three links

- **WHEN** a page at `https://example.com/a/` links "one" to `../b_(c)`, "two" to `#x` and "three" to `javascript:x()`
- **THEN** the markdown is `[one](https://example.com/b_%28c%29) two three`

### Requirement: A table becomes a markdown table

A table of two or more columns SHALL become a markdown table with its first row as the header row, each cell on one line, and a `|` in a cell escaped. A table of one column SHALL be read as plain text.

#### Scenario: two columns

- **WHEN** a table has the header cells "A" and "B" and a row with "1|2" and the two paragraphs "x" and "y"
- **THEN** the markdown is `| A | B |`, `| --- | --- |` and `| 1\|2 | x y |`

#### Scenario: one column

- **WHEN** a table holds one cell with the paragraph "just text"
- **THEN** the markdown is "just text"

### Requirement: Headings and framed code blocks stay in the markdown

A heading SHALL NOT be left out of the markdown because of its `class` or `id`. A code block in a frame (`div`, `figure` or `span`) that holds, besides the code, at most 80 characters of text and no paragraph, heading, list, table or image SHALL stay in the markdown, without the frame's own text.

#### Scenario: a documentation page

- **WHEN** an article holds a heading "Run it" with the classes `flex scroll-m-28`, and the code `pnpm dev` (class `language-sh`) in a frame with a "Terminal" label and a "Copy" button, after the line "To start, run:"
- **THEN** the markdown has "## Run it", and "To start, run:" followed by a `sh` code block that holds `pnpm dev`

### Requirement: A Google News link is read as the article it points to

When an address to read is on `news.google.com`, the sidecar SHALL first find the publisher's address and read that, giving it as `finalUrl`. When Google News does not give the address, the page SHALL fail with "Google News didn't give the article's address". At most 2 such look-ups SHALL run at once, and after a 429 from Google News none SHALL be tried for 10 minutes.

#### Scenario: one link resolves and one does not

- **WHEN** two Google News links are read and only the first resolves, to `https://paper.test/story`
- **THEN** only `https://paper.test/story` is fetched, the first result has it as `finalUrl`, and the second error names Google News

### Requirement: /clip/news-feed serves the news on a topic for three hours

`GET /clip/news-feed?topic=<topic>` SHALL answer `{topic, fetchedAt, items}` from the Google News RSS search for the topic (US English), each item with `title` (without a trailing " - <source>"), `link`, `source` (the link's host when none) and `publishedAt` when dated. A feed SHALL be reused for 3 hours per topic, whatever its case; `refresh=1` SHALL pull it anew, and requests during a pull SHALL share it. A missing topic SHALL be answered 400 `missing "topic"`, a failed pull 502.

#### Scenario: a fresh feed

- **WHEN** "Science" is asked, and " science " is asked one millisecond short of 3 hours later
- **THEN** Google News is asked once; asked again two milliseconds later, it is asked a second time

#### Scenario: a refresh and two readers

- **WHEN** a cached topic is asked with `refresh=1` twice at the same time
- **THEN** Google News is asked once more, and both get the new feed

#### Scenario: an item of the feed

- **WHEN** the feed holds an item titled "Chips &amp; dips - Example News" from the source "Example News", dated Tue, 24 Nov 2026 00:00:00 GMT
- **THEN** the item's `title` is "Chips & dips", its `source` is "Example News" and its `publishedAt` is that time in milliseconds

### Requirement: /clip/news-image finds a story's picture

`GET /clip/news-image?title=&source=&url=` SHALL answer `{image}`: the preview image of the story's page, or null. The page SHALL be the `url` itself when it is an http(s) address off `news.google.com`; else the address Google News gives for it; else, when `PERPLEXITY_API_KEY` or `COPILOT_PERPLEXITY_API_KEY` is set, the first result of a search for the title and source. A found picture SHALL be kept for 24 hours and a miss for 10 minutes. A missing title SHALL be answered 400 `missing "title"`.

#### Scenario: a publisher's link

- **WHEN** the `url` is a publisher's own address
- **THEN** it is used as it is; a Google News link, another scheme or no link is not

### Requirement: A feed carries the pictures already found

Each answer of `/clip/news-feed`, from the cache or not, SHALL add `image` to every item whose picture `/clip/news-image` found in the last 24 hours for the same title and source, when it was asked with a Google News link or with no link. A picture found for a publisher's own address SHALL NOT be added.

#### Scenario: a picture found after the feed was pulled

- **WHEN** a feed's two stories have no picture, the picture of the second is then found, and the feed is read again from the cache
- **THEN** the second story carries that picture as `image` and the first has none

### Requirement: /clip/transcript reads a YouTube video's captions from the server

`GET /clip/transcript?url=<link>` SHALL answer `{videoId, url, title, channel, durationSeconds, language, autoGenerated, segments: [{start, dur, text}], text}`, where `text` is the segments joined by spaces. It SHALL take written captions over automatic ones and, within each kind, English over other languages. The answer SHALL be kept per link for `CLIP_RESULT_TTL` seconds, and requests for a transcript that is being read SHALL share that one read.

#### Scenario: a video with written Spanish and automatic English captions

- **WHEN** the video has a written Spanish track and an automatic English track
- **THEN** the written Spanish track is read, with `autoGenerated: false`

### Requirement: A transcript that cannot be read says why

`/clip/transcript` SHALL answer 400 `Invalid or missing "url"` for a link that is not http or https. Any other failure SHALL be answered 422 with its reason, among them "Not a YouTube video URL", "Could not read the video page", "Video has no captions (<reason>)", "Video has no captions/transcript", "Transcript track was empty" and "Transcript track fetch failed (<status>)". A failure SHALL NOT be kept: the next request reads again.

#### Scenario: a link that is not a video

- **WHEN** `/clip/transcript?url=https://example.com/page` is asked
- **THEN** the answer is 422 "Not a YouTube video URL"

### Requirement: /clip/captions reads English captions with the caller's YouTube session

`POST /clip/captions` with `{url, cookies}` SHALL run yt-dlp for captions, never the video, for the English tracks `en`, `en-orig`, `en-US` and `en-GB`, written or automatic, and answer `{videoId, url, title, channel, durationSeconds, language, segments: [{start, text}]}` with each caption line once. Plain `en` SHALL be picked over a variant. yt-dlp SHALL be stopped after `CLIP_CAPTIONS_TIMEOUT` seconds (default 25). Captions that were written SHALL be used even when yt-dlp ended in error.

#### Scenario: captions with the session

- **WHEN** captions are asked for `https://youtu.be/<id>?t=4` with a YouTube cookie, and yt-dlp writes plain English captions and prints "A Talk", "Some Channel" and 125
- **THEN** the answer has `url` `https://www.youtube.com/watch?v=<id>`, `title` "A Talk", `channel` "Some Channel", `durationSeconds` 125 and `language` "en", and the cookie file is gone

#### Scenario: no captions

- **WHEN** yt-dlp ends well and writes no captions file
- **THEN** the answer is 422 "The video has no English captions"

#### Scenario: YouTube asks for a sign-in

- **WHEN** yt-dlp fails with "Sign in to confirm you’re not a bot"
- **THEN** the answer is 422 and starts "YouTube asked for a sign-in"

#### Scenario: yt-dlp had to be stopped

- **WHEN** yt-dlp is stopped at the time limit with nothing written
- **THEN** the error is "YouTube took too long to answer"

#### Scenario: one track is rate-limited

- **WHEN** yt-dlp ends with an error for one track after writing another
- **THEN** the captions that came are returned

### Requirement: Caption lines are cleaned and given once

Each segment of `/clip/captions` SHALL hold a cue's start in whole seconds and one line of its text, without timing tags, with `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;` and `&nbsp;` decoded and runs of white space made one space. A line equal to the line kept before it SHALL be dropped, and text before the first cue time SHALL be ignored.

#### Scenario: automatic captions that scroll

- **WHEN** the cue at 0 s holds "Most people don&#39;t" with timing tags, the cues at 1.11 s and 1.12 s show it again and add "realize Q&amp;A", and the cue at 1:00:02.59 shows that again and adds "the end"
- **THEN** the segments are "Most people don't" at 0, "realize Q&A" at 1 and "the end" at 3602

#### Scenario: a cue with minutes only

- **WHEN** a cue reads `01:05.000 --> 01:07.000` with the line "Hello."
- **THEN** the segment is "Hello." at 65

### Requirement: Only YouTube video links and YouTube cookies reach yt-dlp

The captions and video routes SHALL take only a YouTube video link (`watch?v=`, `shorts/`, `embed/`, `live/`, `v/` on `youtube.com` or `youtube-nocookie.com`, or `youtu.be/`) with an 11-character id, else answer 400 "Not a YouTube video link", and SHALL give yt-dlp only an address built from that id. Of the caller's `cookies`, only those of `youtube.com` and its subdomains SHALL be used, 300 at most; one with a tab or a line break in a field is dropped. The cookie file is deleted after the run.

#### Scenario: a link on another site

- **WHEN** captions are asked for `https://example.com/watch?v=<id>`
- **THEN** the answer is 400

#### Scenario: cookies of other sites

- **WHEN** the cookies are for `.google.com`, `notyoutube.com` and `youtube.com.evil.test`
- **THEN** no cookie file is made

#### Scenario: a cookie that would add a line

- **WHEN** one cookie's value holds a line break, one's name holds a tab, and a third is `ok=fine`
- **THEN** the file holds the third cookie only

### Requirement: yt-dlp is the program named by YT_DLP_BIN

The captions and video routes SHALL run the program named by `YT_DLP_BIN` (default `yt-dlp`). When the program cannot be started, `/clip/captions` and `/clip/video` SHALL answer 500 `Could not run yt-dlp: <reason>`, and a video job SHALL be `failed` with that error.

#### Scenario: no yt-dlp on the machine

- **WHEN** `POST /clip/captions` is asked for a YouTube video and the program is not installed
- **THEN** the answer is 500 and its error starts "Could not run yt-dlp:"

### Requirement: /clip/video downloads a YouTube video as mp4

`/clip/video?url=<link>&maxBytes=<n>` SHALL download the video with yt-dlp, at 720p or less as mp4 when offered, and send it as `video/mp4` with `cache-control: no-store` and the URL-encoded title in `x-video-title`, then delete it. `maxBytes` SHALL be at most, and by default, 500 MiB. Downloads SHALL run one at a time, each for at most `CLIP_VIDEO_TIMEOUT` seconds (default 900). A video over the limit SHALL be answered 413 "Video is larger than the workspace file limit"; a yt-dlp error 422.

#### Scenario: a video over the limit

- **WHEN** yt-dlp ends well without a file because the video is larger than `maxBytes`
- **THEN** the answer is 413 "Video is larger than the workspace file limit"

#### Scenario: a video that is not there

- **WHEN** yt-dlp fails with "ERROR: [youtube] <id>: Video unavailable"
- **THEN** the answer is 422 "Video unavailable"

### Requirement: A video can be downloaded as a job and collected once

`POST /clip/video/jobs` with `{url, maxBytes, cookies}` SHALL answer 202 `{id}` and then download; with 20 jobs held it SHALL answer 429 "Too many video downloads in progress". `GET …/jobs/<id>` SHALL answer `{state: "running"}`, `{state: "done", size, title}` or `{state: "failed", error}`, or 404 "No such video download". `GET …/jobs/<id>/file` SHALL send the video and forget the job, or answer 409 "The video is not ready". An ended job nobody collects SHALL be removed after 10 minutes.

#### Scenario: a job that finishes

- **WHEN** a job is started, asked for its file while running, and asked again when done
- **THEN** the first ask leaves it running, the second hands the file over, and the job is then unknown

#### Scenario: a download that fails

- **WHEN** a job's download fails with "Video unavailable"
- **THEN** its state is `failed` with that error

#### Scenario: nobody collects

- **WHEN** a job has been done for 10 minutes
- **THEN** the job is gone and its file is deleted

### Requirement: /clip/imap lists the newest messages of a mailbox

`POST /clip/imap` with `{host, port, secure, user, pass, mailbox, limit}` (defaults: port 993, secure, `INBOX`, 30) SHALL sign in to that IMAP server and answer `{messages}`, newest first, each with `uid`, `from`, `fromName`, `subject` ("(no subject)" when none) and `date`. A missing `host`, `user` or `pass` SHALL be answered 400 `Missing host / user / pass`. A host that does not resolve to a public address, and any failure of the mailbox, SHALL be answered 502 with the reason.

#### Scenario: no password

- **WHEN** the body has a host and a user and no `pass`
- **THEN** the answer is 400 `Missing host / user / pass`

### Requirement: /clip/log records an error report

`POST /clip/log` SHALL append the body, with the time, as one JSON line to the file named by `LINK_CARD_LOG` (default `/tmp/ng-errors.jsonl`), print the first 1,000 characters of that line to its output after `[NG-ERROR-REPORT]`, and answer `{ok: true}`. It SHALL take a report from a caller who is not signed in. A body that is not JSON SHALL be kept as `{raw}`. A failure to write the file SHALL NOT fail the request.

#### Scenario: a body that is not JSON

- **WHEN** the text "oops" is posted to `/clip/log`
- **THEN** the line holds `{"raw": "oops"}` as its payload and the answer is `{ok: true}`

#### Scenario: a long report

- **WHEN** a report of 100 errors with 4,000 character messages and 8,000 character stacks is posted
- **THEN** the file holds all of it, and the output its start, its length and the file's name

### Requirement: Error reports are bounded in size, number and disk

`/clip/log` SHALL refuse a body over 2 MB with 413 `Report too large`, and the 21st report within 60 seconds with 429 `Too many reports; try again in a minute`; a refused body SHALL be neither kept nor printed. When a line would take the file past 10 MB, the file SHALL first be renamed to `<file>.1`, replacing the one before it, so the two hold at most 20 MB.

#### Scenario: a body over the limit

- **WHEN** a body of 2 MB and one byte is posted
- **THEN** the answer is 413 and nothing is written or printed

#### Scenario: many reports

- **WHEN** 21 reports are posted within a minute, and another after it
- **THEN** the 21st is answered 429 and the later one is kept

#### Scenario: the file is full

- **WHEN** reports keep coming after the file reached its limit
- **THEN** there are two files, neither over the limit, and they hold the newest reports

### Requirement: The app finds the sidecar in a fixed order

The web app SHALL call the sidecar at the address in the local storage key `notesgraph:linkCardBaseUrl` when one is set; else, in the web build on a page whose host is not `localhost`, `127.0.0.1` or `0.0.0.0`, at the page's own origin; else, in the Android and iOS apps, at the deployed app's address; else at `http://localhost:8088`.

#### Scenario: an override

- **WHEN** `notesgraph:linkCardBaseUrl` holds `http://localhost:9000/`
- **THEN** a preview is asked at `http://localhost:9000/clip/preview`
