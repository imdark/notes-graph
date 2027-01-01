/**
 * Runs an automation's code: the body of an async function, given `input`
 * (what triggered it), `secrets` (the workspace secrets it names), `console`,
 * `fetch` and, when the run carries an identity, `notesgraph`: the workspace
 * API as the automation's creator (see docs/reference/automations.md). What
 * it returns is the run's output.
 *
 * The code runs in a worker thread, inside a `vm` context. The worker is what
 * makes a run stoppable: a timeout or a cancel terminates it, however busy
 * the code is, and a crash or runaway memory takes down only the worker. The
 * `vm` context keeps the runner's own globals (process, require) out of the
 * code's scope. It is not a security boundary: code that sets out to can
 * reach the worker's realm, so only workspace admins may write automations,
 * and only devices that allow agent runs take them.
 */
import { Worker } from 'node:worker_threads';

export interface CodeJob {
  code: string;
  input?: unknown;
  secrets?: Record<string, string>;
  timeoutSeconds?: number;
  /**
   * The run's identity on its NotesGraph server, for the sandbox's
   * `notesgraph` helper. Absent for a run with no creator to act as.
   */
  notesgraph?: NotesGraphIdentity;
}

export interface NotesGraphIdentity {
  /** The server's base url, as this runner reaches it. */
  url: string;
  workspaceId: string;
  /** A token for the automation's creator, good for the run's duration. */
  token: string;
  /**
   * This run, named as the caller when its code starts another automation
   * (`notesgraph.automations`), so the server can refuse a cycle.
   */
  automationId?: string;
  runId?: string;
  /**
   * The registry job this run is, which `notesgraph.ask` and `approve` put
   * their question on, so it reaches the person through Needs you and a push.
   */
  jobId?: string;
  /** The claim this run holds on that job, sent with each question. */
  claim?: number;
}

/** How often `notesgraph.automations.wait` looks at a called run, at first and at most. */
const CALL_POLL_MS = 1000;
const CALL_POLL_MAX_MS = 5000;
/** How often `notesgraph.ask` looks for an answer, at first and at most. */
const ASK_POLL_MS = 1000;
const ASK_POLL_MAX_MS = 3000;

export interface CodeRunOptions {
  /** Each console line as the code writes it. */
  say?: (line: string) => void;
  signal?: AbortSignal;
  /** Heap the worker may use, in MB. */
  memoryMb?: number;
}

export class CodeFailed extends Error {}
export class CodeTimedOut extends CodeFailed {}
export class CodeCancelled extends CodeFailed {}

const DEFAULT_TIMEOUT_SECONDS = 60;
const DEFAULT_MEMORY_MB = 256;
/** Most of one console line kept. */
const LINE_CHARS = 10_000;

/**
 * The worker, as source: an eval worker needs no file on disk, so it works
 * the same from the TypeScript sources and from a bundle.
 */
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');
const { inspect } = require('node:util');

const LINE_CHARS = ${LINE_CHARS};
const show = value =>
  typeof value === 'string' ? value : inspect(value, { depth: 4, breakLength: 120 });
const logAt = level => (...args) => {
  const line = args.map(show).join(' ').slice(0, LINE_CHARS);
  parentPort.postMessage({ type: 'log', line: level ? level + ': ' + line : line });
};

const identity = workerData.notesgraph;

