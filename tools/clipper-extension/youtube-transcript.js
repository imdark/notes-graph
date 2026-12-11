/**
 * The transcript of a YouTube page: its captions, fetched by the NotesGraph
 * server and added to the clipped note.
 *
 * YouTube refuses a server that asks for captions unless the request is
 * signed in ("Sign in to confirm you're not a bot"). So, as for the video's
 * download (youtube-video.js), the clip sends this browser's youtube.com
 * cookies: the server asks as the person clipping, for that one request, and
 * deletes them.
 *
 * The background worker loads this with importScripts; smoke-test.mjs
 * requires it.
 */

/**
 * Ask the server at `appBase` for the video's captions. Resolves
 * `{ transcript }` or `{ reason }` (why there is none, in words for the
 * note). `io.fetch` is how it reaches the server.
 */
async function requestYoutubeTranscript(options, io) {
  const { appBase, videoId, cookies } = options;
  try {
    const res = await io.fetch(`${appBase}/clip/captions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // The cookies in the body are YouTube's; none of the app's are needed.
      credentials: 'omit',
      body: JSON.stringify({
        url: `https://www.youtube.com/watch?v=${videoId}`,
        cookies,
      }),
    });
    if (res.status === 404 || res.status === 405) {
      return { reason: "this NotesGraph server can't fetch transcripts yet" };
    }
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* not JSON */
    }
    if (!res.ok) {
      return {
        reason:
          body && body.error
            ? String(body.error)
            : `the server answered ${res.status}`,
      };
    }
    if (!body || !Array.isArray(body.segments) || !body.segments.length) {
      return { reason: 'The video has no English captions' };
    }
    return { transcript: body };
  } catch (err) {
    return { reason: String(err && err.message ? err.message : err) };
  }
}

// A paragraph of the transcript is about this many characters.
const TRANSCRIPT_PARAGRAPH_CHARS = 500;

function transcriptStamp(seconds) {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * The transcript as the note's "Transcript" section: paragraphs of about
 * 500 characters, each starting with the time it is said at.
 */
function transcriptMarkdown(transcript) {
  const paragraphs = [];
  let current = [];
  let length = 0;
  let start = 0;
  const flush = () => {
    if (!current.length) return;
    paragraphs.push(`[${transcriptStamp(start)}] ${current.join(' ')}`);
    current = [];
    length = 0;
  };
  for (const segment of transcript.segments) {
    if (!segment || typeof segment.text !== 'string') continue;
    if (!current.length) start = Number(segment.start) || 0;
    current.push(segment.text);
    length += segment.text.length + 1;
    if (length >= TRANSCRIPT_PARAGRAPH_CHARS) flush();
  }
  flush();
  if (!paragraphs.length) return '';
  return ['## Transcript', '', paragraphs.join('\n\n')].join('\n');
}

if (typeof module !== 'undefined') {
  module.exports = { requestYoutubeTranscript, transcriptMarkdown };
}
