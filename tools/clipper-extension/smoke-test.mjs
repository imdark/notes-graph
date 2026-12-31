/**
 * DOM smoke test for extract-clip.js (run: `node tools/clipper-extension/smoke-test.mjs`).
 * Confirms the extractor pulls the title + absolute, deduped images and skips
 * data:/tracking-pixel images, against a happy-dom document.
 */
import assert from 'node:assert';
import { createRequire } from 'node:module';

import { Window } from 'happy-dom';

const require = createRequire(import.meta.url);
const { extractClip } = require('./extract-clip.js');

const window = new Window({ url: 'https://www.linkedin.com/posts/example' });
const { document } = window;
document.documentElement.innerHTML = `<head>
    <title>fallback title</title>
    <meta property="og:title" content="A great LinkedIn post" />
    <meta property="og:image" content="/media/hero.jpg" />
  </head>
  <body><article>
    <img src="https://cdn.example.com/pic1.jpg" />
    <img src="/media/hero.jpg" />
    <img src="data:image/gif;base64,AAAA" />
    <img src="/px" width="1" height="1" />
    <p>${'word '.repeat(60)}</p>
    <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0"></iframe>
    <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0"></iframe>
    <iframe src="https://player.vimeo.com/video/1"></iframe>
  </article></body>`;

globalThis.document = document;
globalThis.location = window.location;

const clip = extractClip();

assert.strictEqual(clip.title, 'A great LinkedIn post', 'title from og:title');
assert.deepStrictEqual(
  clip.images,
  [
    'https://www.linkedin.com/media/hero.jpg', // og:image, absolutized
    'https://cdn.example.com/pic1.jpg',
  ],
  'images: og first, absolute, deduped, no data:/tracking-pixel'
);
assert.ok(clip.text.includes('word'), 'text extracted');
assert.strictEqual(clip.siteName, 'linkedin.com');
assert.deepStrictEqual(
  clip.videoEmbeds,
  ['https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0'],
  'YouTube players kept once, other iframes skipped'
);

console.log('extract-clip smoke test: PASS', {
  title: clip.title,
  images: clip.images.length,
  textLen: clip.text.length,
});

// ---- video-source.js: the page's own video files ----
const { findVideoSources } = require('./video-source.js');

function withPage(url, html, fn) {
  const w = new Window({ url });
  w.document.documentElement.innerHTML = html;
  globalThis.document = w.document;
  globalThis.location = w.location;
  globalThis.window = w;
  return fn();
}

// LinkedIn: data-sources on the player, highest resolution first.
const li = withPage(
  'https://www.linkedin.com/posts/someone_activity-1',
  `<body><div data-sources='[{"src":"https://dms.licdn.com/playlist/vid/v2/A/mp4-360p-30fp-crf28/B/0?e=1&t=x","type":"video/mp4"},{"src":"https://dms.licdn.com/playlist/vid/v2/A/mp4-720p-30fp-crf28/B/0?e=1&t=y","type":"video/mp4"}]'><video src="blob:https://www.linkedin.com/abc"></video></div></body>`,
  findVideoSources
);
assert.strictEqual(li.length, 2, 'linkedin: both data-sources, no blob:');
assert.strictEqual(li[0].height, 720, 'linkedin: 720p first');
assert.ok(li[0].url.includes('t=y'));

// LinkedIn: JSON-escaped progressive link in a <code> data block.
const liCode = withPage(
  'https://www.linkedin.com/feed/update/urn:li:activity:1/',
  `<body><code>{"progressiveStreams":[{"streamingLocations":[{"url":"https:\\/\\/dms.licdn.com\\/playlist\\/vid\\/v2\\/C\\/mp4-640p-30fp-crf28\\/D\\/0?e=2\\u0026v=beta\\u0026t=z"}]}],"thumbnail":"https:\\/\\/dms.licdn.com\\/playlist\\/vid\\/v2\\/C\\/thumbnail-with-play-button-overlay-high\\/0?e=2"}</code></body>`,
  findVideoSources
);
assert.deepStrictEqual(
  liCode.map(s => s.url),
  [
    'https://dms.licdn.com/playlist/vid/v2/C/mp4-640p-30fp-crf28/D/0?e=2&v=beta&t=z',
  ],
  'linkedin: unescaped progressive link, thumbnail skipped'
);

// LinkedIn: a stream's pieces (hls-…/<n>/) are not files; the mp4-… ones are.
const liStream = withPage(
  'https://www.linkedin.com/posts/someone_activity-1',
  `<body><code>{"a":["https:\\/\\/dms.licdn.com\\/playlist\\/vid\\/v2\\/C\\/hls-av1-720p-quality-analysis\\/D\\/2\\/17?e=1","https:\\/\\/dms.licdn.com\\/playlist\\/vid\\/v2\\/C\\/hls-720p-quality-analysis\\/D\\/1\\/17?e=1","https:\\/\\/dms.licdn.com\\/playlist\\/vid\\/v2\\/C\\/mp4-640p-30fp-crf28\\/E\\/0\\/17?e=2","https:\\/\\/dms.licdn.com\\/playlist\\/vid\\/v2\\/C\\/mp4-720p-30fp-crf28\\/F\\/0\\/17?e=3"]}</code></body>`,
  findVideoSources
);
assert.deepStrictEqual(
  liStream.map(s => s.url),
  [
    'https://dms.licdn.com/playlist/vid/v2/C/mp4-720p-30fp-crf28/F/0/17?e=3',
    'https://dms.licdn.com/playlist/vid/v2/C/mp4-640p-30fp-crf28/E/0/17?e=2',
  ],
  'linkedin: whole files only, 720p first'
);

