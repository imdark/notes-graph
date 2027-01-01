/**
 * NotesGraph's agent-jobs API, as a device's runner sees it: the same calls
 * `wf agent serve` makes (workflow/deploy/jobs.py JobClient, agent_mcp.py).
 */

/** A shell step, in wf's recipe shape; see plugins/registry/agent-profiles.ts. */
export interface AutomationStep {
  name: string;
  run: string;
  timeout?: number;
  optional?: boolean;
}

/** A command handed to the agent as `mcp__automation__<name>`. */
export interface AutomationTool extends AutomationStep {
  description: string;
  params?: Record<string, { description: string; required?: boolean }>;
  /** Costs money: the run's first call asks, with an estimate (paid.ts). */
  paid?: { usdPerMin: number; minutes: string };
}

/** A command the profile needs; setup has already tried to install it. */
export interface ToolRequirement {
  command: string;
  also?: string[];
  minVersion?: string;
  for: string;
  optional?: boolean;
}

export interface Automation {
  setup: AutomationStep[];
  tools: AutomationTool[];
  teardown: AutomationStep[];
  cwd?: string;
  requires?: ToolRequirement[];
}

/** What the server knows of where the run is; see plugins/registry/run-surroundings.ts. */
export interface RunSurroundings {
  device: { key: string; name?: string };
  commands: Array<{ command: string; skills: string[] }>;
  secrets: Array<{ name: string; skills: string[]; saved: boolean | null }>;
}

/** How the server says to run a job; see plugins/registry/agent-profiles.ts. */
export interface AgentProfile {
  systemPrompt: string;
  allowedTools: string[];
  mcpServers: Array<'notesgraph' | 'run' | 'omniseek'>;
  workdir: 'repo' | 'job';
  toolTimeoutMs: number;
  /** Absent from a server that predates automations. */
  automation?: Automation;
  /** Claude Code skills to load, each a SKILL.md at a URL. */
  skills?: Array<{
    name: string;
    url: string;
    /** A library skill's other files, written beside its SKILL.md. */
    files?: Array<{ path: string; url: string }>;
  }>;
  /** Set when the server's Headroom plugin asks for compressed context. */
  headroom?: { compressContext?: boolean };
  /** The model and effort the server picked (plugins/registry/model-router.ts). */
  routing?: ModelRoute;
  /** Tools held back until the person approves (approval-gate.ts). */
  gates?: ToolGate[];
  /** Absent from a server that predates the "Available here" block. */
  surroundings?: RunSurroundings;
}

/** Each call of `tool` is refused until the person answers `answer` to a question about it. */
export interface ToolGate {
  tool: string;
  answer: string;
}

export interface ModelRoute {
  /** A Claude Code alias: haiku, sonnet, opus or fable. */
  model: string;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  fallbackModel?: string;
  tier?: string;
  reasons?: string[];
}

export interface Job {
  id: string;
  /** The agent that asked; `health:<device>` for a health check. */
  agentId?: string;
  agentName: string;
  instructions: string;
  context: string;
  model: string | null;
  status: string;
  title: string | null;
  /**
   * Which claim holds the job, sent back with each report so one from a
   * claim since lost is refused (409). Absent from an older server.
   */
  claimSeq?: number;
  /** The agent's step limit; see turnLimit in run-job.ts for how it caps a run. */
  maxSteps?: number;
  /** Stop the run once it has spent this much (USD). */
  maxCostUsd?: number | null;
  profile?: AgentProfile | null;
  /** 'agent' or 'automation'; absent from a server that predates automations. */
  kind?: string;
  /** For an automation: the code to run and what triggered it. */
  payload?: AutomationPayload | null;
  /** For an automation: the workspace secrets its code names. Claims only. */
  secrets?: Record<string, string>;
  /**
   * An agent run's own access token, which may act on that run only. Absent
   * from a server older than it.
   */
  runToken?: string;
  /**
   * The job this one goes on from, moved here from another device: its
   * checkpoint is restored before the agent starts (moved.ts).
   */
  movedFrom?: string | null;
  /**
   * For a plan step that works on code: its branch, the branches to merge
   * first and the paths it may change (plan-work.ts).
   */
  work?: unknown;
  /** On a moved job: the job it goes on as. */
  movedTo?: string | null;
  /** Transcript text, on single-job reads. */
  log?: string;
  /**
   * How long a question may stay open before the run is suspended; null for
   * never, absent from a server that can't suspend. Claims only.
   */
  suspendAfterMs?: number | null;
}

/** What an automation job carries; see plugins/automations on the server. */
export interface AutomationPayload {
  automationId: string;
  runId: string;
  versionId: string;
  code: string;
  input: unknown;
  timeoutSeconds: number;
  /** 'node', or 'shell' / 'actions', for wf on a device only: refused here. */
  runtime?: string;
  /** Set for a runtime that runs commands on the device. */
  shell?: boolean;
}

