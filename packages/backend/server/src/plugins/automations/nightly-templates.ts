/**
 * The nightly passes, as automations: code that runs on a device the
 * workspace registered (the cloud runner on a self-hosted box will do) and
 * works through the workspace over the ordinary API as the person who made
 * the automation, through the sandbox's `notesgraph` helper
 * (docs/reference/automations.md). Nothing here is special to the server:
 * no pass-specific endpoint, no config flag. Turn one on by starting an
 * automation from the template; pause, reschedule and read its runs on the
 * Automations page like any other.
 *
 * Both are tested by running them under node against a fake `notesgraph`
 * (__tests__/nightly-templates.spec.ts). Keep the code free of template
 * literals and backticks: it is embedded in String.raw below. The one thing
 * filled in is the learn pass's list of secrets, from the shared table.
 */
import { secretRedactionsCode } from '../../base';

/**
 * Proposes a title for each untitled note, from its first sentence, and the
 * trash for each empty one; the user approves or turns them down on the
 * Agents page (docs/reference/note-edits.md). A saved automation keeps the
 * code of the version it was saved with: a change here reaches it only as a
 * new version.
 */
export const TITLE_UNTITLED_NOTES_TEMPLATE = String.raw`// Proposes a title for every note with none, from the first sentence of its
// body (up to 60 characters, cut at a word), and the trash for a note with no
// body either. Nothing changes until you approve it on the Agents page. A body
// with nothing to title it by is left alone.
const MAX_TITLE = 60;
// The most edits one proposal holds; the rest wait for a later night.
const MAX_EDITS = 200;
const ws = notesgraph.workspaceId;
// What a line starts with that is not its words: heading, quote and list
// marks, checkboxes ticked or not, and a task's status keyword.
const LEAD = /^(?:[\s#>*\-•\d.)]+|\[[ xX]?\]\s*)+/;
const STATUS = /^(?:TODO|DONE|STARTED|IN-PROGRESS|QUEUED|COMMITTED|MERGED|DEPLOYED|BLOCKED|FAILED|WAITING|CANCELLED)\s+/;

function generateTitle(body) {
  const firstLine = body
    .split(/\r?\n/)
    .map(line => line.replace(LEAD, '').replace(STATUS, '').trim())
    .find(Boolean);
  if (!firstLine) return null;
  const sentence = firstLine.split(/(?<=[.!?])\s/)[0].replace(/[.!?:,;\s]+$/, '');
  if (!sentence) return null;
  if (sentence.length <= MAX_TITLE) return sentence;
  const cut = sentence.slice(0, MAX_TITLE);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 20 ? cut.slice(0, lastSpace) : cut).replace(/[.,;:\s]+$/, '') + '…';
}

// untitled=1 lists the notes the app shows as untitled, trash left out. The
// title check also keeps titled notes safe on a server that ignores it, whose
// plain list shows a note nobody titled as "Untitled".
const isUntitled = title => !title.trim() || title.trim().toLowerCase() === 'untitled';
const { docs } = await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs?untitled=1&limit=1000');
const untitled = docs.filter(doc => isUntitled(doc.title || '') && doc.docId !== ws);
const edits = [];
const unnamed = [];
for (const doc of untitled) {
  const { markdown } = await notesgraph.fetch(
    '/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(doc.docId) + '/markdown'
  );
  const title = generateTitle(markdown || '');
  if (!title) {
    if ((markdown || '').trim()) {
      // a body with no sentence to name it by (an image, say): not empty
      unnamed.push(doc.docId);
      console.log('has a body but no sentence to title it, left alone: ' + doc.docId);
      continue;
    }
    edits.push({ kind: 'trash', docId: doc.docId });
    continue;
  }
  edits.push({ kind: 'title', docId: doc.docId, title });
}

// The server skips what you turned down before. When there are more edits than
// one proposal holds, the next ones take the skipped ones' places, so a full
// proposal of old refusals can't hide the rest.
let picked = edits.slice(0, MAX_EDITS);
let next = picked.length;
let batch = null;
while (picked.length) {
  const answer = await notesgraph.fetch('/api/note-edits/workspaces/' + ws + '/batches', {
    method: 'POST',
    body: {
      title: 'Title untitled notes',
      reason: 'Titles come from the first sentence of each note. Notes with no text at all go to the trash.',
      key: 'title-untitled-notes',
      agent: 'Title untitled notes',
      edits: picked,
    },
  });
  batch = answer.batch;
  const skipped = new Set(answer.skipped.map(skip => skip.index));
  for (const skip of answer.skipped) {
    console.log('left out ' + picked[skip.index].docId + ': ' + skip.reason);
  }
  picked = picked.filter((_, index) => !skipped.has(index));
  if (!skipped.size || next >= edits.length) break;
  const more = edits.slice(next, next + MAX_EDITS - picked.length);
  next += more.length;
  picked = picked.concat(more);
}
const titled = picked.filter(edit => edit.kind === 'title').map(({ docId, title }) => ({ docId, title }));
const empty = picked.filter(edit => edit.kind === 'trash').map(edit => edit.docId);
for (const { docId, title } of titled) console.log('proposed for ' + docId + ': ' + title);
for (const docId of empty) console.log('empty, proposed for the trash: ' + docId);
const summary =
  titled.length + ' titles and ' + empty.length + ' empty notes to trash proposed, of ' + untitled.length + ' untitled';
console.log(summary);
// summary is what a monitor running this records as its reading
return { summary, batchId: batch && batch.id, titled, empty, unnamed };
`;

/**
 * The counting half of wf learn: repeated mistakes over recent agent runs,
 * kept as to-dos in a "Proposed harness changes" note, the ones that cost the
 * most time first. Proposals only.
 */