// Facebook: the video in the address bar, not the suggestion; HD first.
const fb = withPage(
  'https://www.facebook.com/someone/videos/1234567890/',
  `<body><script type="application/json">{"suggested":{"id":"999999999","playable_url":"https:\\/\\/video.xx.fbcdn.net\\/other.mp4?x=1"}${' '.repeat(30000)}{"id":"1234567890","playable_url":"https:\\/\\/video.xx.fbcdn.net\\/sd.mp4?a=1\\u00262","playable_url_quality_hd":"https:\\/\\/video.xx.fbcdn.net\\/hd.mp4?a=1"}}</script></body>`,
  findVideoSources
);
assert.deepStrictEqual(
  fb.map(s => s.url),
  [
    'https://video.xx.fbcdn.net/hd.mp4?a=1',
    'https://video.xx.fbcdn.net/sd.mp4?a=1&2',
  ],
  'facebook: this video only, hd then sd'
);

// Facebook's newer data: progressive_urls with a quality, SD listed first.
const fbReel = withPage(
  'https://www.facebook.com/reel/1028853919472975',
  `<body><script type="application/json">{"other":{"id":"555555555","progressive_urls":[{"progressive_url":"https:\\/\\/video.xx.fbcdn.net\\/other-sd.mp4?x=1","failure_reason":null,"metadata":{"quality":"SD"}}]}${' '.repeat(30000)}{"id":"1028853919472975","progressive_urls":[{"progressive_url":"https:\\/\\/video.xx.fbcdn.net\\/reel-sd.mp4?a=1","failure_reason":null,"metadata":{"quality":"SD"}},{"progressive_url":"https:\\/\\/video.xx.fbcdn.net\\/reel-hd.mp4?a=1\\u00262","failure_reason":null,"metadata":{"quality":"HD"}}],"hls_playlist_urls":[{"hls_playlist_url":null}]}}</script></body>`,
  findVideoSources
);
assert.deepStrictEqual(
  fbReel.map(s => s.url),
  [
    'https://video.xx.fbcdn.net/reel-hd.mp4?a=1&2',
    'https://video.xx.fbcdn.net/reel-sd.mp4?a=1',
  ],
  'facebook reel: this reel only, hd then sd'
);

// A stream-only page has nothing to download.
const none = withPage(
  'https://www.linkedin.com/posts/x',
  '<body><video src="blob:https://www.linkedin.com/1"></video><video src="https://x.test/a.m3u8"></video></body>',
  findVideoSources
);
assert.deepStrictEqual(none, [], 'no files: blob: and manifests skipped');

// X: each video of the post (not a reply's), by media id, from the files the
// page's API named; the largest up to 1080p first. Portrait sizes count
// their shorter side.
const xLinks = [
  'https://video.twimg.com/amplify_video/111/vid/avc1/480x270/a.mp4?tag=14',
  'https://video.twimg.com/amplify_video/111/vid/avc1/1920x1080/b.mp4?tag=14',
  'https://video.twimg.com/amplify_video/111/vid/avc1/1280x720/c.mp4?tag=14',
  'https://video.twimg.com/amplify_video/111/vid/avc1/640x360/d.mp4?tag=14',
  'https://video.twimg.com/amplify_video/222/vid/avc1/1080x1920/e.mp4?tag=14',
  'https://video.twimg.com/amplify_video/222/vid/avc1/1440x2560/f.mp4?tag=14',
  'https://video.twimg.com/amplify_video/333/vid/avc1/1280x720/reply.mp4',
].join('\n');
const xPost = withPage(
  'https://x.com/someone/status/900',
  `<body><code hidden data-ng-clip-x-videos="1">${xLinks}</code>
    <article><a href="/someone/status/900"><time>1h</time></a>
      <video poster="https://pbs.twimg.com/amplify_video_thumb/111/img/p.jpg" src="blob:https://x.com/1"></video>
      <video poster="https://pbs.twimg.com/amplify_video_thumb/222/img/q.jpg" src="blob:https://x.com/2"></video>
    </article>
    <article><a href="/other/status/901"><time>1h</time></a>
      <video poster="https://pbs.twimg.com/amplify_video_thumb/333/img/r.jpg" src="blob:https://x.com/3"></video>
    </article></body>`,
  findVideoSources
);
assert.deepStrictEqual(
  xPost.map(s => [s.group, s.height, s.url.split('/').pop()]),
  [
    [0, 1080, 'b.mp4?tag=14'],
    [0, 720, 'c.mp4?tag=14'],
    [0, 360, 'd.mp4?tag=14'],
    [1, 1080, 'e.mp4?tag=14'],
    [1, 1440, 'f.mp4?tag=14'],
  ],
  "x: the post's two videos in order, best file first, not the reply's"
);
assert.ok(
  xPost.every(s => s.site === 'x'),
  'x: sources are marked as from X'
);