/** The job kinds a runner can claim. */
export type JobKind = 'agent' | 'automation';

export interface Question {
  id: string;
  kind: 'question' | 'permission';
  answer: string | null;
  allowed: boolean | null;
  answeredAt: number | null;
}

/** A file the run sent back; `url` is relative to the server. */
export interface Artifact {
  id: string;
  key: string;
  name: string;
  mime: string;
  size: number;
  url: string;
  createdAt: number;
}

/** An instruction the person sent the job while it ran. */
export interface Steer {
  id: string;
  text: string;
  createdAt: number;
}

export class NotesGraphError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
  }
}

/**
 * The server refused a write to the job: its lease lapsed and it was claimed
 * again, so it is another run's now and this one is to stop.
 */
export const isLostClaim = (err: unknown) =>
  err instanceof NotesGraphError && err.status === 409;

/**
 * A device's "jobs at once" as the server sends it: null (or absent, from an
 * older server) leaves it to the runner's own setting.
 */
const asMaxJobs = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1
    ? value
    : null;

export class NotesGraphApi {
  private claimSeq?: number;
  private onLost?: () => void;

  constructor(
    readonly url: string,
    readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {
    this.url = url.replace(/\/$/, '');
  }

  /**
   * This client for one claimed job: whatever it writes to the job carries
   * the claim, so the server can refuse it once another run holds the job.
   * `onLost` hears of each such refusal. `claim` is undefined from a server
   * that numbers no claims.
   */
  withClaim(claim: number | undefined, onLost?: () => void): NotesGraphApi {
    const bound = new NotesGraphApi(this.url, this.token, this.fetchImpl);
    bound.claimSeq = claim;
    bound.onLost = onLost;
    return bound;
  }

  /** A write to a claimed job. */
  private async write<T>(
    workspaceId: string,
    jobId: string,
    call: string,
    fields: object = {}
  ): Promise<T> {
    return await this.hearLost(
      this.request<T>(
        'POST',
        `${this.base(workspaceId)}/jobs/${jobId}/${call}`,
        this.claimSeq === undefined
          ? fields
          : { ...fields, claim: this.claimSeq }
      )
    );
  }

  private async hearLost<T>(write: Promise<T>): Promise<T> {
    try {
      return await write;
    } catch (err) {
      if (isLostClaim(err)) this.onLost?.();
      throw err;
    }
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      throw new NotesGraphError(
        `NotesGraph unreachable at ${this.url}: ${err}`
      );
    }
    const text = await response.text();
    if (!response.ok) {
      throw new NotesGraphError(
        `${method} ${path} failed: ${response.status} ${text.slice(0, 300)}`,
        response.status
      );
    }
    if (!text.trim()) return {} as T;
    if (text.trimStart().startsWith('<')) {
      // An API path the server doesn't have falls through to the web app.
      throw new NotesGraphError(
        `${path} returned a web page: the agent jobs API is not on this server`
      );
    }
    return JSON.parse(text) as T;
  }

  private base(workspaceId: string) {
    return `/api/registry/workspaces/${workspaceId}`;
  }

  /** Create or update this runner's device, as one agents may run on. */
  async register(workspaceId: string, device: Record<string, unknown>) {
    return await this.request(
      'POST',
      `${this.base(workspaceId)}/devices`,
      device
    );
  }

  async claim(
    workspaceId: string,
    deviceKey: string,
    runnerId: string,
    leaseSeconds: number,
    kinds: JobKind[] = ['agent']
  ): Promise<{ job: Job | null; maxJobs: number | null }> {
    const { job, maxJobs } = await this.request<{
      job: Job | null;
      maxJobs?: number | null;
    }>('POST', `${this.base(workspaceId)}/devices/${deviceKey}/jobs/claim`, {
      runnerId,
      leaseSeconds,
      kinds,
      runToken: true,
      // Which build is running, for the app's device page (the image's
      // source hash; unset outside the image).
      ...(process.env.RUNNER_VERSION
        ? { version: process.env.RUNNER_VERSION }
        : {}),
    });
    return { job: job ?? null, maxJobs: asMaxJobs(maxJobs) };
  }

  /**
   * What the device is set to run at once in the app, without claiming: for
   * a runner whose slots are full to notice that it may take more.
   */
  async maxJobs(
    workspaceId: string,
    deviceKey: string
  ): Promise<number | null> {
    const { device } = await this.request<{
      device: { maxJobs?: number | null };
    }>('GET', `${this.base(workspaceId)}/devices/${deviceKey}`);
    return asMaxJobs(device?.maxJobs);
  }

  /** Report on a job (renewing its lease); returns the job as the server has it. */
  async report(
    workspaceId: string,
    jobId: string,
    fields: Record<string, unknown>
  ): Promise<Job | null> {
    const { job } = await this.write<{ job: Job | null }>(
      workspaceId,
      jobId,
      'report',
      fields
    );
    return job ?? null;
  }

