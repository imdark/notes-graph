/**
 * YouTube transcripts, as an automation for a wf device (a Mac). For each
 * video link it first asks whether the video has captions, through the
 * link-card sidecar the "Import transcript" button uses, then, since
 * YouTube often refuses the server, asks again from the device with yt-dlp.
 * A video with none is downloaded as audio (yt-dlp) and transcribed on the
 * device with
 * whisper.cpp, the Whisper small.en model the app's own dictation uses. Each
 * transcript becomes its own note; run from a line in a note, the result is
 * also written under that line (POST .../blocks/:blockId/children).
 *
 * It has to run on a device, not on the server: YouTube refuses audio
 * downloads from the prod box's datacenter address, and Whisper needs the
 * binaries (yt-dlp, ffmpeg, whisper-cli) that a Mac has. That is why the
 * template asks for the `shell` runtime, which gives the code `sh`.
 *
 * Tested by running it under node against a fake `sh`, `fetch` and server
 * (__tests__/youtube-transcript-template.spec.ts). Keep the code free of
 * template literals and backticks: it is embedded in String.raw below.
 */
export const YOUTUBE_TRANSCRIPT_TEMPLATE = String.raw`// Turns YouTube links into transcript notes. Captions first; a video with no
// captions is transcribed from its audio on this device (yt-dlp, ffmpeg and
// whisper-cli from whisper.cpp: brew install yt-dlp ffmpeg whisper-cpp).
// Links come from, in order: the input (a webhook body {"url": "..."}, or
// the "text" of the blocks it was run on from Ctrl+K or a capture), then
// every YouTube link in a note titled "YouTube videos to transcribe". Videos already done are listed in the note "YouTube
// transcripts made" and are skipped.
// APP_URL is where this device reaches the app (the /clip/* sidecar and the
// notes API, with the run's own token).
const APP_URL = 'https://app.notesgraph.com';
const SOURCE_NOTE = 'YouTube videos to transcribe';
const LEDGER_TITLE = 'YouTube transcripts made';
const LEDGER_FOLDER = ['ai', 'automations'];
const TRANSCRIPT_FOLDER = ['transcripts'];
// Whisper small.en: 466 MB, downloaded once into MODEL_DIR.
const MODEL_DIR = '$HOME/.cache/whisper';
const MODEL_FILE = 'ggml-small.en.bin';
const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin';
// One run stops after this many videos so it ends inside its time limit;
// the next run takes the rest.
const MAX_PER_RUN = 3;
// A paragraph of the transcript is about this many characters.
const PARAGRAPH_CHARS = 500;
// A reading of the transcript file is at most this many lines, so the
// output sh hands back is never cut off at its head.
const READ_LINES = 600;
const PATH_FIX = 'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"; ';

const token = secrets.NOTESGRAPH_TOKEN;
const ws = secrets.NOTESGRAPH_WORKSPACE;
if (!token || !ws) {
  throw new Error('this run has no NotesGraph identity (NOTESGRAPH_TOKEN): it must be started by the server');
}

async function api(path, init) {
  const options = init || {};
  const headers = { Authorization: 'Bearer ' + token };
  let body;
  if (options.body !== undefined) {
    body = JSON.stringify(options.body);
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(APP_URL + path, { method: options.method || 'GET', headers, body });
  const text = await res.text();
  if (!res.ok) throw new Error((options.method || 'GET') + ' ' + path.split('?')[0] + ' answered ' + res.status + ' ' + text.slice(0, 200));
  return text ? JSON.parse(text) : null;
}

function videoId(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const ok = id => (id && /^[\w-]{11}$/.test(id) ? id : null);
  if (host === 'youtu.be') return ok(u.pathname.slice(1).split('/')[0]);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') return ok(u.searchParams.get('v'));
    const m = /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(u.pathname);
    return m ? m[1] : null;
  }
  return null;
}

async function findDoc(title) {
  const { docs } = await api('/api/notes/workspaces/' + ws + '/docs?q=' + encodeURIComponent(title) + '&limit=20');
  return docs.find(d => d.title.trim().toLowerCase() === title.toLowerCase()) || null;
}
async function readDoc(doc) {
  const { markdown } = await api('/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(doc.docId) + '/markdown');
  return String(markdown || '');
}

function linksIn(text) {
  const found = [];
  for (const m of String(text).matchAll(/https?:\/\/[^\s)\]>"']+/g)) found.push(m[0]);
  return found;
}

// Where the links are: the input first, then the source note.
const wanted = [];
const queued = new Set();
function want(link) {
  const id = videoId(link);
  if (id && !queued.has(id)) {
    queued.add(id);
    wanted.push(id);
  }
}
if (typeof input === 'string') linksIn(input).forEach(want);
else if (input) {
  if (typeof input.url === 'string') linksIn(input.url).forEach(want);
  if (typeof input.text === 'string') linksIn(input.text).forEach(want);
}
// The videos asked for by hand, and the block they were asked from (a line
// in a note: Ctrl+K, the line's Assign menu, a capture). Their results are
// also written under that block.
const asked = new Set(wanted);
const origin =
  input && typeof input === 'object' && typeof input.docId === 'string' && Array.isArray(input.blockIds) && typeof input.blockIds[0] === 'string'
    ? { docId: input.docId, blockId: input.blockIds[0] }
    : null;
async function showUnderBlock(id, item) {
  if (!origin || !asked.has(id)) return;
  try {
    await api('/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(origin.docId) + '/blocks/' + encodeURIComponent(origin.blockId) + '/children', { method: 'POST', body: { items: [item] } });
  } catch (err) {
    console.log(id + ': could not write under the line it was run from, ' + err.message);
  }
}
const source = await findDoc(SOURCE_NOTE);
if (source) linksIn(await readDoc(source)).forEach(want);

const ledgerDoc = await findDoc(LEDGER_TITLE);
const ledgerText = ledgerDoc ? await readDoc(ledgerDoc) : '';
// Written with "- ", read back as the server renders it, with "* ".
// A line is: video id, how, the transcript's note.
const done = new Map();
for (const m of ledgerText.matchAll(/^[-*+] (\S+)(?: +\S+(?: +(\S+))?)?/gm)) done.set(m[1], m[2] || '');

const todo = wanted.filter(id => !done.has(id));
// One asked for again: point at the transcript it already has.
for (const id of wanted) {
  if (done.get(id)) await showUnderBlock(id, { text: 'Transcript (made earlier):', docId: done.get(id) });
}
console.log(wanted.length + ' videos found, ' + (wanted.length - todo.length) + ' already done, ' + Math.min(todo.length, MAX_PER_RUN) + ' to do now');

const stamp = seconds => {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return (h > 0 ? h + ':' : '') + mm + ':' + String(s % 60).padStart(2, '0');
};

function paragraphs(segments) {
  const out = [];
  let current = [];
  let length = 0;
  let start = 0;
  const flush = () => {
    if (!current.length) return;
    out.push('[' + stamp(start) + '] ' + current.join(' '));
    current = [];
    length = 0;
  };
  for (const segment of segments) {
    if (!current.length) start = segment.start;
    current.push(segment.text);
    length += segment.text.length + 1;
    if (length >= PARAGRAPH_CHARS) flush();
  }
  flush();
  return out;
}

// Step 1: the captions, through the sidecar. Any answer but a transcript
// (no captions, the sidecar down or blocked) falls through to step 2.
async function fromCaptions(id) {
  const watch = 'https://www.youtube.com/watch?v=' + id;
  let res;
  try {
    res = await fetch(APP_URL + '/clip/transcript?url=' + encodeURIComponent(watch));
  } catch (err) {
    console.log(id + ': could not ask for captions, ' + err.message);
    return null;
  }
  if (!res.ok) {
    let why = 'status ' + res.status;
    try { why = (await res.json()).error || why; } catch (e) {}
    console.log(id + ': no captions to use (' + why + ')');
    return null;
  }
  const t = await res.json();
  if (!t.segments || !t.segments.length) return null;
  return {
    method: 'captions',
    title: t.title,
    channel: t.channel,
    duration: t.durationSeconds,
    detail: t.language + ' captions' + (t.autoGenerated ? ' (auto-generated)' : ''),
    segments: t.segments.map(s => ({ start: s.start, text: s.text })),
  };
}

// A captions file (WebVTT) as segments. YouTube's automatic captions repeat
// each line in the next cue as it scrolls up: a line the same as the one
// before it is dropped. "state" carries over from one reading to the next.
function vttSegments(lines, state, segments) {
  for (const raw of lines) {
    const time = /^(?:(\d+):)?(\d\d):(\d\d)[.,]\d+\s+-->/.exec(raw);
    if (time) {
      state.start = Number(time[1] || 0) * 3600 + Number(time[2]) * 60 + Number(time[3]);
      continue;
    }
    if (state.start === null) continue;
    const text = raw
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text || text === state.last) continue;
    state.last = text;
    segments.push({ start: state.start, text });
  }
}

// Step 2: the captions again, asked for from this device with yt-dlp. The
// sidecar asks from the server, which YouTube often refuses ("Sign in to
// confirm you're not a bot") for a video that does have captions.
async function fromDeviceCaptions(id) {
  const watch = 'https://www.youtube.com/watch?v=' + id;
  const has = await sh(PATH_FIX + 'command -v yt-dlp', { check: false });
  if (has.code !== 0) return null;
  const tmp = (await sh('mktemp -d')).output.trim();
  try {
    const got = await sh(
      PATH_FIX + 'yt-dlp --no-warnings --no-playlist --skip-download --no-simulate --write-subs --write-auto-subs --sub-langs "en,en-orig,en-US,en-GB" --sub-format vtt --print title --print channel --print duration -o "' + tmp + '/subs.%(ext)s" ' + watch,
      { check: false }
    );
    // yt-dlp fails when any one track does (YouTube rate-limits them one by
    // one): a captions file it did write is used all the same.
    const meta = got.output.trim().split('\n').filter(line => !/^(ERROR|WARNING)\b/.test(line));
    const file = (await sh('ls "' + tmp + '/subs.en.vtt" "' + tmp + '"/subs.*.vtt 2>/dev/null | head -1', { check: false })).output.trim();
    if (!file) {
      console.log(id + (got.code !== 0 ? ': yt-dlp could not get captions either' : ': the video has no English captions'));
      return null;
    }
    const lines = parseInt((await sh('wc -l < "' + file + '"')).output.trim(), 10) || 0;
    const segments = [];
    const state = { start: null, last: '' };
    for (let from = 1; from <= lines; from += READ_LINES) {
      const chunk = (await sh('sed -n "' + from + ',' + (from + READ_LINES - 1) + 'p" "' + file + '"')).output;
      vttSegments(chunk.split('\n'), state, segments);
    }
    if (!segments.length) return null;
    return {
      method: 'captions',
      title: meta[0] || 'YouTube video ' + id,
      channel: meta[1] || '',
      duration: Number(meta[2]) || undefined,
      detail: 'English captions, fetched on this device with yt-dlp',
      segments,
    };
  } finally {
    await sh('rm -rf "' + tmp + '"', { check: false });
  }
}

// Step 3: the audio, transcribed here.
async function need(tool, how) {
  const r = await sh(PATH_FIX + 'command -v ' + tool, { check: false });
  if (r.code !== 0) throw new Error(tool + ' is not installed on this device (' + how + ')');
}

async function fromWhisper(id) {
  const watch = 'https://www.youtube.com/watch?v=' + id;
  await need('yt-dlp', 'brew install yt-dlp');
  await need('ffmpeg', 'brew install ffmpeg');
  await need('whisper-cli', 'brew install whisper-cpp');
  const model = MODEL_DIR + '/' + MODEL_FILE;
  await sh(
    PATH_FIX + 'test -f "' + model + '" || (mkdir -p "' + MODEL_DIR + '" && curl -fL --silent --show-error -o "' + model + '.part" ' + MODEL_URL + ' && mv "' + model + '.part" "' + model + '")'
  );
  const tmp = (await sh('mktemp -d')).output.trim();
  try {
    const meta = (await sh(PATH_FIX + 'yt-dlp --no-warnings --no-playlist --print title --print channel --print duration ' + watch)).output
      .trim()
      .split('\n');
    console.log(id + ': downloading audio for "' + meta[0] + '"');
    await sh(PATH_FIX + 'yt-dlp --no-warnings --no-playlist -f bestaudio -o "' + tmp + '/audio.%(ext)s" ' + watch);
    await sh(PATH_FIX + 'ffmpeg -y -loglevel error -i "$(ls ' + tmp + '/audio.* | head -1)" -ar 16000 -ac 1 -c:a pcm_s16le "' + tmp + '/audio16.wav"');
    console.log(id + ': transcribing with Whisper small.en');
    const run = await sh(PATH_FIX + 'whisper-cli -m "' + model + '" -f "' + tmp + '/audio16.wav" > "' + tmp + '/out.txt" 2> "' + tmp + '/err.log"', { check: false });
    if (run.code !== 0) {
      const err = (await sh('tail -c 500 "' + tmp + '/err.log"', { check: false })).output.trim();
      throw new Error('whisper-cli exited ' + run.code + ': ' + err);
    }
    const lines = parseInt((await sh('wc -l < "' + tmp + '/out.txt"')).output.trim(), 10) || 0;
    const segments = [];
    for (let from = 1; from <= lines; from += READ_LINES) {
      const chunk = (await sh('sed -n "' + from + ',' + (from + READ_LINES - 1) + 'p" "' + tmp + '/out.txt"')).output;
      for (const line of chunk.split('\n')) {
        const m = /^\[(\d+):(\d\d):(\d\d)[.,]\d+\s*-->[^\]]*\]\s*(.*)$/.exec(line);
        if (m && m[4].trim()) {
          segments.push({ start: Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]), text: m[4].trim() });
        }
      }
    }
    if (!segments.length) throw new Error('Whisper heard no speech in the audio');
    return {
      method: 'whisper',
      title: meta[0] || 'YouTube video ' + id,
      channel: meta[1] || '',
      duration: Number(meta[2]) || undefined,
      detail: 'transcribed on this device with Whisper small.en',
      segments,
    };
  } finally {
    await sh('rm -rf "' + tmp + '"', { check: false });
  }
}

async function addToLedger(id, method, docId) {
  const line = '- ' + id + ' ' + method + (docId ? ' ' + docId : '');
  const current = await findDoc(LEDGER_TITLE);
  if (current) {
    const text = await readDoc(current);
    await api('/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(current.docId), { method: 'PUT', body: { markdown: text + '\n' + line } });
  } else {
    const intro = 'YouTube videos the transcript automation has turned into notes (video id, how, note id), so it does not do them twice.';
    await api('/api/notes/workspaces/' + ws + '/docs', { method: 'POST', body: { title: LEDGER_TITLE, markdown: intro + '\n\n' + line, folder: LEDGER_FOLDER } });
  }
}

const made = [];
const failed = [];
for (const id of todo.slice(0, MAX_PER_RUN)) {
  try {
    const transcript = (await fromCaptions(id)) || (await fromDeviceCaptions(id)) || (await fromWhisper(id));
    const meta = [transcript.channel, transcript.duration ? stamp(transcript.duration) : '', transcript.detail].filter(Boolean).join(' · ');
    const text = paragraphs(transcript.segments);
    const markdown = 'https://www.youtube.com/watch?v=' + id + '\n\n' + meta + '\n\n## Transcript\n\n' + text.join('\n\n');
    const doc = await api('/api/notes/workspaces/' + ws + '/docs', { method: 'POST', body: { title: transcript.title, markdown, folder: TRANSCRIPT_FOLDER } });
    await addToLedger(id, transcript.method, doc && doc.docId);
    // Under the line it was asked from: the note, and the transcript folded
    // under it.
    await showUnderBlock(id, { text: 'Transcript of "' + transcript.title + '" (' + meta + '):', docId: (doc && doc.docId) || undefined, children: text });
    made.push({ id, method: transcript.method, title: transcript.title });
    console.log(id + ': "' + transcript.title + '" saved from ' + transcript.method);
  } catch (err) {
    console.log(id + ': failed, ' + err.message);
    failed.push({ id, error: err.message });
    await showUnderBlock(id, { text: 'Transcript failed: ' + String(err.message).slice(0, 300) });
  }
}

if (failed.length && !made.length) {
  throw new Error(failed.length + ' of ' + failed.length + ' videos failed: ' + failed[0].error);
}
const summary = made.length + ' transcripts saved, ' + failed.length + ' failed, ' + Math.max(0, todo.length - MAX_PER_RUN) + ' left for the next run';
console.log(summary);
return { summary, made, failed };
`;