// X with no links kept (the page opened before the clipper was loaded):
// nothing to download, so the clip falls back to the playback recording.
const xBare = withPage(
  'https://x.com/someone/status/900',
  `<body><article><a href="/someone/status/900"><time>1h</time></a>
      <video poster="https://pbs.twimg.com/amplify_video_thumb/111/img/p.jpg" src="blob:https://x.com/1"></video>
    </article></body>`,
  findVideoSources
);
assert.deepStrictEqual(xBare, [], 'x: no kept links, no sources');

console.log('video-source smoke test: PASS', {
  linkedin: li.length,
  facebook: fb.length,
});

// ---- youtube-video.js: the server downloads a YouTube page's video ----
const { youtubeVideoId, requestYoutubeVideo } = require('./youtube-video.js');

assert.strictEqual(
  youtubeVideoId('https://www.youtube.com/watch?v=Q0jqfKUnQQk&t=10s'),
  'Q0jqfKUnQQk'
);
assert.strictEqual(
  youtubeVideoId('https://youtu.be/Q0jqfKUnQQk'),
  'Q0jqfKUnQQk'
);
assert.strictEqual(
  youtubeVideoId('https://www.youtube.com/shorts/Q0jqfKUnQQk'),
  'Q0jqfKUnQQk'
);
assert.strictEqual(
  youtubeVideoId('https://www.youtube.com/feed/history'),
  null
);
assert.strictEqual(youtubeVideoId('https://www.linkedin.com/feed/'), null);

/** A server that answers each request from a script, and records them. */
function fakeServer(answers) {
  const calls = [];
  let clock = 0;
  return {
    calls,
    io: {
      fetch: async (url, init = {}) => {
        calls.push({ url, method: init.method || 'GET', body: init.body });
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        return {
          ok: answer.status < 400,
          status: answer.status,
          json: async () => answer.json,
          file: answer.file,
        };
      },
      wait: async ms => {
        clock += ms;
      },
      now: () => clock,
    },
  };
}
const ask = {
  appBase: 'https://app.test',
  videoId: 'Q0jqfKUnQQk',
  cookies: [{ domain: '.youtube.com', name: 'SID', value: 'abc' }],
  maxBytes: 1000,
  timeoutMs: 60_000,
  pollMs: 3000,
};

// Started with the cookies, asked about until done, then the file is fetched.
let server = fakeServer([
  { status: 202, json: { id: 'job1' } },
  { status: 200, json: { state: 'running' } },
  { status: 200, json: { state: 'done', size: 900 } },
  { status: 200, file: 'the mp4' },
]);
let got = await requestYoutubeVideo(ask, server.io);
assert.strictEqual(got.response.file, 'the mp4');
assert.deepStrictEqual(
  server.calls.map(c => `${c.method} ${c.url}`),
  [
    'POST https://app.test/clip/video/jobs',
    'GET https://app.test/clip/video/jobs/job1',
    'GET https://app.test/clip/video/jobs/job1',
    'GET https://app.test/clip/video/jobs/job1/file',
  ]
);
assert.deepStrictEqual(JSON.parse(server.calls[0].body), {
  url: 'https://www.youtube.com/watch?v=Q0jqfKUnQQk',
  maxBytes: 1000,
  cookies: ask.cookies,
});

// The server's reason reaches the note.
server = fakeServer([
  { status: 202, json: { id: 'job2' } },
  {
    status: 200,
    json: { state: 'failed', error: 'YouTube asked for a sign-in.' },
  },
]);
got = await requestYoutubeVideo(ask, server.io);
assert.deepStrictEqual(got, { reason: 'YouTube asked for a sign-in.' });

// Too large to attach: the file is not fetched.
server = fakeServer([
  { status: 202, json: { id: 'job3' } },
  { status: 200, json: { state: 'done', size: 5000 } },
]);
got = await requestYoutubeVideo(ask, server.io);
assert.deepStrictEqual(got, { reason: 'the video is too large to attach' });
assert.strictEqual(server.calls.length, 2);

// A download that never finishes ends at the deadline.
server = fakeServer(
  [{ status: 202, json: { id: 'job4' } }].concat(
    Array.from({ length: 40 }, () => ({
      status: 200,
      json: { state: 'running' },
    }))
  )
);
got = await requestYoutubeVideo(ask, server.io);
assert.deepStrictEqual(got, { reason: 'the download took too long' });

// A server from before this, and one that can't be reached.
server = fakeServer([{ status: 404, json: { error: 'Not found' } }]);
got = await requestYoutubeVideo(ask, server.io);
assert.deepStrictEqual(got, {
  reason: "this NotesGraph server can't download YouTube videos",
});
server = fakeServer([new TypeError('Failed to fetch')]);
got = await requestYoutubeVideo(ask, server.io);
assert.deepStrictEqual(got, { reason: 'Failed to fetch' });

console.log('youtube-video smoke test: PASS');

// ---- youtube-transcript.js: the server fetches a YouTube page's captions ----
const {
  requestYoutubeTranscript,
  transcriptMarkdown,
} = require('./youtube-transcript.js');
const captions = {
  videoId: 'Q0jqfKUnQQk',
  title: 'A Talk',
  segments: [
    { start: 0, text: 'Hello and welcome.' },
    { start: 4, text: 'x'.repeat(500) },
    { start: 3723, text: 'Goodbye.' },
  ],
};

