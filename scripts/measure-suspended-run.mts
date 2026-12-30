#!/usr/bin/env -S npx tsx
// What an agent run costs the cloud runner while it waits for an answer, and
// how it comes back. Runs the real runner loop and the real Claude Code CLI
// against a model stub and an in-memory jobs API, so it is free and needs no
// server; the API here answers as plugins/registry does. One slot, two jobs:
// the first asks, the second queues behind it.
//
//   npx tsx scripts/measure-suspended-run.mts [--limit 5] [--wait 15] [--kind question|permission] [--dir <work root>]
//
// --limit is the server's registry.suspendWaitingMinutes in seconds, --wait how
// long the question stays open before it is answered. Prints one JSON object.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { startStub } from './lib/model-stub.mjs';

const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const limitMs = Number(arg('limit', '5')) * 1000;
const waitMs = Number(arg('wait', '15')) * 1000;
const kind = arg('kind', 'question');
const root = arg('dir', mkdtempSync(join(tmpdir(), 'suspended-run-')));
const home = join(root, 'home');
mkdirSync(home, { recursive: true });
process.env.HOME = home;
delete process.env.CLAUDE_CONFIG_DIR;

const { getSessionInfo, query } =
  await import('../tools/agent-runner/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs');
const { NotesGraphApi } = await import('../tools/agent-runner/src/api');
const { serve } = await import('../tools/agent-runner/src/serve');

const ANSWER = 'Cosmo is seven';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (what: string, test: () => unknown, ms = 60_000) => {
  const end = Date.now() + ms;
  while (!test()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
};

type Row = Record<string, any>;
const calls: Array<{ at: number; lastUser: string }> = [];
const stub = await startStub({
  script:
    kind === 'permission'
      ? 'tool:Bash,tool:Bash,finish'
      : 'tool:mcp__run__ask_user,finish',
  toolInput:
    kind === 'permission'
      ? { command: 'echo ran >> proof.txt', description: 'Leave proof' }
      : { question: 'Who is Cosmo?' },
  log: (line: string) => {
    const entry = JSON.parse(line);
    if (process.env.DEBUG) console.error(line);
    if (entry.loop) calls.push({ at: Date.now(), lastUser: entry.lastUser });
  },
});

const newJob = (id: string): Row => ({
  id,
  kind: 'agent',
  agentName: 'Measure',
  instructions: 'Do the task.',
  context: `Task ${id}`,
  model: 'claude-code',
  status: 'queued',
  title: id,
  log: '',
  suspendAfterMs: limitMs || null,
  profile: {
    systemPrompt: 'Ask when unsure.',
    allowedTools: ['mcp__run'],
    mcpServers: ['run'],
    workdir: 'job',
    toolTimeoutMs: 86_400_000,
    headroom: { compressContext: true },
  },
});
const jobs =
  kind === 'permission' ? [newJob('asks')] : [newJob('asks'), newJob('waits')];
let question: Row | null = null;
let askedAt = 0;
let suspendedOn: string | null = null;

const route = (method: string, path: string, body: Row): Row => {
  if (path.endsWith('/claim')) {
    const job = jobs.find(
      j => j.status === 'queued' && body.kinds.includes(j.kind)
    );
    if (job) {
      job.status = 'running';
      job.claimedAt ??= Date.now();
    }
    return { job: job ?? null, maxJobs: null };
  }
  const [, id, rest = ''] = path.match(/\/jobs\/([^/]+)\/?(.*)$/) ?? [];
  const job = jobs.find(j => j.id === id);
  if (!job) return { device: { maxJobs: null } };
  if (rest === 'report') {
    if (body.logAppend) job.log += body.logAppend;
    if (body.status) job.status = body.status;
    if (body.status === 'done') Object.assign(job, body);
    return { job };
  }
  if (rest === 'questions') {
    question = { id: 'q1', answer: null, allowed: null, answeredAt: null };
    Object.assign(question, body);
    askedAt = Date.now();
    return { question };
  }
  if (rest.startsWith('questions/')) return { question, jobStatus: job.status };
  if (rest === 'suspend') {
    if (!question?.answeredAt && job.status === 'running') suspendedOn = id;
    return { suspended: suspendedOn === id, jobStatus: job.status };
  }
  if (rest === 'steer/take') return { steers: [] };
  return { job };
};
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => (raw += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    const path = (req.url ?? '').split('?')[0];
    res.end(
      JSON.stringify(route(req.method ?? '', path, raw ? JSON.parse(raw) : {}))
    );
  });
});
await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
const { port } = server.address() as { port: number };

