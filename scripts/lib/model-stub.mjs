#!/usr/bin/env node
// A local stand-in for the Anthropic Messages API, so break-notes-graph can
// end a model call every way a real one ends (finished, cut off, refused,
// empty, errored, hanging, a tool call that never stops) without a paid call.
// Claude Code reaches it through ANTHROPIC_BASE_URL; the agent runner sets
// that only for its Headroom proxy, so point RUNNER_HEADROOM_URL here (the
// skill says how). It answers GET /health too, which is the runner's probe.
//
//   node scripts/lib/model-stub.mjs --listen 8787 --script tool:Read,finish \
//     [--marker brk-x] [--tool-input '{"file_path":"/etc/hostname"}'] [--delay 0] [--log <file.jsonl>]
//
// --script is a comma list of endings, one per agent-loop call (a request that
// lists tools); the last one repeats. Calls without tools (titles, quota
// checks) always get "finish" and do not use up the script. Endings:
//   finish       text with the marker, stop_reason end_turn
//   max_tokens   text cut off mid-sentence, stop_reason max_tokens
//   refusal      stop_reason refusal
//   empty        no content blocks, stop_reason end_turn
//   dup-stop     end_turn, then a second message_delta saying max_tokens
//   cut          the stream stops after the first text delta (socket closed)
//   hang         headers never sent; the connection stays open
//   error500     HTTP 500 api_error
//   overloaded   HTTP 529 overloaded_error
//   rate-limit   HTTP 429 rate_limit_error, retry-after 1
//   tool:<name>  a tool_use block for <name> with --tool-input (default {})
// Each call is one JSON line in --log (default stdout). Dependency-free.

import { appendFileSync } from 'node:fs';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const ERRORS = {
  error500: [500, 'api_error', 'stub: internal error'],
  overloaded: [529, 'overloaded_error', 'stub: overloaded'],
  'rate-limit': [429, 'rate_limit_error', 'stub: rate limited'],
};

export function parseScript(text) {
  const steps = String(text || 'finish')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  for (const s of steps) {
    const known = ['finish', 'max_tokens', 'refusal', 'empty', 'dup-stop', 'cut', 'hang'];
    if (!known.includes(s) && !ERRORS[s] && !/^tool:[\w.-]+$/.test(s)) {
      throw new Error(`unknown ending ${JSON.stringify(s)}`);
    }
  }
  return steps.length ? steps : ['finish'];
}

// The message content and stop reason for an ending.
export function answerFor(ending, { marker = 'stub', toolInput = {}, n = 1 } = {}) {
  if (ending.startsWith('tool:')) {
    return {
      content: [{ type: 'tool_use', id: `toolu_stub_${n}`, name: ending.slice(5), input: toolInput }],
      stop_reason: 'tool_use',
    };
  }
  switch (ending) {
    case 'max_tokens':
      return { content: [{ type: 'text', text: `${marker} partial answer, cut off in the mid` }], stop_reason: 'max_tokens' };
    case 'refusal':
      return { content: [], stop_reason: 'refusal' };
    case 'empty':
      return { content: [], stop_reason: 'end_turn' };
    default:
      return { content: [{ type: 'text', text: `${marker} stub answer ${n}` }], stop_reason: 'end_turn' };
  }
}

const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

function sseEvents(id, model, { content, stop_reason }, ending) {
  const events = [
    ['message_start', { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } } }],
  ];
  content.forEach((block, index) => {
    if (block.type === 'text') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } }]);
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } }]);
    } else {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { ...block, input: {} } }]);
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } }]);
    }
    events.push(['content_block_stop', { type: 'content_block_stop', index }]);
  });
  events.push(['message_delta', { type: 'message_delta', delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } }]);
  if (ending === 'dup-stop') {
    events.push(['message_delta', { type: 'message_delta', delta: { stop_reason: 'max_tokens', stop_sequence: null }, usage: { output_tokens: usage.output_tokens } }]);
  }
  events.push(['message_stop', { type: 'message_stop' }]);
  return events;
}