/**
 * One line that installs or updates with Homebrew where there is one and
 * with `otherwise` on a system that isn't a Mac. Homebrew is itself needed
 * on a Mac and its installer asks for the admin password, which a run can't
 * type: a Mac without it is told to install it, not sent to `otherwise`.
 */
export const withBrew = (brew: string, otherwise: string) =>
  `if command -v brew >/dev/null; then ${brew}; ` +
  `elif [ "$(uname -s)" = Darwin ]; then echo "Homebrew is not on this Mac: install it from https://brew.sh, then try again" >&2; exit 1; ` +
  `else ${otherwise}; fi`;

export const YOUTUBE_TRANSCRIPT_TEMPLATES = [
  {
    id: 'youtube-transcripts',
    name: 'Turn YouTube links into transcript notes',
    description:
      'Checks every 15 minutes for YouTube links in a "YouTube videos to transcribe" note, or take one from a webhook ({"url": "..."}). A video with captions gets them (asked for from the server, then from the device with yt-dlp); a video without is downloaded as audio and transcribed on the device with Whisper small.en. Each transcript becomes a note under "transcripts"; run from a line in a note (Ctrl+K, the Assign menu of a line), the transcript is also put under that line, folded. Deploy it to a wf device: it needs yt-dlp, ffmpeg and whisper-cpp there, which the app checks for and offers to install (Homebrew on a Mac, pipx and apt elsewhere; whisper-cpp off a Mac is built by hand), and it can update yt-dlp when YouTube starts refusing an old one; the Whisper model downloads on the first use.',
    runtime: 'shell',
    // Checked on the device before each run; the app offers to install
    // the missing ones.
    requires: [
      // YouTube changes often: a yt-dlp months old gets HTTP 403.
      {
        command: 'yt-dlp',
        install: withBrew('brew install yt-dlp', 'pipx install yt-dlp'),
        update: withBrew('brew upgrade yt-dlp', 'pipx upgrade yt-dlp'),
      },
      {
        command: 'ffmpeg',
        install: withBrew(
          'brew install ffmpeg',
          'sudo -n apt-get install -y ffmpeg'
        ),
      },
      {
        command: 'whisper-cli',
        install: withBrew(
          'brew install whisper-cpp',
          'echo "No package for whisper-cli here: build whisper.cpp from source and put whisper-cli on PATH" >&2; exit 1'
        ),
      },
    ],
    triggers: [{ type: 'interval', minutes: 15 }, { type: 'webhook' }],
    code: YOUTUBE_TRANSCRIPT_TEMPLATE,
    timeoutSeconds: 60 * 60,
  },
];