// Asked once, with the cookies; the captions come back.
server = fakeServer([{ status: 200, json: captions }]);
got = await requestYoutubeTranscript(ask, server.io);
assert.deepStrictEqual(got, { transcript: captions });
assert.deepStrictEqual(
  server.calls.map(c => `${c.method} ${c.url}`),
  ['POST https://app.test/clip/captions']
);
assert.deepStrictEqual(JSON.parse(server.calls[0].body), {
  url: 'https://www.youtube.com/watch?v=Q0jqfKUnQQk',
  cookies: ask.cookies,
});

// The server's reason reaches the note.
server = fakeServer([
  { status: 422, json: { error: 'The video has no English captions' } },
]);
got = await requestYoutubeTranscript(ask, server.io);
assert.deepStrictEqual(got, { reason: 'The video has no English captions' });

// An answer with nothing said, a server from before this, and none at all.
server = fakeServer([{ status: 200, json: { segments: [] } }]);
got = await requestYoutubeTranscript(ask, server.io);
assert.deepStrictEqual(got, { reason: 'The video has no English captions' });
server = fakeServer([{ status: 404, json: { error: 'Not found' } }]);
got = await requestYoutubeTranscript(ask, server.io);
assert.deepStrictEqual(got, {
  reason: "this NotesGraph server can't fetch transcripts yet",
});
server = fakeServer([new TypeError('Failed to fetch')]);
got = await requestYoutubeTranscript(ask, server.io);
assert.deepStrictEqual(got, { reason: 'Failed to fetch' });

// The note's section: paragraphs of about 500 characters, each with its time.
assert.strictEqual(
  transcriptMarkdown(captions),
  [
    '## Transcript',
    '',
    '[0:00] Hello and welcome. ' + 'x'.repeat(500),
    '',
    '[1:02:03] Goodbye.',
  ].join('\n')
);
assert.strictEqual(transcriptMarkdown({ segments: [] }), '');

console.log('youtube-transcript smoke test: PASS');

// ---- extract-clip.js: the note's title on YouTube and LinkedIn ----
const titleOf = (url, html) => withPage(url, html, () => extractClip().title);

// YouTube: the video's title, not the stale og:title or the unread count.
assert.strictEqual(
  titleOf(
    'https://www.youtube.com/watch?v=Y0lC16cDOek',
    `<head><title>(661) A video about things - YouTube</title>
      <meta property="og:title" content="YouTube" /></head>
     <body><ytd-watch-metadata><h1>A video about things</h1></ytd-watch-metadata></body>`
  ),
  'A video about things'
);
// Before the title has rendered: the tab's title, cleaned up.
assert.strictEqual(
  titleOf(
    'https://www.youtube.com/watch?v=Y0lC16cDOek',
    `<head><title>(661) A video about things - YouTube</title>
      <meta property="og:title" content="YouTube" /></head><body></body>`
  ),
  'A video about things'
);

// LinkedIn: the post's first line, cut at a word when it runs long.
assert.strictEqual(
  titleOf(
    'https://www.linkedin.com/posts/someone_activity-1',
    `<head><title>(3) Post | LinkedIn</title></head>
     <body><main><div data-testid="expandable-text-box">Headsets need apps that solve real problems.

My bet: glasses win.</div></main></body>`
  ),
  'Headsets need apps that solve real problems.'
);
const longLine = 'word '.repeat(40).trim();
const longTitle = titleOf(
  'https://www.linkedin.com/posts/someone_activity-1',
  `<head><title>Post | LinkedIn</title></head>
   <body><div data-testid="expandable-text-box">${longLine}</div></body>`
);
assert.ok(longTitle.length <= 121 && longTitle.endsWith('word…'), longTitle);
// A LinkedIn page that isn't a post keeps its tab title, without the count.
assert.strictEqual(
  titleOf(
    'https://www.linkedin.com/in/someone/',
    `<head><title>(3) Someone | LinkedIn</title></head><body></body>`
  ),
  'Someone | LinkedIn'
);
// Other sites are unchanged: og:title first.
assert.strictEqual(
  titleOf(
    'https://example.com/a',
    `<head><title>tab</title><meta property="og:title" content="An article" /></head><body></body>`
  ),
  'An article'
);

console.log('clip title smoke test: PASS');

// Facebook video or reel: the caption beside the player, not "Facebook" and
// not the author's name (a heading) or a button's label.
assert.strictEqual(
  titleOf(
    'https://www.facebook.com/reel/1028853919472975',
    `<head><title>(4) Facebook</title></head>
     <body><div><span dir="auto">Someone else's post</span></div>
     <div><div><div><video></video></div>
       <h2><span dir="auto">Fake Pranks TV</span></h2>
       <div role="button"><span dir="auto">Follow</span></div>
       <div><span dir="auto"><div>He Catfished A Gold Digger</div></span></div>
     </div></div></body>`
  ),
  'He Catfished A Gold Digger'
);
// Signed out there is an og:title, led by the counts.
assert.strictEqual(
  titleOf(
    'https://www.facebook.com/reel/1028853919472975',
    `<head><title>Facebook</title>
      <meta property="og:title" content="982K views · 3.7K reactions | He Catfished A Gold Digger | Fake Pranks TV" /></head>
     <body><video></video></body>`
  ),
  'He Catfished A Gold Digger | Fake Pranks TV'
);
// A Facebook page that isn't a video keeps its own title.
assert.strictEqual(
  titleOf(
    'https://www.facebook.com/groups/1/permalink/2/',
    `<head><title>(4) A group post | Facebook</title></head>
     <body><div><video></video><span dir="auto">A caption</span></div></body>`
  ),
  'A group post | Facebook'
);