export const LEARN_FROM_RUNS_TEMPLATE = String.raw`// Counts over the last 14 days of agent runs and of the Claude Code
// conversations wf publishes as notes, no model: the same tool
// failing the same way 3+ times in one run (stuck), the same failure in 3+
// runs (recurring), the same question asked of you in 2+ runs, the same
// file or note read 3+ times with no write between (reread), a tool, option,
// argument or method that does not exist called 2+ times (invented api), the
// very same call failing 2+ times in a row with nothing changed in between
// (repeated failure), 3+ runs of the same agents ending with the same error
// (failed runs). Failures of the infrastructure (no credit, a rate limit, a
// dropped connection) are set aside before any of that is counted, and the
// note says how many. A finding the Agent rules, an Agent lessons note or an
// open task of the last 30 days already has is not filed again: it is listed
// under "Already written down" with where it is. The findings
// keep the note "Proposed harness changes" current, under ai / proposals.
// A to-do you ticked stays ticked; a finding no longer seen is dropped.
// Nothing is applied: these are proposals for the Agent rules note, a skill
// or Agent memory. A run that read web content marks its findings
// "review closely". A finding whose runs all worked in one repo ends with
// #repo:<name>, which is how wf start and agent jobs pick where a task cut
// from it runs. A finding seen in 2+ repos says so: it is a rule for every
// repo, not for one of them.
// Each finding also gets a confidence from how many runs it was seen in
// (0.3 for one run, up to 0.9 for five or more) and the action to take next
// time, fixed per kind, so a proposal says what to change and not only what
// went wrong.
// Findings are sorted by the time they cost, from the stamps on a run's log
// lines: a failed call costs from its start to the run's next step, a reread
// or a repeated failure only its repeats, a question the wait for its answer.
// Calls made side by side count once, and one call counts for 15 minutes at
// most, so a laptop asleep or a person away does not top the list.
// Conversation notes carry no times: a finding seen only there says so and
// comes after the timed ones, by runs and count.
const DAYS = 14;
const MAX_FINDINGS = 10;
const STUCK_MIN = 3;
const RECURRING_MIN_RUNS = 3;
const QUESTION_MIN_RUNS = 2;
const REREAD_MIN = 3;
const INVENTED_MIN = 2;
const REPEATED_MIN = 2;
const FAILED_RUNS_MIN = 3;
// Of the finished runs of the agents it stopped, infrastructure failures out.
const FAILED_RUNS_MIN_RATE = 0.05;
const TASK_DAYS = 30;
const MAX_LOST_MS = 15 * 60000;
// Failures no rule or skill can prevent. Only wordings that can't be the
// run's own doing: a refused connection is often a dev server nobody started,
// and a host that does not resolve may be a made-up one.
const INFRA = [
  [/credit balance is too low|spend(?:ing)? limit/i, 'no API credit'],
  [/usage limit reached|\blimit\b.{0,40}\b(?:resets|will reset)\b/i, 'usage limit'],
  [/\b(?:HTTP(?: Error)?|status(?: code)?|API Error):? 429\b|too many requests|rate_limit_error|rate.?limited|rate limit (?:reached|exceeded|hit)/i, 'rate limit'],
  [/overloaded_error|\b(?:HTTP(?: Error)?|status(?: code)?|API Error):? (?:502|503|504|529)\b|502 Bad Gateway|503 Service (?:Temporarily )?Unavailable|504 Gateway Time-?out/i, 'server overloaded or down'],
  // a 4xx is an answer: the request was wrong, not the service down
  [/registry unreachable|could not reach NotesGraph(?!.*HTTP Error 4)|OmniSeek isn't running/i, 'a service the runner needs was down'],
  [/ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|connection reset by peer|handshake (?:operation )?timed out|temporary failure in name resolution/i, 'network'],
];
const infraCause = text => {
  const hit = INFRA.find(([re]) => re.test(text));
  return hit ? hit[1] : null;
};
// What to do the next time the signal shows up, and where that goes.
const NEXT_TIME = {
  stuck: 'after the second identical failure, stop retrying and change the approach (read the error, check the command and the path) - for the Agent rules note',
  'recurring error': 'fix it where it starts, with a script, a skill step or an Agent rules line that avoids this error',
  'repeated question': 'write the answer into Agent memory or the agent instructions, so runs stop asking it',
  reread: 'read it once in full, or keep what you need from it, instead of reading it again - for the Agent rules note',
  'invented api': 'look the name up before calling it (the tool schema, --help, the type definitions), and write the right one where runs read it - for the Agent rules note or a skill',
  'repeated failure': 'do not send a call that just failed again unchanged: change it, or fix what it needs first - for the Agent rules note',
  'failed runs': 'fix what stops these runs (the device, the setup step, the agent\'s settings) before starting more of them',
};
// More runs behind a finding, more likely it is a pattern and not one bad run.
const confidence = runs => Math.round(Math.min(0.9, 0.3 + 0.15 * (runs - 1)) * 100) / 100;
const NOTE_TITLE = 'Proposed harness changes';
const FOLDER = ['ai', 'proposals'];
const UNTRUSTED = /^(WebFetch|WebSearch|mcp__omniseek__|mcp__claude-in-chrome__|mcp__Claude_Browser__)/;
const READ_TOOLS = {
  Read: 'file_path',
  WebFetch: 'url',
  mcp__notesgraph__read_document: 'docId',
  mcp__notesgraph__read_section: 'docId',
};
const READ_PARTS = ['offset', 'limit', 'pages', 'section', 'sectionId', 'blockId', 'heading'];
const WRITE_TOOLS = {
  Edit: 'file_path',
  MultiEdit: 'file_path',
  Write: 'file_path',
  NotebookEdit: 'notebook_path',
  mcp__notesgraph__update_document: 'docId',
  mcp__notesgraph__update_block: 'docId',
};
// Calls that change nothing: a failed call sent again after one of these is
// still the same call in the same state.
const LOOKS_ONLY = /^(?:Read|Grep|Glob|ToolSearch|WebFetch|WebSearch|mcp__\w+?__(?:read|search|list|get|keyword_search|semantic_search|doc_outline)\w*)$/;
// How tools, command lines and languages say a name does not exist. Each
// captures the name. Not "command not found": that is a missing install. Not
// what a type checker reports either: it found the name before it cost a run.
const Q = '["\'\u0060‘’“”]';
const INVENTED = [
  'No such tool available: ([\\w.-]+)',
  '(?:unexpected parameter|unknown (?:argument|parameter|option|flag|command|subcommand)|unrecognized (?:option|arguments?|subcommand)|no such (?:option|command)|unexpected argument|got an unexpected keyword argument|Unrecognized key(?:\\(s\\))?(?: in object)?)s?:? ' + Q + '?(-{0,2}[A-Za-z][\\w.-]*)',
  '(?:illegal|invalid) option -- ' + Q + '?(\\w[\\w-]*)',
  '([\\w$]+(?:\\(\\.\\.\\.\\))?(?:\\.[\\w$]+(?:\\(\\.\\.\\.\\))?)*) is not a function',
  '(?<!NoneType' + Q + ' object )has no attribute ' + Q + '([\\w.]+)',
  'cannot import name ' + Q + '([\\w.]+)',
  'does not provide an export named ' + Q + '([\\w$]+)',
  'Cannot query field ' + Q + '(\\w+)',
].map(source => new RegExp(source, 'i'));
const inventedName = text => {
  for (const re of INVENTED) {
    const m = re.exec(text);
    if (m) return m[1];
  }
  return null;
};
// A checkout under ~/code, or a task worktree beside it
// (notes-graph-personal-12-some-title): the repo is the name without the
// task suffix.
const REPO_PATH = /(?:\/Users\/[^\/\s"]+|\/home\/[^\/\s"]+|~)\/code\/([A-Za-z0-9_.]+(?:-[A-Za-z0-9_.]+)*?)(?:-[A-Za-z]+-\d+[^\/\s"]*)?\//g;
// The repo most of a run's paths were in, when it is clearly one.
function repoOf(counts) {
  let total = 0, best = null;
  for (const [repo, n] of counts) {
    total += n;
    if (!best || n > counts.get(best)) best = repo;
  }
  return best && counts.get(best) / total >= 0.6 ? best : null;
}
const ws = notesgraph.workspaceId;
const api = '/api/registry/workspaces/' + ws;

const short = (text, n = 160) => {
  const flat = String(text).split(/\s+/).filter(Boolean).join(' ');
  return flat.length <= n ? flat : flat.slice(0, n - 1) + '…';
};
// A failing command kept as an example can carry a credential (a curl with
// an Authorization header, a password=...). Blanked before it is cut short,
// so a token cut in half doesn't slip past.
const SECRETS = ${secretRedactionsCode()};
const redact = text => {
  let out = String(text);
  for (const [pattern, replacement] of SECRETS) out = out.replace(pattern, replacement);
  return out;
};
// A string, number or boolean field of a tool input logged as JSON. Read's
// offset and limit are numbers.
const field = (input, name) => {
  const m = new RegExp('"' + name + '":(?:"((?:[^"\\\\]|\\\\.)*)"|(-?\\d+(?:\\.\\d+)?|true|false))').exec(input);
  return m ? (m[1] !== undefined ? m[1] : m[2]) : null;
};
function signature(text) {
  const lines = String(text)
    .replace(/<\/?tool_use_error>/g, '')
    .split(/\r?\n/)
    .map(l => l.trim())
    // npx prints "npm warn Unknown project config ..." ahead of the real error
    .filter(l => l && !/^Exit code \d+$/.test(l) && !/^npm warn /i.test(l));
  if (!lines.length) return '';
  let line = lines[0].startsWith('Traceback') ? lines[lines.length - 1] : lines[0];
  line = line.replace(/(['"]).*?\1/g, '<q>');
  line = line.replace(/(?:~|\.{0,2})?\/[\w.\-\/@]+/g, '<path>');
  line = line.replace(/\b[0-9a-f]{7,}\b/g, '<id>');
  line = line.replace(/^Exit code \d+\s*/i, '');
  line = line.replace(/\d+/g, '<n>');
  return line.slice(0, 140);
}
const words = text => new Set((String(text).toLowerCase().match(/[a-z0-9]+/g) || []).filter(w => w.length > 2));
const similar = (a, b) => {
  if (!a.size || !b.size) return false;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both) >= 0.7;
};

// Milliseconds the spans cover together, so parallel calls count once.
function covered(spans) {
  let total = 0, until = -Infinity;
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }
  return total;
}
const span = (from, to) => (from && to ? [from, Math.min(Math.max(from, to), from + MAX_LOST_MS)] : null);
const spent = ms => {
  const min = Math.round(ms / 60000);
  if (ms < 60000) return Math.round(ms / 1000) + ' s';
  return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h ' + (min % 60) + ' min';
};

// Transcript lines as the runner writes them: "[stamp] → Tool  {json}",
// "[stamp]   ✗ error" / "  ← result", "? asking you: … (answer in NotesGraph)",
// a subagent's lines prefixed "    ↳ ".
function scan(run) {
  const queues = { main: [], sub: [] };
  // Calls with a result, until the next step of their stream ends their time.
  const settled = { main: [], sub: [] };
  const step = (stream, at) => {
    for (const c of settled[stream]) c.end = at;
    settled[stream] = [];
  };
  const errors = [];
  const questions = (run.questions || [])
    .filter(q => q.kind === 'question')
    .map(q => ({ text: q.text, span: span(q.createdAt * 1000, q.answeredAt * 1000) }));
  // Failures of one exact call since anything last changed, and each call's
  // longest such row.
  let failing = new Map();
  const rows = new Map();
  const again = new Map();
  const current = new Map();
  const peak = new Map();
  const repos = new Map();
  let untrusted = false;
  const infra = [];
  for (const raw of (run.log || '').split('\n')) {
    const unstamped = raw.replace(/^\[[^\]]*\]\s?/, '');
    const stamp = /^\[(\d{4}-[^\]]*)\]/.exec(raw);
    const at = stamp ? Date.parse(stamp[1]) || null : null;
    const sub = /^\s*↳\s?/.test(unstamped);
    const stream = sub ? 'sub' : 'main';
    const line = unstamped.replace(/^\s*↳\s?/, '');
    const pending = queues[stream];
    if (/^(?:→|\?\s+asking you:|⏸|▶)/.test(line)) step(stream, at);
    const call = /^→\s+(\S+)\s*(.*)$/.exec(line);
    if (call) {
      const [, tool, input] = call;
      const c = { tool, input, at, end: null };
      pending.push(c);
      if (UNTRUSTED.test(tool)) untrusted = true;
      for (const m of input.matchAll(REPO_PATH)) repos.set(m[1], (repos.get(m[1]) || 0) + 1);
      const target = READ_TOOLS[tool] ? field(input, READ_TOOLS[tool]) : null;
      // The runner cuts a logged input at 160 characters. Past a long path
      // that drops offset and limit, so a cut read can't be told apart from
      // the other parts of its file and isn't counted.
      if (target && input.endsWith('…')) continue;
      if (target) {
        const key = tool + '\t' + target + '\t' + READ_PARTS.map(f => field(input, f) || '').join('\0');
        const n = (current.get(key) || 0) + 1;
        current.set(key, n);
        peak.set(key, Math.max(peak.get(key) || 0, n));
        if (n > 1) {
          const read = tool + '\t' + target;
          again.set(read, [...(again.get(read) || []), c]);
        }
        continue;
      }
      const written = WRITE_TOOLS[tool] ? field(input, WRITE_TOOLS[tool]) : null;
      if (written) {
        for (const key of current.keys()) if (key.split('\t')[1] === written) current.set(key, 0);
      } else if (tool === 'Bash') {
        const command = field(input, 'command') || '';
        for (const key of current.keys()) {
          const t = key.split('\t')[1];
          const base = t.split('/').pop() || t;
          if (command.includes(t) || command.split(/\s+/).includes(base)) current.set(key, 0);
        }
      }
      continue;
    }
    const result = /^\s*(✗|←)\s?(.*)$/.exec(line);
    if (result) {
      const c = pending.shift();
      if (!c) continue;
      c.end = at;
      settled[stream].push(c);
      const key = c.tool + '\t' + c.input;
      if (result[1] === '←') {
        if (LOOKS_ONLY.test(c.tool)) failing.delete(key); else failing = new Map();
        continue;
      }
      // conversationLog puts the rest of the error after a tab
      const said = result[2].split('\t')[0];
      const cause = infraCause(said);
      if (cause) {
        infra.push(cause);
        continue;
      }
      const sig = signature(said);
      if (!sig) continue;
      const error = { tool: c.tool, sig, call: c, invented: inventedName(result[2]), example: short(redact(field(c.input, 'command') || c.input), 120) };
      errors.push(error);
      // A cut input can't be told apart from another with the same start.
      if (/…$|chars truncated\]/.test(c.input)) continue;
      const row = [...(failing.get(key) || []), error];
      failing.set(key, row);
      if (row.length > (rows.get(key) || []).length) rows.set(key, row);
      continue;
    }
    const q = /^\?\s+asking you:\s*(.*?)\s*\(answer in NotesGraph\)\s*$/.exec(line);
    if (q && q[1]) {
      questions.push({ text: q[1], span: null });
      failing = new Map();
    }
  }
  const reads = new Map();
  for (const [key, n] of peak) {
    const [tool, target] = key.split('\t');
    const k = tool + '\t' + target;
    reads.set(k, Math.max(reads.get(k) || 0, n));
  }
  const failure = run.status === 'error' && run.error ? String(run.error) : null;
  const stopped = failure && infraCause(failure);
  return {
    id: run.id, title: (run.title || '').trim() || run.id.slice(0, 8), untrusted, errors, rows, reads, again, questions, repo: repoOf(repos), infra,
    agent: run.kind === 'conversation' ? null : run.agentName || '',
    stopped,
    failure: failure && !stopped ? { sig: signature(redact(failure)), example: short(redact(failure)), span: span((run.startedAt || run.createdAt) * 1000, run.finishedAt * 1000) } : null,
  };
}

function detect(scans) {
  const findings = [];
  const runOf = new Map(scans.map(s => [s.id, { id: s.id, title: s.title }]));
  const untrusted = new Set(scans.filter(s => s.untrusted).map(s => s.id));
  const anyUntrusted = ids => ids.some(id => untrusted.has(id));
  const runs = ids => [...ids].sort().map(id => runOf.get(id));
  const bySig = new Map();
  const stuck = new Map();
  // The time each finding cost: spans per run, since runs overlap.
  const lose = (f, id, spans) => {
    const timed = spans.filter(Boolean);
    if (timed.length) f.lost.set(id, [...(f.lost.get(id) || []), ...timed]);
  };
  const took = error => span(error.call.at, error.call.end);
  const invented = new Map();
  for (const s of scans) {
    for (const error of s.errors) {
      if (!error.invented) continue;
      const key = error.tool + '\t' + error.invented;
      invented.set(key, [...(invented.get(key) || []), { id: s.id, error }]);
    }
  }
  // An invented name is reported as that, not again by the error it raised.
  const reported = new Set();
  for (const [key, seen] of invented) {
    if (seen.length < INVENTED_MIN) continue;
    const [tool, name] = key.split('\t');
    const ids = new Set(seen.map(x => x.id));
    const f = { kind: 'invented api', key, name, tool, summary: tool + ' was given ' + name + ', which does not exist, ' + seen.length + ' times in ' + (ids.size === 1 ? 'one run' : ids.size + ' runs'), count: seen.length, runs: runs(ids), examples: [...new Set(seen.map(x => x.error.example))].slice(0, 3), untrusted: anyUntrusted([...ids]), lost: new Map() };
    for (const { id, error } of seen) {
      reported.add(error);
      lose(f, id, [took(error)]);
    }
    findings.push(f);
  }
  const add = (e, ex) => { if (e.examples.length < 3 && !e.examples.includes(ex)) e.examples.push(ex); };
  for (const s of scans) {
    const perRun = new Map();
    for (const error of s.errors) {
      if (reported.has(error)) continue;
      const { tool, sig, example } = error;
      const key = tool + '\t' + sig;
      perRun.set(key, [...(perRun.get(key) || []), error]);
      const e = bySig.get(key) || { runs: new Set(), count: 0, examples: [], lost: new Map() };
      e.runs.add(s.id); e.count++; add(e, example); lose(e, s.id, [took(error)]); bySig.set(key, e);
    }
    for (const [key, errors] of perRun) {
      if (errors.length < STUCK_MIN) continue;
      const e = stuck.get(key) || { runs: new Set(), peak: 0, examples: [], lost: new Map() };
      e.runs.add(s.id); e.peak = Math.max(e.peak, errors.length);
      for (const error of errors) add(e, error.example);
      lose(e, s.id, errors.map(took));
      stuck.set(key, e);
    }
    for (const [key, n] of s.reads) {
      if (n < REREAD_MIN) continue;
      const [tool, target] = key.split('\t');
      const f = { lost: new Map() };
      lose(f, s.id, (s.again.get(key) || []).map(c => span(c.at, c.end)));
      findings.push({ ...f, kind: 'reread', key, name: target, summary: short(target, 100) + ' read ' + n + ' times in one run (' + tool + '), no write in between', count: n, runs: runs([s.id]), examples: [], untrusted: untrusted.has(s.id) });
    }
  }
  for (const [key, e] of stuck) {
    const [tool, sig] = key.split('\t');
    // One stuck run among many that hit the error must not hide the many.
    const every = bySig.get(key);
    const wide = every.runs.size >= RECURRING_MIN_RUNS && every.runs.size > e.runs.size;
    const { runs: ids, lost } = wide ? every : e;
    const where = (e.runs.size === 1 ? 'one run' : e.runs.size + ' runs') + (wide ? ', and at least once in ' + ids.size + ' runs,' : '');
    findings.push({ kind: 'stuck', key, says: sig, summary: tool + ' failed ' + STUCK_MIN + '+ times (up to ' + e.peak + ') in ' + where + ' with: ' + sig, count: e.peak, lost, runs: runs(ids), examples: e.examples, untrusted: anyUntrusted([...ids]) });
  }
  for (const [key, e] of bySig) {
    if (stuck.has(key) || e.runs.size < RECURRING_MIN_RUNS) continue;
    const [tool, sig] = key.split('\t');
    findings.push({ kind: 'recurring error', key, says: sig, summary: tool + ' failed in ' + e.runs.size + ' runs with: ' + sig, count: e.count, lost: e.lost, runs: runs(e.runs), examples: e.examples, untrusted: anyUntrusted([...e.runs]) });
  }
  // The same call failing over and over, unless a stuck or invented api
  // finding already has it.
  const repeated = new Map();
  for (const s of scans) {
    for (const [key, row] of s.rows) {
      const own = row.filter(error => !reported.has(error) && !stuck.has(error.tool + '\t' + error.sig));
      if (own.length < REPEATED_MIN) continue;
      const e = repeated.get(key) || { row, runs: new Set(), count: 0, lost: new Map() };
      e.runs.add(s.id); e.count += row.length;
      lose(e, s.id, row.slice(1).map(took));
      repeated.set(key, e);
    }
  }
  for (const [key, { row, runs: ids, count, lost }] of repeated) {
    findings.push({ kind: 'repeated failure', key, says: row[0].sig, summary: 'The same ' + row[0].tool + ' call failed ' + count + ' times in ' + (ids.size === 1 ? 'one run' : ids.size + ' runs') + ', nothing changed in between, with: ' + row[0].sig, count, lost, runs: runs(ids), examples: [row[0].example], untrusted: anyUntrusted([...ids]) });
  }
  const groups = [];
  for (const s of scans) {
    for (const { text, span: wait } of s.questions) {
      const w = words(text);
      let g = groups.find(g => similar(g.words, w));
      if (!g) groups.push((g = { words: w, question: text, runs: new Set(), lost: new Map() }));
      g.runs.add(s.id);
      lose(g, s.id, [wait]);
    }
  }
  for (const g of groups) {
    if (g.runs.size < QUESTION_MIN_RUNS) continue;
    findings.push({ kind: 'repeated question', key: [...g.words].sort().join(' '), says: g.question, summary: 'Asked the user in ' + g.runs.size + ' runs: ' + short(g.question), count: g.runs.size, lost: g.lost, runs: runs(g.runs), examples: [], untrusted: anyUntrusted([...g.runs]) });
  }
  const failed = new Map();
  for (const s of scans) {
    if (s.failure && s.failure.sig) failed.set(s.failure.sig, [...(failed.get(s.failure.sig) || []), s]);
  }
  for (const [sig, hit] of failed) {
    if (hit.length < FAILED_RUNS_MIN) continue;
    const agents = new Set(hit.map(s => s.agent));
    const of = scans.filter(s => agents.has(s.agent) && !s.stopped).length;
    if (hit.length / of < FAILED_RUNS_MIN_RATE) continue;
    const ids = hit.map(s => s.id);
    const f = { kind: 'failed runs', key: sig, says: sig, summary: hit.length + ' of ' + of + ' runs of ' + (agents.size === 1 ? 'one agent' : agents.size + ' agents') + ' ended with: ' + sig, count: hit.length, lost: new Map(), runs: runs(ids), examples: [...new Set(hit.map(s => s.failure.example))].slice(0, 3), untrusted: anyUntrusted(ids) };
    for (const s of hit) lose(f, s.id, [s.failure.span]);
    findings.push(f);
  }
  // One repo for a finding only when every run of it that worked in a repo
  // worked in the same one.
  const repoOfRun = new Map(scans.map(s => [s.id, s.repo]));
  for (const f of findings) {
    const seen = new Set(f.runs.map(r => repoOfRun.get(r.id)).filter(Boolean));
    f.repo = seen.size === 1 ? [...seen][0] : null;
    f.repos = [...seen].sort();
    f.confidence = confidence(f.runs.length);
    f.timedRuns = f.lost.size;
    // -1: not measured, after everything that was
    f.lostMs = f.timedRuns ? [...f.lost.values()].reduce((sum, spans) => sum + covered(spans), 0) : -1;
  }
  findings.sort((a, b) => b.lostMs - a.lostMs || b.runs.length - a.runs.length || b.count - a.count);
  return findings;
}

// A stable id per finding, so a ticked box survives the nightly rewrite and a
// rule or task can name it. From what failed, not from the summary, whose
// counts change from night to night.
async function findingId(kind, key) {
  const data = new TextEncoder().encode(kind + '\0' + key);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return 'F-' + [...new Uint8Array(digest)].slice(0, 3).map(b => b.toString(16).padStart(2, '0')).join('');
}
const BT = String.fromCharCode(96);
const md = text => String(text).replace(/[\\\u0060*_\[\]<>]/g, c => '\\' + c);

const notes = '/api/notes/workspaces/' + ws;
// The note with exactly this title, as { docId, markdown }, or null.
async function noteTitled(title) {
  const { docs } = await notesgraph.fetch(notes + '/docs?q=' + encodeURIComponent(title) + '&limit=20');
  const doc = docs.find(d => d.title.trim().toLowerCase() === title.toLowerCase());
  return doc ? noteById(doc.docId) : null;
}
async function noteById(docId) {
  const { title, markdown } = await notesgraph.fetch(notes + '/docs/' + encodeURIComponent(docId) + '/markdown');
  return { docId, title, markdown: String(markdown || '') };
}

// A task that is over, whether or not its box is ticked.
const OVER = /^(?:DONE|MERGED|DEPLOYED|CANCELLED|CANCELED)\b/;
// Every line a finding may already be written in: rules, lessons, open tasks.
async function writtenLines() {
  const lines = [];
  const take = (where, markdown, pattern) => {
    for (const line of markdown.split(/\r?\n/)) {
      const m = pattern.exec(line);
      if (m && m[1] && !OVER.test(m[1])) lines.push({ where, text: m[1].replace(/\\(?=[^\w\s])/g, '') });
    }
  };
  // One note that can't be read costs its lines, not the night's findings.
  const attempt = async (what, read) => {
    try { await read(); } catch (error) { console.log('could not check ' + what + ' for what is already written: ' + error.message); }
  };
  const bullet = /^\s*[*-] (.*)$/;
  await attempt('Agent rules', async () => {
    const note = await noteTitled('Agent rules');
    if (note) take('Agent rules', note.markdown, bullet);
  });
  await attempt('Agent lessons', async () => {
    const index = await noteTitled('Agent lessons');
    if (!index) return;
    const ids = new Set([...index.markdown.matchAll(/\/workspace\/[\w-]+\/([\w-]+)/g)].map(m => m[1]));
    for (const id of ids) {
      await attempt('lesson note ' + id, async () => {
        const note = await noteById(id);
        take('Agent lessons: ' + (note.title || id), note.markdown, bullet);
      });
    }
  });
  for (let ago = 0; ago < TASK_DAYS; ago++) {
    const date = new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
    await attempt('the tasks of ' + date, async () => {
      const { markdown } = await notesgraph.fetch(notes + '/journal?date=' + date);
      take('an open task of ' + date, String(markdown || ''), /^\s*[*-] \[ \] (?:\[.\] )?(.*)$/);
    });
  }
  return lines;
}
// Words most errors share, which say nothing about which one it is.
const COMMON = new Set('the and for was with from that this has have been not does did can could error errors failed failure fail file files path directory such exist exists found command exit code unknown invalid line call called run runs tool use before first'.split(' '));
const telling = text => [...words(text.replace(/<(?:q|path|id|n)>/g, ' '))].filter(w => !COMMON.has(w));
const escaped = text => text.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
const names = (text, name) => new RegExp('(?<![\\w-])' + escaped(name) + '(?![\\w-])').test(text);
// The line that already has this finding: by its id, by the name it is about,
// by quoting three or more words of the error in a row, or by one sentence
// holding at least three quarters of the error's words.
function writtenIn(f, lines) {
  const wanted = f.says ? telling(f.says) : [];
  return lines.find(({ text }) => {
    if (text.includes(f.id)) return true;
    if (f.name) {
      // An ordinary word ("lines") is the same name only beside its tool.
      const plain = /^[a-z]+$/.test(f.name) && f.tool;
      return names(text, f.name) && (!plain || names(text, f.tool.split('__').pop()));
    }
    for (const [, quote] of text.matchAll(/["“]([^"“”]+)["”]/g)) {
      if (quote.trim().split(/\s+/).length >= 3 && f.says.toLowerCase().includes(quote.trim().toLowerCase())) return true;
    }
    if (wanted.length < 3) return false;
    return text.split(/(?<=[.!?;])\s/).some(sentence => {
      const has = words(sentence);
      return wanted.filter(w => has.has(w)).length / wanted.length >= 0.75;
    });
  });
}

const since = new Date(Date.now() - DAYS * 86400000).toISOString();
// A page at a time, newest first. Each page starts at the last run of the one
// before, so runs queued in the same moment are not missed.
const PAGE = 200;
const jobs = new Map();
for (let until = ''; ; ) {
  const { jobs: page } = await notesgraph.fetch(api + '/jobs?kind=agent&since=' + since + until + '&limit=' + PAGE);
  const before = jobs.size;
  for (const j of page) jobs.set(j.id, j);
  if (page.length < PAGE || jobs.size === before) break;
  until = '&createdUntil=' + new Date(page[page.length - 1].createdAt * 1000).toISOString();
}
// Health checks and other plain commands have no agent to learn from, and
// outnumber the runs that do.
const finished = [...jobs.values()].filter(j => j.model !== 'command' && (j.status === 'done' || j.status === 'error' || j.status === 'cancelled'));
console.log(finished.length + ' runs since ' + since.slice(0, 10));
const scans = [];
for (const j of finished) {
  const { job } = await notesgraph.fetch(api + '/jobs/' + encodeURIComponent(j.id) + '?logFrom=0');
  scans.push(scan(job));
}

// Claude Code conversations wf publishes as notes, titled
// "2026-10-21 TASK-13 · 9eb740b0": each tool call and result is rewritten
// as the runner's log lines and counted the same way. A result failed when
// it starts with a nonzero exit code or is a tool_use_error.
const CONVERSATION_TITLE = /^(\d{4}-\d{2}-\d{2}) .* · [0-9a-f]{8}$/;
const SECTION = /^### Tool (?:call: \u0060([^\u0060]+)\u0060|result)[ \t]*\n+\u0060\u0060\u0060[^\n]*\n([\s\S]*?)\n\u0060\u0060\u0060/gm;
function conversationLog(markdown) {
  const out = [];
  for (const m of String(markdown).matchAll(SECTION)) {
    const text = m[2].trim();
    if (m[1]) {
      let input = text.split(/\s+/).join(' ');
      try { input = JSON.stringify(JSON.parse(text)); } catch {}
      out.push('→ ' + m[1] + '  ' + input);
      continue;
    }
    if (!/^Exit code [1-9]\d*\b/.test(text) && !text.includes('<tool_use_error>')) {
      out.push('  ← ok');
      continue;
    }
    const errorLines = text
      .replace(/<\/?tool_use_error>/g, '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !/^Exit code \d+$/.test(l) && !/^npm warn /i.test(l) && !/^… \[\d+ chars truncated\]$/.test(l));
    const first = errorLines[0] || 'failed';
    // The error's start after a tab, as long as a run's log keeps it, for
    // inventedName.
    out.push('  ✗ ' + (first.startsWith('Traceback') ? errorLines[errorLines.length - 1] : first).replace(/\t/g, ' ') + '\t' + errorLines.join(' ').replace(/\t/g, ' ').slice(0, 400));
  }
  return out.join('\n');
}
const sinceDay = since.slice(0, 10);
const listed = await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs?q=&limit=1000');
const conversations = listed.docs.filter(d => {
  const m = CONVERSATION_TITLE.exec(d.title.trim());
  return m && m[1] >= sinceDay;
});
console.log(conversations.length + ' conversations since ' + sinceDay);
for (const c of conversations) {
  const { markdown } = await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(c.docId) + '/markdown');
  scans.push(scan({ id: c.docId, kind: 'conversation', title: c.title.trim(), questions: [], log: conversationLog(markdown) }));
}
const seen = finished.length + ' runs and ' + conversations.length + ' conversations';

// "3 runs (2 no API credit, 1 network)", most first.
const tally = (causes, what) => {
  const counts = new Map();
  for (const c of causes) counts.set(c, (counts.get(c) || 0) + 1);
  return causes.length + ' ' + what + (causes.length ? ' (' + [...counts].sort((a, b) => b[1] - a[1]).map(([c, n]) => n + ' ' + c).join(', ') + ')' : '');
};
const stopped = scans.map(s => s.stopped).filter(Boolean);
const infraCalls = scans.flatMap(s => s.infra);
const setAside = stopped.length || infraCalls.length ? 'Infrastructure failures set aside before counting: ' + tally(stopped, 'failed runs') + ' and ' + tally(infraCalls, 'failed calls') + '.' : '';
if (setAside) console.log(setAside);

const all = [];
const known = [];
const found = detect(scans);
const written = found.length ? await writtenLines() : [];
for (const f of found) {
  f.id = await findingId(f.kind, f.key);
  f.written = writtenIn(f, written);
  (f.written ? known : all).push(f);
}
const findings = all.slice(0, MAX_FINDINGS);
for (const f of findings) console.log(f.id + ' ' + f.kind + ': ' + f.summary);
for (const f of known) console.log(f.id + ' ' + f.kind + ', already in ' + f.written.where + ': ' + f.summary);

const existing = await noteTitled(NOTE_TITLE);
if (!existing && found.length === 0) {
  console.log('no repeated mistakes in ' + seen + '; no note to write');
  return { runs: finished.length, conversations: conversations.length, findings: [] };
}
const kept = new Set();
if (existing) {
  for (const m of existing.markdown.matchAll(/^- \[x\] \u0060(F-[0-9a-f]{6})\u0060/gim)) kept.add(m[1]);
  // Ticks from before ids left the counts out.
  for (const f of findings) if (kept.has(await findingId(f.kind, f.summary))) kept.add(f.id);
}
const lines = [
  'Patterns counted over the agent runs and Claude Code conversations of the last ' + DAYS + ' days (' + seen + ' scanned on ' + new Date().toISOString().slice(0, 10) + '), no model. Nothing here is applied: each is a proposal for the "Agent rules" note, a skill or Agent memory. Sorted by the time each cost, most first. Confidence grows with the runs a finding was seen in, from 0.3 for one run to 0.9 for five or more. Tick one once you have acted on it; it stays ticked on later nights. Put its F- id in the rule, lesson or task you write for it, and it is not filed again.',
  ...(setAside ? ['', setAside] : []),
  '',
  '## Findings',
];
if (findings.length === 0) lines.push('', known.length ? 'No new repeated mistakes found.' : 'No repeated mistakes found.');
if (all.length > findings.length) lines.push('', 'The top ' + findings.length + ' of ' + all.length + '; the rest are left out.');
for (const f of findings) {
  lines.push('', '- ' + (kept.has(f.id) ? '[x]' : '[ ]') + ' ' + BT + f.id + BT + ' **' + f.kind + '**: ' + md(f.summary) + (f.repo ? ' #repo:' + f.repo : ''), '  - seen in: ' + f.runs.map(r => md(r.title)).join(', '));
  for (const ex of f.examples) lines.push('  - e.g. ' + BT + ex + BT);
  lines.push('  - time lost: ' + (f.timedRuns === 0 ? 'not measured (no start and end time on record)' : spent(f.lostMs) + (f.timedRuns < f.runs.length ? ' in ' + f.timedRuns + ' of ' + f.runs.length + ' runs, the rest not measured' : '')));
  lines.push('  - confidence ' + f.confidence + ' (' + f.runs.length + (f.runs.length === 1 ? ' run' : ' runs') + ')');
  lines.push('  - next time: ' + NEXT_TIME[f.kind]);
  if (f.repos.length >= 2) lines.push('  - in ' + f.repos.length + ' repos (' + f.repos.map(md).join(', ') + '): a rule for every repo, not for one of them');
  if (f.untrusted) lines.push('  - review closely: a run behind this read web content');
}
if (known.length) {
  lines.push('', '## Already written down', '', 'Still happening, and not filed again. If one keeps coming back, its rule is not working or its task is waiting.', '');
  for (const f of known.slice(0, MAX_FINDINGS)) lines.push('- ' + BT + f.id + BT + ' **' + f.kind + '**: ' + md(f.summary) + ' (in ' + md(f.written.where) + ': ' + md(short(f.written.text, 100)) + ')');
  if (known.length > MAX_FINDINGS) lines.push('', 'The top ' + MAX_FINDINGS + ' of ' + known.length + '; the rest are left out.');
}
const markdown = lines.join('\n');
let docId = existing && existing.docId;
if (docId) {
  await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs/' + encodeURIComponent(docId), { method: 'PUT', body: { markdown } });
} else {
  const created = await notesgraph.fetch('/api/notes/workspaces/' + ws + '/docs', { method: 'POST', body: { title: NOTE_TITLE, markdown, folder: FOLDER } });
  docId = created.docId;
}
console.log(findings.length + ' findings' + (known.length ? ', ' + known.length + ' already written down' : '') + '; "' + NOTE_TITLE + '" is up to date (' + docId + ')');
return { runs: finished.length, conversations: conversations.length, findings: findings.map(f => f.id + ' ' + f.summary), docId };
`;