/** This process's `claude` children, with their resident memory in MB. */
const claudes = () => {
  const out = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], {
    encoding: 'utf8',
    maxBuffer: 1e8,
  });
  return out
    .split('\n')
    .map(l => l.trim().split(/\s+/))
    .filter(p => Number(p[1]) === process.pid && /claude/.test(p[3] ?? ''))
    .map(p => Math.round(Number(p[2]) / 1024));
};

const stop = new AbortController();
const lines: string[] = [];
const serving = serve({
  api: new NotesGraphApi(`http://127.0.0.1:${port}`, 'token'),
  workspaces: ['w'],
  deviceKey: 'cloud',
  runnerId: 'measure',
  query,
  findSession: async (id: string, dir: string) =>
    !!(await getSessionInfo(id, { dir })),
  maxJobs: 1,
  pollMs: 500,
  tickMs: 500,
  settings: {
    workRoot: root,
    anthropicApiKey: 'stub-key',
    headroomUrl: `http://127.0.0.1:${stub.port}`,
  },
  log: (line: string) => lines.push(line),
  signal: stop.signal,
} as Parameters<typeof serve>[0]);

let failed: string | null = null;
let whileWaiting: Row = {};
let answeredAt = 0;
let callsBefore = 0;
try {
  await until('the question', () => question);
  await sleep(waitMs);
  const [first, second] = jobs;
  whileWaiting = {
    claudeProcesses: claudes().length,
    claudeRssMb: claudes().reduce((a, b) => a + b, 0),
    secondJobStartedAfterSeconds: second?.claimedAt
      ? Math.round((second.claimedAt - askedAt) / 100) / 10
      : null,
    secondJobStatus: second?.status,
    firstJobStatus: first.status,
    suspended: suspendedOn === first.id,
  };
  callsBefore = calls.length;
  answeredAt = Date.now();
  Object.assign(question ?? {}, {
    answer: kind === 'permission' ? null : ANSWER,
    allowed: kind === 'permission' ? true : null,
    answeredAt,
  });
  if (suspendedOn) {
    suspendedOn = null;
    first.status = 'queued';
  }
  await until('both jobs to end', () =>
    jobs.every(j => !['queued', 'running'].includes(j.status))
  );
} catch (err) {
  failed = String(err);
}
stop.abort();
await serving;
await stub.close();
server.close();

const jobDirs = join(root, 'jobs');
console.log(
  JSON.stringify(
    {
      kind,
      limitSeconds: limitMs / 1000,
      waitSeconds: waitMs / 1000,
      failed,
      whileWaiting,
      answerToModelSeconds:
        calls.length > callsBefore
          ? (calls[callsBefore].at - answeredAt) / 1000
          : null,
      modelWasToldAfterwards: calls.slice(callsBefore).map(c => c.lastUser),
      jobs: jobs.map(j => ({
        id: j.id,
        status: j.status,
        result: j.result,
        steps: j.steps,
        costUsd: j.costUsd,
        tokens: j.tokens,
        error: j.error,
        log: j.log.split('\n'),
      })),
      runner: lines,
      leftInJobsDir: existsSync(jobDirs) ? readdirSync(jobDirs) : [],
    },
    null,
    2
  )
);
process.exit(failed ? 1 : 0);