console.log('facebook title smoke test: PASS');

// ---- mse-hook.js on Facebook: links of reels scrolled to are kept ----
{
  const w = new Window({ url: 'https://www.facebook.com/reel/111111111111' });
  w.document.documentElement.innerHTML = '<head></head><body></body>';
  const sent = [];
  class FakeXhr {
    constructor() {
      this.responseType = '';
      this.listeners = {};
    }
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
    send() {
      sent.push(this);
    }
  }
  globalThis.window = w;
  globalThis.document = w.document;
  globalThis.location = w.location;
  globalThis.XMLHttpRequest = FakeXhr;
  globalThis.MediaSource = undefined;
  require('./mse-hook.js');

  // A response naming two reels' files, as the feed sends them ahead.
  const reel = (id, name) =>
    `{"progressive_urls":[{"progressive_url":"https:\\/\\/video.xx.fbcdn.net\\/${name}-sd.mp4?a=1","failure_reason":null,"metadata":{"quality":"SD"}},{"progressive_url":"https:\\/\\/video.xx.fbcdn.net\\/${name}-hd.mp4?a=1","failure_reason":null,"metadata":{"quality":"HD"}}],"x":"${'y'.repeat(1500)}","id":"${id}"}${' '.repeat(40000)}`;
  const xhr = new FakeXhr();
  xhr.send();
  xhr.responseText =
    reel('222222222222', 'second') + reel('333333333333', 'third');
  xhr.listeners.load.call(xhr);
  // One with nothing about video leaves the page alone.
  const other = new FakeXhr();
  other.send();
  other.responseText = '{"data":{"viewer":{}}}';
  other.listeners.load.call(other);

  const holder = w.document.querySelector('code[data-ng-clip-video-data]');
  assert.ok(holder && holder.hidden, 'kept in a hidden element');
  assert.ok(
    holder.textContent.replace(/ {100,}/g, '').length < 20000,
    'only the parts around links (spaced apart)'
  );

  // Scrolled to the third reel: its files, HD first, and not the second's.
  w.happyDOM.setURL('https://www.facebook.com/reel/333333333333');
  globalThis.location = w.location;
  assert.deepStrictEqual(
    findVideoSources().map(s => s.url),
    [
      'https://video.xx.fbcdn.net/third-hd.mp4?a=1',
      'https://video.xx.fbcdn.net/third-sd.mp4?a=1',
    ],
    'facebook: a reel scrolled to is found in the kept data'
  );
  console.log('facebook scrolled-reel smoke test: PASS');
}

// ---- popup-lib.js: the parent picker's search and the popup's status ----
{
  const {
    filterParents,
    newParentTitle,
    clipStatus,
    filingStatus,
    noteUrl,
  } = require('./popup-lib.js');
  // Most recently edited first, as the app sends them.
  const parents = [
    { id: 'a', title: 'Home network' },
    { id: 'b', title: 'Network security' },
    { id: 'c', title: 'Recipes' },
    { id: 'd', title: 'Notes on networks at work' },
  ];
  const ids = (query, limit = 10) =>
    filterParents(parents, query, limit).map(p => p.id);

  assert.deepStrictEqual(ids(''), ['a', 'b', 'c', 'd'], 'nothing typed');
  assert.deepStrictEqual(ids('', 2), ['a', 'b'], 'nothing typed, limited');
  assert.deepStrictEqual(
    ids('net'),
    ['b', 'a', 'd'],
    'title starting with it, then a word starting with it, each by recency'
  );
  assert.deepStrictEqual(ids('NETWORK sec'), ['b'], 'every word, any case');
  assert.deepStrictEqual(ids('ecip'), ['c'], 'inside a word');
  assert.deepStrictEqual(ids('zzz'), [], 'no match');

  // The note the picker offers to make.
  assert.strictEqual(
    newParentTitle(parents, '  Travel   plans '),
    'Travel plans'
  );
  assert.strictEqual(
    newParentTitle(parents, 'net'),
    'net',
    'only part of a title'
  );
  assert.strictEqual(newParentTitle(parents, 'recipes'), '', 'a note has it');
  assert.strictEqual(newParentTitle(parents, '  '), '', 'nothing typed');

  assert.match(clipStatus(null).text, /Creating the note/);
  assert.match(clipStatus({ phase: 'reading' }).text, /Note created/);
  assert.deepStrictEqual(clipStatus({ phase: 'done' }), {
    text: 'Clipped to NotesGraph.',
    cls: 'ok',
  });
  assert.deepStrictEqual(clipStatus({ phase: 'failed', error: 'no tab' }), {
    text: "The clip didn't reach NotesGraph: no tab",
    cls: 'err',
  });

  assert.strictEqual(filingStatus({ filing: 'idle', want: {} }).text, '');
  assert.match(
    filingStatus({ filing: 'idle', docId: null, want: { parentId: 'p' } }).text,
    /once the note is made/
  );
  // An app from before the project followed the parent says nothing of it.
  assert.strictEqual(
    filingStatus({ filing: 'saved', docId: 'd', want: {} }).text,
    'Saved.'
  );
  // The parent's project, or the Inbox when there is no parent.
  assert.strictEqual(
    filingStatus({
      filing: 'saved',
      docId: 'd',
      parentId: 'p',
      project: { id: 'pr1', name: 'Alpha' },
    }).text,
    'Saved, in the Alpha project.'
  );
  assert.strictEqual(
    filingStatus({ filing: 'saved', docId: 'd', parentId: null, project: null })
      .text,
    'Saved, in the Inbox.'
  );
  assert.strictEqual(
    filingStatus({ filing: 'saved', docId: 'd', parentId: 'p', project: null })
      .text,
    'Saved.'
  );
  assert.deepStrictEqual(
    filingStatus({ filing: 'failed', filingError: 'offline', docId: 'd' }),
    { text: 'Not saved: offline', cls: 'err' }
  );

  // The transcript box: ticked in time for this clip, or only for the next.
  const { transcriptHint } = require('./popup-lib.js');
  assert.strictEqual(transcriptHint({ phase: 'reading' }, false), '');
  assert.match(transcriptHint(null, true), /end of the note/);
  assert.match(transcriptHint({ phase: 'reading' }, true), /end of the note/);
  assert.match(transcriptHint({ phase: 'done' }, true), /next video/);
  assert.match(transcriptHint({ phase: 'existing' }, true), /next video/);

  // The link to the note, once the app has said which it is.
  assert.strictEqual(
    noteUrl({
      appBase: 'https://app.test',
      workspace: { id: 'ws 1', flavour: 'notesgraph-cloud' },
      docId: 'doc1',
    }),
    'https://app.test/workspace/ws%201/doc1'
  );
  assert.strictEqual(
    noteUrl({ appBase: 'https://app.test', workspace: null, docId: null }),
    null,
    'no link before the note exists'
  );
  assert.strictEqual(noteUrl(null), null);
  assert.deepStrictEqual(clipStatus({ phase: 'existing' }), {
    text: 'You clipped this page before.',
    cls: 'ok',
  });
  console.log('popup-lib smoke test: PASS');
}