/**
 * The router audit (plugins/registry/model-router-audit.ts) as a note a week:
 * dated, so each week's numbers stay to compare the next with, and what was
 * ticked in one isn't lost.
 */
export const ROUTER_AUDIT_TEMPLATE = String.raw`const DAYS = 28;
const FOLDER = ['ai', 'proposals'];
const title = 'Model router audit ' + new Date().toISOString().slice(0, 10);
const ws = encodeURIComponent(notesgraph.workspaceId);
const notes = '/api/notes/workspaces/' + ws + '/docs';

const { audit, markdown } = await notesgraph.fetch('/api/registry/workspaces/' + ws + '/router-audit?days=' + DAYS);
const proposals = audit.routes.length + audit.words.filter(w => w.verdict === 'drop').length;
console.log(audit.judged + ' of ' + audit.runs + ' runs count; ' + proposals + ' proposals');
if (!audit.judged) return { judged: 0, proposals: 0 };

// A second run on one day replaces that day's note.
const { docs } = await notesgraph.fetch(notes + '?q=' + encodeURIComponent(title) + '&limit=20');
const existing = docs.find(d => d.title.trim() === title);
let docId = existing && existing.docId;
if (docId) {
  await notesgraph.fetch(notes + '/' + encodeURIComponent(docId), { method: 'PUT', body: { markdown } });
} else {
  const created = await notesgraph.fetch(notes, { method: 'POST', body: { title, markdown, folder: FOLDER } });
  docId = created.docId;
}
console.log('"' + title + '" written (' + docId + ')');
return { judged: audit.judged, proposals, docId };
`;

