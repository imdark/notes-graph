/**
 * NotesGraph's agent-jobs API, just enough of it, on a real local port: jobs
 * to claim, reports, questions a test answers, run titles.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Job } from '../api';

interface StoredQuestion {
  id: string;
  kind: string;
  text: string;
  detail?: string | null;
  options?: string[];
  answer: string | null;
  allowed: boolean | null;
  answeredAt: number | null;
}

export class FakeNotesGraph {
  queue: Job[] = [];
  reports: Array<{ jobId: string; fields: Record<string, any> }> = [];
  questions: StoredQuestion[] = [];
  titles: string[] = [];
  /** Rows of the run's decision log, as sent. */
  decisions: Record<string, unknown>[] = [];
  /** Rows of the skill-usage ledger, as sent, with the job they came for. */
  skillUses: Array<{ jobId: string } & Record<string, unknown>> = [];
  /** Fail every skill-usage write, as a server without the ledger would. */
  refuseSkillUses = false;
  /** Files the run sent, as text. */
  artifacts: Array<{ name: string; body: string }> = [];
  refuseArtifacts = false;
  /** Instructions sent to the run and not yet taken. */
  steers: Array<{ id: string; text: string; createdAt: number }> = [];
  devices: Record<string, any>[] = [];
  /** The device's "jobs at once" as set in the app; null for the runner's own. */
  maxJobs: number | null = null;
  claims = 0;
  /** The tools its MCP endpoint lists; null for one that fails. */
  mcpTools: string[] | null = ['search', 'automation_run_status'];
  /** The run each tool list was asked for. */
  toolLists: unknown[] = [];
  /** The job kinds each claim asked for. */
  claimKinds: string[][] = [];
  /** Refuse claims for automation jobs, as for a token without settings access. */
  refuseAutomations = false;
  /** What a report hears back as the job's status (a stopped run says cancelled). */
  status = 'running';
  /** Refuse every write to a job (409), as for one claimed again by another run. */
  claimLost = false;
  /** Each write to a job but its reports, and the claim sent with it. */
  writes: Array<{ call: string; claim: unknown }> = [];
  /** What a read of a single job says its status is. */
  jobStatuses: Record<string, string> = {};
  /** Question ids of the suspend calls that came in. */
  suspends: string[] = [];
  /** Called as a suspend arrives, before it is weighed. */
  onSuspend?: () => void;
  /** How many suspend calls to fail first, as a server restarting would. */
  failSuspends = 0;
  url = '';
  private server?: Server;

  async start() {
    this.server = createServer((req, res) => {
      let body = '';
      req.on('data', chunk => (body += chunk));
      req.on('end', () => {
        const reply = (value: unknown, code = 200) => {
          res.writeHead(code, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(value));
        };
        if (req.headers.authorization !== 'Bearer pat')
          return reply({ message: 'no' }, 401);
        const path = req.url ?? '';
        let m: RegExpMatchArray | null;
        const lost = () => reply({ message: 'claimed again' }, 409);
        if ((m = path.match(/\/artifacts\?name=([^&]+)(?:&claim=(\d+))?$/))) {
          this.writes.push({
            call: 'artifacts',
            claim: m[2] === undefined ? undefined : Number(m[2]),
          });
          if (this.claimLost) return lost();
          if (this.refuseArtifacts) return reply({ message: 'boom' }, 500);
          const name = decodeURIComponent(m[1]);
          this.artifacts.push({ name, body });
          return reply({ artifact: { name } });
        }
        const data = body ? JSON.parse(body) : {};
        if (path.endsWith('/mcp') && data.method === 'tools/list') {
          this.toolLists.push(req.headers['x-notesgraph-run']);
          if (!this.mcpTools) return reply({ message: 'boom' }, 500);
          const tools = this.mcpTools.map(name => ({ name }));
          return reply({ jsonrpc: '2.0', id: data.id, result: { tools } });
        }
        m = path.match(
          /\/jobs\/[^/]+\/(title|decisions|skill-uses|steer\/take|suspend|questions)$/
        );
        if (req.method === 'POST' && m) {
          this.writes.push({ call: m[1], claim: data.claim });
          delete data.claim;
          if (this.claimLost && m[1] !== 'suspend') return lost();
        }
        if (req.method === 'POST' && path.endsWith('/devices')) {
          this.devices.push(data);
          return reply({ device: data });
        }
        if (path.endsWith('/jobs/claim')) {
          this.claims += 1;
          const kinds: string[] = data.kinds ?? ['agent'];
          this.claimKinds.push(kinds);
          if (this.refuseAutomations && kinds.includes('automation')) {
            return reply({ message: 'forbidden' }, 403);
          }
          const at = this.queue.findIndex(j =>
            kinds.includes(j.kind ?? 'agent')
          );
          const job = at < 0 ? null : this.queue.splice(at, 1)[0];
          return reply({
            job: job ? { ...job, status: 'running' } : null,
            maxJobs: this.maxJobs,
          });
        }
        if (req.method === 'GET' && (m = path.match(/\/devices\/([^/]+)$/))) {
          return reply({ device: { key: m[1], maxJobs: this.maxJobs } });
        }
        if ((m = path.match(/\/jobs\/([^/]+)\/report$/))) {
          this.reports.push({ jobId: m[1], fields: data });
          if (this.claimLost) return lost();
          return reply({
            job: {
              id: m[1],
              status:
                this.status === 'cancelled'
                  ? 'cancelled'
                  : (data.status ?? this.status),
            },
          });
        }
        if ((m = path.match(/\/jobs\/([^/]+)\/title$/))) {
          this.titles.push(data.title);
          return reply({ job: { id: m[1], title: data.title } });
        }
        if (req.method === 'POST' && path.endsWith('/decisions')) {
          if (this.status !== 'running') {
            return reply({ message: `Job is ${this.status}` }, 400);
          }
          this.decisions.push(data);
          return reply({
            decision: { id: `d${this.decisions.length}`, ...data },
          });
        }
        if (
          req.method === 'POST' &&
          (m = path.match(/\/jobs\/([^/]+)\/skill-uses$/))
        ) {
          if (this.refuseSkillUses) return reply({ message: 'boom' }, 500);
          this.skillUses.push({ jobId: m[1], ...data });
          return reply({ skillUse: { id: `u${this.skillUses.length}` } });
        }
        if (req.method === 'POST' && path.endsWith('/steer/take')) {
          return reply({
            steers: this.steers.splice(0),
            jobStatus: this.status,
          });
        }
        if (req.method === 'POST' && path.endsWith('/suspend')) {
          this.suspends.push(data.questionId);
          if (this.suspends.length <= this.failSuspends)
            return reply({ message: 'restarting' }, 502);
          this.onSuspend?.();
          if (this.claimLost) return lost();
          const open = this.questions.find(q => q.id === data.questionId);
          return reply({
            suspended: this.status === 'running' && !open?.answeredAt,
            jobStatus: this.status,
          });
        }
        if (
          req.method === 'GET' &&
          (m = path.match(/\/jobs\/([^/?]+)(\?|$)/)) &&
          m[1] in this.jobStatuses
        ) {
          return reply({ job: { id: m[1], status: this.jobStatuses[m[1]] } });
        }
        if (req.method === 'POST' && path.endsWith('/questions')) {
          const question: StoredQuestion = {
            id: `q${this.questions.length + 1}`,
            ...data,
            answer: null,
            allowed: null,
            answeredAt: null,
          };
          this.questions.push(question);
          return reply({ question });
        }
        if ((m = path.match(/\/questions\/([^/]+)$/))) {
          const question = this.questions.find(q => q.id === m![1]);
          return reply({ question, jobStatus: this.status });
        }
        return reply({ message: `no route ${path}` }, 404);
      });
    });
    await new Promise<void>(resolve =>
      this.server!.listen(0, '127.0.0.1', resolve)
    );
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  answer(index: number, reply: { answer?: string; allowed?: boolean }) {
    Object.assign(this.questions[index], reply, { answeredAt: 1 });
  }

  /** The transcript the runner sent, in order. */
  get log() {
    return this.reports.map(r => r.fields.logAppend ?? '').join('');
  }

  async stop() {
    await new Promise(resolve => this.server?.close(resolve));
  }
}

/** Wait until `check` holds, or fail after a few seconds. */
export async function until(check: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise(r => setTimeout(r, 10));
  }
}