// ---- clip-api.js: the clip written through the server, with no tab ----
/** A fake NotesGraph server: answers by path, records every request. */
function fakeClipServer(routes) {
  const calls = [];
  const io = {
    subtle: globalThis.crypto.subtle,
    fetch: async (url, init = {}) => {
      const path = url.replace('https://app.test', '');
      const call = { path, method: init.method || 'GET', init };
      calls.push(call);
      const route = routes(path, init, call);
      if (route instanceof Error) throw route;
      const [status, body] = route;
      return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
      };
    },
  };
  return { io, calls };
}

{
  const {
    blobKey,
    listClipWorkspaces,
    createClipNote,
    sendClipContent,
    fileClipNote,
  } = require('./clip-api.js');
  const { webcrypto } = await import('node:crypto');
  const { tabHint } = require('./popup-lib.js');

  // The app's blob key: SHA-256 in URL-safe base64, with padding.
  const bytes = new TextEncoder().encode('hello');
  assert.strictEqual(
    await blobKey({ subtle: webcrypto.subtle }, bytes),
    'LPJNul-wow4m6DsqxbninhsWHlwfp0JecwQzYpOLmCQ='
  );

  // Cookies go with every call; 401 is "signed out", no answer "unreachable".
  {
    const { io, calls } = fakeClipServer(() => [
      200,
      { workspaces: [{ id: 'w1', name: 'Mine' }] },
    ]);
    assert.deepStrictEqual(await listClipWorkspaces(io, 'https://app.test'), [
      { id: 'w1', name: 'Mine' },
    ]);
    assert.strictEqual(calls[0].init.credentials, 'include');
    const out = fakeClipServer(() => [401, { message: 'Unauthorized' }]);
    await assert.rejects(
      createClipNote(out.io, 'https://app.test', 'w1', { title: 't' }),
      err => err.kind === 'signed-out'
    );
    const down = fakeClipServer(() => new TypeError('Failed to fetch'));
    await assert.rejects(
      listClipWorkspaces(down.io, 'https://app.test'),
      err => err.kind === 'unreachable'
    );
    const restarting = fakeClipServer(() => [502, null]);
    await assert.rejects(
      listClipWorkspaces(restarting.io, 'https://app.test'),
      err => err.kind === 'unreachable'
    );
  }

  // A page with an image and a video: both uploaded (the image the server
  // has already), the image pointed at its blob, the video sent as a player.
  {
    const image = `data:image/png;base64,${Buffer.from('img').toString('base64')}`;
    const video = `data:video/mp4;base64,${Buffer.from('vid').toString('base64')}`;
    let filled = null;
    const { io, calls } = fakeClipServer((path, init) => {
      if (path === '/graphql' && typeof init.body === 'string') {
        const { variables } = JSON.parse(init.body);
        return [
          200,
          {
            data: {
              createBlobUpload: {
                method: 'GRAPHQL',
                alreadyUploaded: variables.mime === 'image/png',
              },
            },
          },
        ];
      }
      if (path === '/graphql') return [200, { data: { setBlob: 'k' } }];
      filled = JSON.parse(init.body);
      return [200, { ok: true }];
    });
    await sendClipContent(io, 'https://app.test', 'w1', 'doc1', {
      title: 'A post',
      contentMarkdown:
        '# A post\n\n[Original](https://x.com/a/status/1)\n\n![](image-0.png)\n\nText',
      sourceUrl: 'https://x.com/a/status/1',
      attachmentsData: { 'image-0.png': image, 'video-0.mp4': video },
      videoEmbeds: [],
    });
    const imageKey = await blobKey(io, Buffer.from('img'));
    const videoKey = await blobKey(io, Buffer.from('vid'));
    assert.match(
      filled.markdown,
      new RegExp(`!\\[\\]\\(blob://${imageKey.replace(/[-=]/g, '\\$&')}\\)`)
    );
    assert.deepStrictEqual(filled.videos, [
      { key: videoKey, name: 'video-0.mp4' },
    ]);
    const uploads = calls.filter(c => c.init.body instanceof FormData);
    assert.strictEqual(
      uploads.length,
      1,
      'only the video was sent; the image was there'
    );
    const form = uploads[0].init.body;
    assert.deepStrictEqual(JSON.parse(form.get('map')), {
      0: ['variables.blob'],
    });
    assert.strictEqual(form.get('0').name, videoKey);
    assert.strictEqual(form.get('0').type, 'video/mp4');
    assert.strictEqual(uploads[0].init.headers['x-operation-name'], 'setBlob');
    assert.strictEqual(
      calls.at(-1).path,
      '/api/clipper/workspaces/w1/clips/doc1'
    );
  }

  // A video the server refuses leaves the rest of the clip, and says so.
  {
    let filled = null;
    const { io } = fakeClipServer((path, init) => {
      if (path === '/graphql') {
        return [200, { errors: [{ message: 'File too large' }] }];
      }
      filled = JSON.parse(init.body);
      return [200, { ok: true }];
    });
    await sendClipContent(io, 'https://app.test', 'w1', 'doc1', {
      title: 'A post',
      contentMarkdown:
        '# A post\n\n[Original](https://x.com/a/status/1)\n\nText',
      sourceUrl: 'https://x.com/a/status/1',
      attachmentsData: {
        'video-0.mp4': `data:video/mp4;base64,${Buffer.from('v').toString('base64')}`,
      },
    });
    assert.deepStrictEqual(filled.videos, []);
    assert.match(
      filled.markdown,
      /\[Original\]\(https:\/\/x\.com\/a\/status\/1\)\n\n> 📹 The video wasn't saved: File too large/
    );
  }

  // Filing posts the popup's choice as it is.
  {
    const { io, calls } = fakeClipServer(() => [
      200,
      { ok: true, project: null },
    ]);
    const answer = await fileClipNote(io, 'https://app.test', 'w1', 'doc1', {
      parentId: '',
      previousParentId: 'p1',
    });
    assert.deepStrictEqual(answer, { ok: true, project: null });
    assert.strictEqual(
      calls[0].path,
      '/api/clipper/workspaces/w1/clips/doc1/filing'
    );
    assert.deepStrictEqual(JSON.parse(calls[0].init.body), {
      parentId: '',
      previousParentId: 'p1',
    });
  }

  // The popup says why a clip opened a tab, when it wasn't asked to.
  assert.strictEqual(tabHint({ mode: 'api' }), '');
  assert.strictEqual(tabHint({ mode: 'tab', tabReason: '' }), '');
  assert.match(
    tabHint({ mode: 'tab', tabReason: 'Not signed in to NotesGraph.' }),
    /Not signed in/
  );
  console.log('clip-api smoke test: PASS');
}