export const NIGHTLY_TEMPLATES = [
  {
    id: 'title-untitled-notes',
    name: 'Title untitled notes nightly',
    description:
      'Every night at 3am, propose a title for each untitled note from the first sentence of its body, and the trash for the ones with no body either. You approve them on the Agents page.',
    triggers: [{ type: 'cron', expr: '0 3 * * *' }],
    code: TITLE_UNTITLED_NOTES_TEMPLATE,
    timeoutSeconds: 10 * 60,
  },
  {
    id: 'learn-from-runs',
    name: 'Learn from agent runs and conversations nightly',
    description:
      'Every night at 4am, count repeated mistakes over the last 14 days of agent runs and Claude Code conversations and keep the "Proposed harness changes" note current, the ones that cost the most time first. Proposals only.',
    triggers: [{ type: 'cron', expr: '0 4 * * *' }],
    code: LEARN_FROM_RUNS_TEMPLATE,
    timeoutSeconds: 10 * 60,
  },
  {
    id: 'model-router-audit',
    name: 'Audit the model router weekly',
    description:
      'Every Monday at 5am, compare the model and effort the router chose for the last 28 days of agent runs with their cost, turns, success and retries, and write a dated note of proposed changes to its defaults and word lists. Proposals only.',
    triggers: [{ type: 'cron', expr: '0 5 * * 1' }],
    code: ROUTER_AUDIT_TEMPLATE,
    timeoutSeconds: 10 * 60,
  },
];