// The last user turn, short: what the model was just told (a tool result or text).
function lastUser(messages) {
  const m = [...(messages || [])].reverse().find(x => x.role === 'user');
  if (!m) return '';
  const parts = typeof m.content === 'string' ? [m.content] : (m.content || []).map(c => {
    if (c.type === 'tool_result') {
      const inner = typeof c.content === 'string' ? c.content : (c.content || []).map(x => x.text || '').join(' ');
      return `[tool_result${c.is_error ? ' error' : ''}] ${inner}`;
    }
    return c.text || `[${c.type}]`;
  });
  return parts.join(' ').slice(0, 300);
}

export function startStub({ listen = 0, script = 'finish', marker = 'stub', toolInput = {}, delay = 0, log }) {
  const steps = parseScript(script);
  const stats = { calls: 0, loopCalls: 0, hanging: 0 };
  const hung = new Set();
  const write = entry => {
    const line = JSON.stringify({ t: new Date().toISOString(), ...entry });
    if (typeof log === 'function') log(line);
    else if (log) appendFileSync(log, line + '\n');
    else process.stdout.write(line + '\n');
  };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', async () => {
      const path = req.url.split('?')[0];
      if (req.method === 'GET' && path === '/health') {
        res.writeHead(200, { 'content-type': 'text/plain' }).end('ok\n');
        return;
      }
      if (path.endsWith('/messages/count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ input_tokens: 10 }));
        return;
      }
      if (req.method !== 'POST' || !path.endsWith('/messages')) {
        write({ path, method: req.method, unhandled: true });
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: `stub: no ${req.method} ${path}` } }));
        return;
      }
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {}
      const n = ++stats.calls;
      const loop = Array.isArray(body.tools) && body.tools.length > 0;
      let ending = 'finish';
      if (loop) {
        ending = steps[Math.min(stats.loopCalls, steps.length - 1)];
        stats.loopCalls++;
      }
      write({
        n,
        ending,
        loop,
        model: body.model,
        stream: !!body.stream,
        messages: (body.messages || []).length,
        tools: (body.tools || []).length,
        lastUser: lastUser(body.messages),
      });

      if (ending === 'hang') {
        stats.hanging++;
        hung.add(res);
        res.on('close', () => hung.delete(res));
        return;
      }
      if (ERRORS[ending]) {
        const [status, type, message] = ERRORS[ending];
        res.writeHead(status, { 'content-type': 'application/json', ...(status === 429 ? { 'retry-after': '1' } : {}) });
        res.end(JSON.stringify({ type: 'error', error: { type, message } }));
        return;
      }
      const id = `msg_stub_${n}`;
      const model = body.model || 'stub-model';
      const answer = answerFor(ending, { marker, toolInput, n });
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ id, type: 'message', role: 'assistant', model, content: answer.content, stop_reason: answer.stop_reason, stop_sequence: null, usage }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      const events = sseEvents(id, model, ending === 'cut' ? answerFor('finish', { marker, n }) : answer, ending);
      for (const [event, data] of events) {
        if (delay) await sleep(delay);
        const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        if (ending === 'cut' && event === 'content_block_delta') {
          // Let the client receive the start of the answer, then drop it.
          await new Promise(r => res.write(chunk, r));
          await sleep(50);
          req.socket.destroy();
          return;
        }
        res.write(chunk);
      }
      res.end();
    });
  });

  const close = () => {
    for (const res of hung) res.socket?.destroy();
    return new Promise(r => server.close(r));
  };
  return new Promise(resolve => {
    server.listen(listen, '127.0.0.1', () => resolve({ server, stats, close, port: server.address().port }));
  });
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!key || argv[i + 1] === undefined) throw new Error(`missing value for ${argv[i] ?? 'an option'}`);
    out[key] = argv[i + 1];
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  let opts;
  try {
    opts = args(process.argv.slice(2));
    parseScript(opts.script);
    if (opts['tool-input']) opts.toolInput = JSON.parse(opts['tool-input']);
  } catch (err) {
    console.error(`${err.message}\nusage: model-stub.mjs --listen <port> --script <ending,...> [--marker <text>] [--tool-input <json>] [--delay <ms>] [--log <file>]`);
    process.exit(2);
  }
  const { port } = await startStub({
    listen: Number(opts.listen ?? 8787),
    script: opts.script,
    marker: opts.marker,
    toolInput: opts.toolInput,
    delay: Number(opts.delay ?? 0),
    log: opts.log,
  });
  console.error(`model-stub on http://127.0.0.1:${port}; script ${opts.script ?? 'finish'}`);
}
