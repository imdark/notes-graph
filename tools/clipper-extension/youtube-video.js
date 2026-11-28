/**
 * The video of a YouTube page, downloaded by the NotesGraph server.
 *
 * A YouTube page hands the browser streams, not a file, so there is nothing
 * for video-source.js to find. The server can download the video (yt-dlp),
 * but YouTube answers a server's address with "Sign in to confirm you're not
 * a bot" unless the request is signed in. So the clip sends this browser's
 * youtube.com cookies with the request: the server downloads as the person
 * clipping, uses the cookies for that one download and deletes them.
 *
 * The background worker loads this with importScripts; smoke-test.mjs
 * requires it.
 */

/** The 11-char video id of a YouTube video page (watch/shorts/live/embed/youtu.be). */
function youtubeVideoId(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\.|^m\.|^music\./, '');
  const valid = id => (id && /^[\w-]{11}$/.test(id) ? id : null);
  if (host === 'youtu.be') return valid(u.pathname.slice(1).split('/')[0]);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') return valid(u.searchParams.get('v'));
    const m = /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(u.pathname);
    return valid(m && m[1]);
  }
  return null;
}

/**
 * Ask the server at `appBase` for the video and wait for it. The server works
 * on it as a job: the browser stops a background worker whose request goes
 * 30 seconds without an answer, and a download takes longer than that.
 *
 * Resolves `{ response }` (the mp4, not read yet) or `{ reason }` (why there
 * is no video, in words for the note).
 *
 * `io` is what it reaches the world with: `fetch`, `wait(ms)` and `now()`.
 */
async function requestYoutubeVideo(options, io) {
  const { appBase, videoId, cookies, maxBytes, timeoutMs, pollMs } = options;
  const jobs = `${appBase}/clip/video/jobs`;
  const errorOf = async res => {
    try {
      const body = await res.json();
      if (body && body.error) return String(body.error);
    } catch {
      /* not JSON */
    }
    return `the server answered ${res.status}`;
  };
  try {
    const started = await io.fetch(jobs, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // The cookies in the body are YouTube's; none of the app's are needed.
      credentials: 'omit',
      body: JSON.stringify({
        url: `https://www.youtube.com/watch?v=${videoId}`,
        maxBytes,
        cookies,
      }),
    });
    if (started.status === 404 || started.status === 405) {
      return { reason: "this NotesGraph server can't download YouTube videos" };
    }
    if (!started.ok) return { reason: await errorOf(started) };
    const { id } = await started.json();
    if (!id) return { reason: 'the server did not start the download' };

    const deadline = io.now() + timeoutMs;
    for (;;) {
      await io.wait(pollMs);
      const res = await io.fetch(`${jobs}/${id}`, { credentials: 'omit' });
      if (!res.ok) return { reason: await errorOf(res) };
      const job = await res.json();
      if (job.state === 'failed') {
        return { reason: job.error || 'the download failed' };
      }
      if (job.state === 'done') {
        if (job.size > maxBytes) {
          return { reason: 'the video is too large to attach' };
        }
        const file = await io.fetch(`${jobs}/${id}/file`, {
          credentials: 'omit',
        });
        if (!file.ok) return { reason: await errorOf(file) };
        return { response: file };
      }
      if (io.now() > deadline) return { reason: 'the download took too long' };
    }
  } catch (err) {
    return { reason: String(err && err.message ? err.message : err) };
  }
}

if (typeof module !== 'undefined') {
  module.exports = { youtubeVideoId, requestYoutubeVideo };
}