// ---- X threads: the author's run of posts round the one clipped ----
{
  const {
    extractClip: extract,
    placeClipImages,
    xPostsOnPage,
    pickXThread,
    readXThread,
  } = require('./extract-clip.js');

  const post = (handle, id, text, photos = []) => `
    <article>
      <a href="/${handle}">${handle}</a>
      <a href="/${handle}/status/${id}"><time datetime="2026-12-20">Dec 20</time></a>
      <div data-testid="tweetText">${text}</div>
      ${photos
        .map(src => `<div data-testid="tweetPhoto"><img src="${src}" /></div>`)
        .join('')}
      <img src="https://pbs.twimg.com/profile_images/1/me_normal.jpg" />
    </article>`;
  // Someone asks; the author answers in three posts (the middle one
  // clipped); someone else replies.
  const html = `<head><title>Thread / X</title>
      <meta property="og:title" content="Ada on X: &quot;Part one&quot;" /></head>
    <body><main>
      ${post('bob', '100', 'Any tips?')}
      ${post('Ada', '101', 'Part one', ['https://pbs.twimg.com/media/A1?format=jpg&name=small'])}
      ${post('ada', '102', 'Part two')}
      ${post('ada', '103', 'Part three', ['https://pbs.twimg.com/media/A3?format=png&name=900x900'])}
      ${post('carol', '104', 'Great thread')}
    </main></body>`;

  await withPage('https://x.com/ada/status/102', html, async () => {
    const posts = xPostsOnPage();
    assert.deepStrictEqual(
      posts.map(p => [p.author, p.id]),
      [
        ['bob', '100'],
        ['ada', '101'],
        ['ada', '102'],
        ['ada', '103'],
        ['carol', '104'],
      ],
      'each post with its author (lowercased) and id'
    );
    assert.deepStrictEqual(
      posts[1].photos,
      ['https://pbs.twimg.com/media/A1?format=jpg&name=large'],
      "a post's photos at the large size, no avatars"
    );

    const thread = pickXThread(posts, '102');
    assert.deepStrictEqual(
      thread.posts.map(p => p.id),
      ['101', '102', '103'],
      "the author's run round the clipped post, not the others' posts"
    );
    assert.strictEqual(
      thread.complete,
      true,
      'a reply by someone else ends it'
    );

    // Read with the scrolling reader: the thread is all there at once.
    const read = await readXThread({ stepMs: 1 });
    assert.deepStrictEqual(
      read.posts.map(p => p.id),
      ['101', '102', '103']
    );
    assert.strictEqual(read.complete, true);

    const clip = extract({ xThread: read });
    assert.deepStrictEqual(clip.thread, { posts: 3, complete: true });
    assert.deepStrictEqual(clip.images, [
      'https://pbs.twimg.com/media/A1?format=jpg&name=large',
      'https://pbs.twimg.com/media/A3?format=png&name=large',
    ]);
    assert.ok(
      clip.text.indexOf('Part one') < clip.text.indexOf('Part two') &&
        clip.text.indexOf('Part two') < clip.text.indexOf('Part three'),
      'posts in order'
    );
    assert.ok(
      !clip.text.includes('Any tips') && !clip.text.includes('Great thread')
    );

    // The photos land after their own post; one that didn't load is left out.
    const placed = placeClipImages(clip.text, {
      'https://pbs.twimg.com/media/A1?format=jpg&name=large': 'image-0.jpeg',
    });
    assert.strictEqual(
      placed.text,
      'Part one\n\n![](image-0.jpeg)\n\nPart two\n\nPart three\n\n'
    );
    assert.deepStrictEqual(placed.used, ['image-0.jpeg']);
  });

  // A thread with no replies after it still counts as whole once the page
  // ends; a lone post is not a thread and clips as before.
  await withPage(
    'https://x.com/ada/status/101',
    `<body>${post('ada', '101', 'Part one')}${post('ada', '102', 'Part two')}</body>`,
    async () => {
      const read = await readXThread({ stepMs: 1 });
      assert.deepStrictEqual(
        read.posts.map(p => p.id),
        ['101', '102']
      );
      assert.strictEqual(read.complete, true, 'the end of the page ends it');
    }
  );
  await withPage(
    'https://x.com/ada/status/101',
    `<body><article><div>whole article text</div></article>${post('bob', '200', 'reply')}</body>`,
    async () => {
      const read = await readXThread({ stepMs: 1 });
      const clip = extract({ xThread: read });
      assert.strictEqual(clip.thread, null, 'no thread: the page as before');
    }
  );
  assert.strictEqual(
    await withPage('https://example.com/a/status/1', '<body></body>', () =>
      readXThread({ stepMs: 1 })
    ),
    null,
    'only X pages'
  );
  console.log('x thread smoke test: PASS');
}

