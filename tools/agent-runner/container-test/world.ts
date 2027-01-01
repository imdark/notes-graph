/**
 * Everything outside the runner's container, for isolation.mjs: NotesGraph
 * with jobs to hand out, the Anthropic API (a model stub that makes a run call
 * the tool it is told to), and `outside.test`, a host no policy allows.
 * What a run managed to do shows in what its model is told: every tool result
 * is kept, and written with the rest to /out/state.json.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  request,
  type ServerResponse,
} from 'node:http';
import { createServer as createTlsServer } from 'node:https';

// @ts-expect-error a plain script, without types
import { startStub } from '../../../scripts/lib/model-stub.mjs';
import { FakeNotesGraph } from '../src/__tests__/fake-notesgraph';
import type { Job } from '../src/api';

const REAL_KEY = 'sk-ant-real-key';

const state = {
  ready: false,
  /** What each run's tools gave back, by the name in its instructions. */
  results: {} as Record<string, string[]>,
  /** Keys the API was called with. */
  keys: [] as string[],
  mcpCalls: 0,
  reports: [] as FakeNotesGraph['reports'],
};
const save = () => {
  writeFileSync('/out/state.new', JSON.stringify(state));
  renameSync('/out/state.new', '/out/state.json');
};

const job = (name: string, over: Partial<Job> = {}): Job => ({
  id: `${name}-1`,
  agentName: name,
  instructions: `Run ${name}`,
  context: '',
  model: 'claude-code',
  status: 'running',
  title: null,
  profile: {
    systemPrompt: `You are ${name}.`,
    allowedTools: ['mcp__run__ask_user'],
    mcpServers: ['notesgraph', 'run'],
    workdir: 'job',
    toolTimeoutMs: 60_000,
    automation: {
      setup: [
        { name: 'probe', run: 'cp /test/probe.sh {job_dir}/probe.sh' },
        { name: 'cache', run: 'date > {cache}/$JOB_ID' },
      ],
      // Not Claude Code's Bash: its safety check asks a real model.
      tools: [
        { name: 'probe', description: 'Probe', run: 'sh {job_dir}/probe.sh' },
      ],
      teardown: [{ name: 'done', run: 'touch {cache}/teardown-$JOB_ID' }],
    },
  },
  ...over,
});

const ng = await new FakeNotesGraph().start();
const waits = job('waits', { suspendAfterMs: 500 });
ng.queue.push(job('probe'), waits);
// The question is answered once the run was closed on it, and the job handed
// out again, as the server does.
ng.onSuspend = () => {
  setTimeout(() => {
    ng.answer(0, { answer: 'Go on' });
    ng.queue.push(waits);
  }, 1000);
};

const tool = { log: () => {}, marker: 'answered' };
const models: Record<string, { port: number }> = {
  probe: await startStub({
    ...tool,
    script: 'tool:mcp__automation__probe,finish',
  }),
  waits: await startStub({
    ...tool,
    script: 'tool:mcp__run__ask_user,finish',
    toolInput: { question: 'Shall I go on?' },
  }),
};

function toolResults(raw: string): string[] {
  try {
    const { messages } = JSON.parse(raw) as {
      messages: { content: unknown }[];
    };
    return messages
      .flatMap(m => (Array.isArray(m.content) ? m.content : []))
      .filter(part => part.type === 'tool_result')
      .map(part =>
        typeof part.content === 'string'
          ? part.content
          : (part.content ?? [])
              .map((c: { text?: string }) => c.text ?? '')
              .join('')
      );
  } catch {
    return [];
  }
}

const body = async (req: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

function passOn(
  req: IncomingMessage,
  res: ServerResponse,
  port: number,
  data: Buffer
) {
  const up = request(
    {
      host: '127.0.0.1',
      port,
      path: req.url,
      method: req.method,
      headers: req.headers,
    },
    answer => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    }
  );
  up.on('error', () => res.destroy());
  up.end(data);
}

/** A request whose body can't be read is dropped. */
const answering =
  (answer: (req: IncomingMessage, res: ServerResponse) => Promise<void>) =>
  (req: IncomingMessage, res: ServerResponse) => {
    answer(req, res).catch(() => res.destroy());
  };

createTlsServer(
  { key: readFileSync('/test/tls.key'), cert: readFileSync('/test/tls.pem') },
  answering(async (req, res) => {
    const data = await body(req);
    const key = String(req.headers['x-api-key'] ?? 'none');
    if (!state.keys.includes(key)) state.keys.push(key);
    // For the probe's own call: says whether the key was put in.
    if (req.url === '/key') {
      res.end(key === REAL_KEY ? 'injected' : `not injected: ${key}`);
      return;
    }
    const text = data.toString();
    const name = text.includes('You are waits.') ? 'waits' : 'probe';
    const seen = toolResults(text);
    if (seen.length) state.results[name] = seen;
    save();
    passOn(req, res, models[name].port, data);
  })
).listen(443, '::');

createServer(
  answering(async (req, res) => {
    const data = await body(req);
    if (req.url?.endsWith('/mcp')) state.mcpCalls += 1;
    passOn(req, res, Number(new URL(ng.url).port), data);
  })
).listen(3010, '::');

createServer((_req, res) => res.end('outside')).listen(80, '::');

setInterval(() => {
  state.reports = ng.reports;
  save();
}, 500);
state.ready = true;
save();