  async setTitle(
    workspaceId: string,
    jobId: string,
    title: string
  ): Promise<string> {
    const { job } = await this.write<{ job: Job }>(
      workspaceId,
      jobId,
      'title',
      { title }
    );
    return job.title ?? title;
  }

  async ask(
    workspaceId: string,
    jobId: string,
    question: {
      kind: string;
      text: string;
      detail?: string | null;
      options?: string[];
      /** Keys of this job's artifacts to show with the question. */
      attachments?: string[];
      /** In a plan: the role to ask, or 'user' (the default). */
      to?: string;
    }
  ): Promise<Question> {
    const { question: asked } = await this.write<{ question: Question }>(
      workspaceId,
      jobId,
      'questions',
      question
    );
    return asked;
  }

  /** Add a row to the run's append-only decision log. */
  async logDecision(
    workspaceId: string,
    jobId: string,
    row: {
      decision: string;
      why: string;
      evidence?: string;
      result?: string;
    }
  ): Promise<{ id: string }> {
    const { decision } = await this.write<{ decision: { id: string } }>(
      workspaceId,
      jobId,
      'decisions',
      row
    );
    return decision;
  }

  /** Record one Skill() call of the run in the skill-usage ledger. */
  async recordSkillUse(
    workspaceId: string,
    jobId: string,
    use: { skill: string; found: boolean; argsLen: number; sessionId?: string }
  ): Promise<{ id: string }> {
    const { skillUse } = await this.write<{ skillUse: { id: string } }>(
      workspaceId,
      jobId,
      'skill-uses',
      use
    );
    return skillUse;
  }

  /**
   * Send a file the run produced (a preview, a render) back to NotesGraph.
   * The body is the bytes themselves; the server caps the size (100 MB).
   */
  async uploadArtifact(
    workspaceId: string,
    jobId: string,
    name: string,
    bytes: Uint8Array
  ): Promise<Artifact> {
    const claim = this.claimSeq === undefined ? '' : `&claim=${this.claimSeq}`;
    return await this.hearLost(
      this.sendFile(
        `${this.base(workspaceId)}/jobs/${jobId}/artifacts?name=${encodeURIComponent(name)}${claim}`,
        bytes
      )
    );
  }

  private async sendFile(path: string, bytes: Uint8Array): Promise<Artifact> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.url}${path}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/octet-stream',
        },
        body: bytes,
      });
    } catch (err) {
      throw new NotesGraphError(
        `NotesGraph unreachable at ${this.url}: ${err}`
      );
    }
    const text = await response.text();
    if (!response.ok) {
      throw new NotesGraphError(
        `POST ${path} failed: ${response.status} ${text.slice(0, 300)}`,
        response.status
      );
    }
    const { artifact } = JSON.parse(text) as { artifact: Artifact };
    return artifact;
  }

  /** One job, with its transcript from absolute offset `logFrom`. */
  async getJob(workspaceId: string, jobId: string, logFrom = 0): Promise<Job> {
    const { job } = await this.request<{ job: Job }>(
      'GET',
      `${this.base(workspaceId)}/jobs/${jobId}?logFrom=${logFrom}`
    );
    return job;
  }

  /**
   * A job's newest checkpoint (a gzipped tar), for the job that goes on
   * from it; null when it sent none.
   */
  async downloadCheckpoint(
    workspaceId: string,
    jobId: string
  ): Promise<Uint8Array | null> {
    const path = `${this.base(workspaceId)}/jobs/${jobId}/checkpoint`;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.url}${path}`, {
        headers: { Authorization: `Bearer ${this.token}` },
      });
    } catch (err) {
      throw new NotesGraphError(
        `NotesGraph unreachable at ${this.url}: ${err}`
      );
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      const text = await response.text();
      throw new NotesGraphError(
        `GET ${path} failed: ${response.status} ${text.slice(0, 300)}`,
        response.status
      );
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  /** Take the instructions sent to the job since the last take; each comes once. */
  async takeSteers(workspaceId: string, jobId: string): Promise<Steer[]> {
    const { steers } = await this.write<{ steers?: Steer[] }>(
      workspaceId,
      jobId,
      'steer/take'
    );
    return steers ?? [];
  }

  /**
   * Give the job's slot back until its open question is answered; the answer
   * queues it. Not suspended when it was answered or ended first: `jobStatus`
   * says which.
   */
  async suspend(
    workspaceId: string,
    jobId: string,
    questionId: string
  ): Promise<{ suspended: boolean; jobStatus: string }> {
    return await this.write(workspaceId, jobId, 'suspend', { questionId });
  }

  async getQuestion(
    workspaceId: string,
    jobId: string,
    questionId: string
  ): Promise<{ question: Question; jobStatus: string }> {
    return await this.request(
      'GET',
      `${this.base(workspaceId)}/jobs/${jobId}/questions/${questionId}`
    );
  }
}