// ---- articles: what is sent to the server, and what comes back ----
{
  const { readablePageHtml, placeArticleImages } = require('./extract-clip.js');
  const { readArticle } = require('./clip-api.js');

  const page = `<head><meta name="csrf-token" content="SECRET1" /></head>
    <body><article><h1>Title</h1><p>Words</p>
      <input value="SECRET2" /><textarea>SECRET3</textarea>
      <div hidden>SECRET4</div><script>window.t = 'SECRET5'</script>
    </article></body>`;
  await withPage('https://example.com/post', page, () => {
    const html = readablePageHtml();
    assert.ok(html.includes('<p>Words</p>'));
    assert.ok(!html.includes('SECRET'), 'nothing private is sent');
  });
  for (const url of ['https://x.com/a/status/1', 'https://m.youtube.com/']) {
    assert.strictEqual(
      await withPage(url, page, () => readablePageHtml()),
      null
    );
  }

  assert.deepStrictEqual(
    placeArticleImages(
      'A\n\n![a \\] b](https://e.com/x%281%29.png)\n\n![gone](https://e.com/y.png)\n\nB',
      { 'https://e.com/x(1).png': 'image-0.png' }
    ),
    { text: 'A\n\n![](image-0.png)\n\nB', used: ['image-0.png'] }
  );

  const answering = (result, ok = true) => ({
    fetch: async () => ({ ok, json: async () => ({ results: [result] }) }),
  });
  const read = io => readArticle(io, 'https://app.test', 'u', '<html></html>');
  const article = { markdown: '# A', isArticle: true, truncated: false };
  assert.strictEqual(await read(answering(article)), '# A');
  for (const io of [
    answering({ ...article, isArticle: false }),
    answering({ ...article, truncated: true }),
    answering({ error: 'Error fetching u: no' }),
    answering(article, false),
    {
      fetch: async () => {
        throw new Error('offline');
      },
    },
  ]) {
    assert.strictEqual(await read(io), null, 'the plain text is kept');
  }
  console.log('article smoke test: PASS');
}