async function apiFetch(path, init = {}) {
  const body =
    init.body !== undefined &&
    init.body !== null &&
    typeof init.body !== 'string'
      ? JSON.stringify(init.body)
      : init.body;
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', 'Bearer ' + identity.token);
  if (body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const url = identity.url.replace(/\\/$/, '') + path;
  const response = await fetch(url, { ...init, body, headers });
  const text = await response.text();
  let parsed = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {}
  if (!response.ok) {
    const message =
      parsed && typeof parsed === 'object' && parsed.message
        ? parsed.message
        : text.slice(0, 200);
    const error = new Error(
      (init.method || 'GET') + ' ' + path + ': ' + response.status + ' ' + message
    );
    error.status = response.status;
    throw error;
  }
  return parsed;
}

// Other automations of the workspace, to call from this one.
const automationsPath = () =>
  '/api/workspaces/' + encodeURIComponent(identity.workspaceId) + '/automations';
const RUN_ENDED = ['succeeded', 'failed', 'timed_out', 'cancelled'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function listAutomations() {
  const { automations } = await apiFetch(automationsPath());
  return automations;
}

// An automation by id, or by its name when exactly one has it.
async function findAutomation(nameOrId) {
  const all = await listAutomations();
  const byId = all.find(a => a.id === nameOrId);
  if (byId) return byId;
  const named = all.filter(a => a.name === nameOrId);
  if (named.length === 1) return named[0];
  throw new Error(
    named.length
      ? named.length + ' automations are named "' + nameOrId + '": call one by id'
      : 'No automation "' + nameOrId + '" in this workspace'
  );
}

async function startAutomation(nameOrId, input, options = {}) {
  const automation = await findAutomation(nameOrId);
  const { run } = await apiFetch(
    automationsPath() + '/' + encodeURIComponent(automation.id) + '/run',
    {
      method: 'POST',
      body: {
        input: input === undefined ? null : input,
        ...(options.target ? { target: options.target } : {}),
        ...(identity.automationId && identity.runId
          ? { caller: { automationId: identity.automationId, runId: identity.runId } }
          : {}),
      },
    }
  );
  return { automationId: automation.id, runId: run.id, status: run.status };
}

// Wait for a called run to end: its output when it succeeded, else an Error
// carrying the run.
async function waitForRun(handle) {
  const path =
    automationsPath() + '/' + encodeURIComponent(handle.automationId) +
    '/runs/' + encodeURIComponent(handle.runId);
  let delay = ${CALL_POLL_MS};
  for (;;) {
    const { run } = await apiFetch(path);
    if (RUN_ENDED.includes(run.status)) {
      if (run.status === 'succeeded') return run.output;
      const error = new Error(
        'Called automation run ' + run.id + ' ' + run.status.replace('_', ' ') +
          (run.error ? ': ' + run.error : '')
      );
      error.run = run;
      throw error;
    }
    await sleep(delay);
    delay = Math.min(delay * 2, ${CALL_POLL_MAX_MS});
  }
}

// Ask the automation's creator something on this run's job, and wait for
// the answer: it shows under Needs you and goes to their phone. The wait
// counts against the run's time limit.
const questionsPath = () =>
  '/api/registry/workspaces/' + encodeURIComponent(identity.workspaceId) +
  '/jobs/' + encodeURIComponent(identity.jobId) + '/questions';

async function ask(text, options = {}) {
  if (!identity.jobId) throw new Error('This run has no job to ask on');
  const { question } = await apiFetch(questionsPath(), {
    method: 'POST',
    body: {
      kind: 'question',
      text: String(text),
      ...(options.detail ? { detail: String(options.detail) } : {}),
      ...(Array.isArray(options.options) ? { options: options.options.map(String) } : {}),
      ...(identity.claim === undefined ? {} : { claim: identity.claim }),
    },
  });
  let delay = ${ASK_POLL_MS};
  for (;;) {
    await sleep(delay);
    delay = Math.min(delay * 2, ${ASK_POLL_MAX_MS});
    const { question: now, jobStatus } = await apiFetch(
      questionsPath() + '/' + encodeURIComponent(question.id)
    );
    if (now.answeredAt) return now.answer ?? '';
    if (jobStatus !== 'running') {
      throw new Error('The run ended while waiting for an answer');
    }
  }
}

// Ask before doing something that sends, spends or deploys. True only when
// the answer is Approve; anything else (Deny, or a typed reply) is false.
async function approve(text, options = {}) {
  const answer = await ask(text, { detail: options.detail, options: ['Approve', 'Deny'] });
  const approved = String(answer).trim().toLowerCase() === 'approve';
  logAt('')((approved ? 'Approved: ' : 'Not approved (' + answer + '): ') + text);
  return approved;
}

const context = vm.createContext({
  console: {
    log: logAt(''),
    info: logAt(''),
    debug: logAt(''),
    warn: logAt('warn'),
    error: logAt('error'),
  },
  input: workerData.input,
  secrets: Object.freeze({ ...workerData.secrets }),
  // The workspace API as the automation's creator. \`fetch(path, init)\`
  // takes a path under the server (\`/api/workspaces/...\`), sends a JSON
  // body given an object, and returns the parsed JSON (or the text when the
  // reply is not JSON); it throws with the status and message on an error.
  // \`automations.run(nameOrId, input)\` calls another automation and waits
  // for its output; \`start\` only starts it, returning a handle to \`wait\` on.
  // \`ask(text, {options, detail})\` waits for the creator's answer;
  // \`approve(text, {detail})\` is true when they choose Approve.
  notesgraph: identity
    ? Object.freeze({
        url: identity.url,
        workspaceId: identity.workspaceId,
        fetch: apiFetch,
        ask,
        approve,
        automations: Object.freeze({
          list: listAutomations,
          start: startAutomation,
          wait: waitForRun,
          async run(nameOrId, input, options) {
            return waitForRun(await startAutomation(nameOrId, input, options));
          },
        }),
      })
    : undefined,
  fetch,
  Headers,
  Request,
  Response,
  URL,
  URLSearchParams,
  AbortController,
  TextEncoder,
  TextDecoder,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  structuredClone,
  atob,
  btoa,
  crypto,
});

(async () => {
  try {
    const run = vm.runInContext(
      '(async () => {\\n' + workerData.code + '\\n})',
      context,
      { filename: 'automation.js', lineOffset: -1 }
    );
    const value = await run();
    let output;
    try {
      output = value === undefined ? null : JSON.stringify(value);
    } catch (err) {
      throw new Error('the return value is not JSON: ' + err.message);
    }
    parentPort.postMessage({ type: 'done', output: output ?? null });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    parentPort.postMessage({
      type: 'error',
      message,
      stack: err && err.stack ? String(err.stack) : '',
    });
  }
})();
`;

/**
 * Run the code to its end. Resolves with its return value as JSON (null for
 * none); rejects with CodeTimedOut, CodeCancelled or CodeFailed.
 */
export function runCode(job: CodeJob, opts: CodeRunOptions = {}) {
  const timeoutSeconds = job.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
  const memoryMb = opts.memoryMb ?? DEFAULT_MEMORY_MB;
  return new Promise<string | null>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new CodeCancelled('Cancelled'));
      return;
    }
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        code: job.code,
        input: job.input ?? null,
        secrets: job.secrets ?? {},
        notesgraph: job.notesgraph ?? null,
      },
      // No env: secrets come in as `secrets`, nothing else of the runner's.
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: memoryMb },
      stdout: true,
      stderr: true,
    });
    let settled = false;
    const finish = (end: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      // Already settled either way; a failed terminate leaves nothing to do.
      worker.terminate().catch(() => {});
      end();
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new CodeTimedOut(`Timed out after ${timeoutSeconds}s`))
        ),
      timeoutSeconds * 1000
    );
    const onAbort = () => finish(() => reject(new CodeCancelled('Cancelled')));
    opts.signal?.addEventListener('abort', onAbort);

    worker.on('message', (message: WorkerMessage) => {
      if (message.type === 'log') opts.say?.(message.line);
      else if (message.type === 'done') finish(() => resolve(message.output));
      else if (message.type === 'error') {
        if (message.stack) opts.say?.(message.stack);
        finish(() => reject(new CodeFailed(message.message)));
      }
    });
    worker.on('error', err =>
      finish(() =>
        reject(
          new CodeFailed(
            /heap|memory/i.test(err.message)
              ? `Ran out of memory (${memoryMb} MB)`
              : err.message
          )
        )
      )
    );
    worker.on('exit', code =>
      finish(() =>
        reject(new CodeFailed(`The code's worker exited (code ${code})`))
      )
    );
  });
}

type WorkerMessage =
  | { type: 'log'; line: string }
  | { type: 'done'; output: string | null }
  | { type: 'error'; message: string; stack: string };
