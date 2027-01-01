/**
 * Claim and run jobs until stopped: the cloud twin of `wf agent serve`
 * (workflow/deploy/jobs.py serve, _Reporter, _run_claimed).
 */
import type { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';

import {
  isLostClaim,
  type Job,
  type JobKind,
  type NotesGraphApi,
  NotesGraphError,
} from './api';
import { CodeCancelled, CodeFailed, runCode } from './code-runner';
import type { CredentialProxy } from './credential-proxy';
import { gitFor } from './plan-work';
import { PushGuard, teardownWithin } from './push-guard';
import {
  RunFailed,
  runJob,
  type RunnerSettings,
  type RunOutcome,
  shellFor,
} from './run-job';
import { JobCancelled } from './run-tools';
import {
  discardSuspended,
  RunSuspended,
  type SuspendedRun,
  sweepSuspended,
} from './suspend';
import { type WfRules, wfRules } from './wf-rules';

export const LEASE_SECONDS = 300;
const HEARTBEAT_MS = 60_000;
/** How often to look for jobs that were stopped while suspended. */
const SWEEP_MS = 10 * 60_000;
const SUSPEND_TRIES = 5;

export interface ServeOptions {
  api: NotesGraphApi;
  workspaces: string[];
  deviceKey: string;
  runnerId: string;
  settings: RunnerSettings;
  query: typeof sdkQuery;
  /** Agent runs at once, unless the device is set to a number in the app. */
  maxJobs?: number;
  /** Also take automation jobs (run code); on unless set false. */
  automations?: boolean;
  /**
   * Automation jobs at once, in a lane of their own beside the agent runs,
   * so a long run never holds up a minute of code. 1 unless set.
   */
  automationJobs?: number;
  pollMs?: number;
  /** How often a running job's new transcript is sent. */
  tickMs?: number;
  log?: (line: string) => void;
  signal?: AbortSignal;
  /** The SDK's session lookup, to check a moved run's restored conversation. */
  findSession?: (sessionId: string, cwd: string) => Promise<boolean>;
  /** The credential proxy agent runs go out through, when it is on. */
  credentialProxy?: CredentialProxy;
  /** What a run may push and what a skill may say; a stand-in in tests. */
  rules?: WfRules;
}

/**
 * What that teardown runs with. Shut in, its git goes out through the
 * credential proxy like the run's, whose own sign-in ended with it.
 */
const shellAfterSuspend =
  (opts: ServeOptions, say: (line: string) => void) =>
  (jobId: string, dir: string) => {
    const shell = shellFor(opts.settings, jobId, dir);
    if (!shell.user || !opts.credentialProxy) return shell;
    const signIn = opts.credentialProxy.register(`${jobId}-teardown`, say);
    Object.assign(shell.env, signIn.env);
    return { ...shell, close: () => signIn.dispose() };
  };

/** The teardown of a run stopped while suspended: it pushes nothing unapproved. */
const stepsAfterSuspend =
  (opts: ServeOptions, say: (line: string) => void) =>
  (run: SuspendedRun, shell: ReturnType<typeof shellFor>) =>
    teardownWithin(
      run.teardown.steps,
      [run.cwd],
      new PushGuard(
        { api: opts.api, workspaceId: run.workspaceId, jobId: run.jobId },
        opts.rules ?? wfRules,
        shell.env,
        run.pushes,
        shell.user
      ),
      gitFor(shell),
      (name, bytes) =>
        opts.api.uploadArtifact(run.workspaceId, run.jobId, name, bytes),
      say
    );

type Report = (fields: Record<string, unknown>) => Promise<Job | null>;

/**
 * Ships a running job's transcript and renews its lease. Text goes out as it
 * arrives; with none, a bare report still goes every minute so a long quiet
 * run isn't re-claimed. One report at a time, so they can't arrive out of
 * order. Cancels the run when the server says the job was stopped, or that
 * it was claimed again after this runner's lease lapsed.
 */
class Reporter {
  private pending = '';
  private last = 0;
  private sending: Promise<void> = Promise.resolve();

  constructor(
    private readonly report: Report,
    private readonly cancel: () => void
  ) {}

  append(text: string) {
    this.pending += text;
  }

  tick() {
    this.sending = this.sending.then(() => this.send());
    return this.sending;
  }

  private async send() {
    if (!this.pending && Date.now() - this.last < HEARTBEAT_MS) return;
    const logAppend = this.pending;
    try {
      const job = await this.report({
        status: 'running',
        leaseSeconds: LEASE_SECONDS,
        ...(logAppend ? { logAppend } : {}),
      });
      this.pending = this.pending.slice(logAppend.length);
      this.last = Date.now();
      // Moved goes on elsewhere: stop here as for a cancel.
      if (job?.status === 'cancelled' || job?.status === 'moved') {
        this.cancel();
      }
    } catch (err) {
      if (isLostClaim(err)) {
        // Nothing more of this run is taken.
        this.pending = '';
        this.cancel();
        return;
      }
      // Keep the text for the next tick. A lost heartbeat is survivable: the
      // lease lapses and the job can be claimed again.
      if (!(err instanceof NotesGraphError)) throw err;
    }
  }

  /** The text not yet sent, handed over with the final report. */
  async drain(): Promise<string> {
    await this.sending;
    const rest = this.pending;
    this.pending = '';
    return rest;
  }
}

/**
 * Run an automation's code and report how it ended: its return value (JSON)
 * as the result, its console as the log. "Timed out" leads the error of a
 * run that hit its limit; the server reads it as timed_out.
 */
async function runAutomation(
  opts: ServeOptions,
  workspaceId: string,
  job: Job
): Promise<'done' | 'error' | 'cancelled'> {
  const stop = new AbortController();
  opts.signal?.addEventListener('abort', () => stop.abort());
  const api = opts.api.withClaim(job.claimSeq, () => stop.abort());
  const report: Report = fields => api.report(workspaceId, job.id, fields);
  const reporter = new Reporter(report, () => stop.abort());
  const ticker = setInterval(() => void reporter.tick(), opts.tickMs ?? 2000);
  try {
    if (!job.payload?.code) throw new CodeFailed('The job carries no code');
    if (job.payload.shell || (job.payload.runtime ?? 'node') !== 'node') {
      throw new CodeFailed(
        `${job.payload.runtime ?? 'shell'} automations run on a device with wf, not on the cloud runner`
      );
    }
    const secrets = job.secrets ?? {};
    const output = await runCode(
      {
        code: job.payload.code,
        input: job.payload.input,
        secrets,
        timeoutSeconds: job.payload.timeoutSeconds,
        // The server mints NOTESGRAPH_TOKEN on claim for a run with a creator.
        notesgraph: secrets.NOTESGRAPH_TOKEN
          ? {
              url: api.url,
              workspaceId,
              token: secrets.NOTESGRAPH_TOKEN,
              automationId: job.payload.automationId,
              runId: job.payload.runId,
              jobId: job.id,
              claim: job.claimSeq,
            }
          : undefined,
      },
      { say: line => reporter.append(`${line}\n`), signal: stop.signal }
    );
    clearInterval(ticker);
    const logAppend = await reporter.drain();
    await report({
      status: 'done',
      result: output ?? '',
      ...(logAppend ? { logAppend } : {}),
    });
    return 'done';
  } catch (err) {
    clearInterval(ticker);
    const logAppend = await reporter.drain();
    if (isLostClaim(err)) return 'cancelled';
    if (err instanceof CodeCancelled) {
      if (logAppend) {
        await report({ logAppend }).catch(() => {});
      }
      return 'cancelled';
    }
    await report({
      status: 'error',
      error: String(err instanceof Error ? err.message : err).slice(0, 2000),
      ...(logAppend ? { logAppend } : {}),
    }).catch(() => {});
    return 'error';
  }
}

/**
 * Tell the server the run is suspended, so the answer queues it. 'answered'
 * when the answer came first, and 'ended' when the job did. A server that
 * can't be reached leaves it 'suspended' too: the lease runs out, the job is
 * claimed again, and that claim finds the run's saved state. Throws when that
 * has already happened: the job and the saved state are the new claim's.
 */
async function giveBack(
  opts: ServeOptions,
  workspaceId: string,
  jobId: string,
  questionId: string,
  reporter: Reporter
): Promise<'suspended' | 'answered' | 'ended'> {
  for (let tries = 1; ; tries++) {
    try {
      await reporter.tick();
      const { suspended, jobStatus } = await opts.api.suspend(
        workspaceId,
        jobId,
        questionId
      );
      if (suspended || jobStatus === 'queued') return 'suspended';
      return jobStatus === 'running' ? 'answered' : 'ended';
    } catch (err) {
      if (!(err instanceof NotesGraphError) || isLostClaim(err)) throw err;
      if (tries >= SUSPEND_TRIES || opts.signal?.aborted) {
        opts.log?.(`suspending ${jobId} failed: ${err}`);
        return 'suspended';
      }
      await sleep((opts.pollMs ?? 5000) * tries, opts.signal);
    }
  }
}

/** Run a claimed job and report how it ended. */
export async function runClaimed(
  served: ServeOptions,
  workspaceId: string,
  job: Job
): Promise<'done' | 'error' | 'cancelled' | 'suspended'> {
  if (job.kind === 'automation') return runAutomation(served, workspaceId, job);
  const stop = new AbortController();
  served.signal?.addEventListener('abort', () => stop.abort());
  // Everything below writes to the job through this one, with its claim.
  const api = served.api.withClaim(job.claimSeq, () => stop.abort());
  const opts: ServeOptions = { ...served, api };
  const report: Report = fields => api.report(workspaceId, job.id, fields);
  const reporter = new Reporter(report, () => stop.abort());
  const startTicking = () =>
    setInterval(() => void reporter.tick(), opts.tickMs ?? 2000);
  let ticker = startTicking();
  const say = (line: string) =>
    reporter.append(line.endsWith('\n') ? line : `${line}\n`);
  try {
    let outcome: RunOutcome | null = null;
    while (!outcome) {
      try {
        outcome = await runJob(job, {
          api,
          workspaceId,
          settings: opts.settings,
          query: opts.query,
          say,
          signal: stop.signal,
          findSession: opts.findSession,
          pollMs: opts.pollMs,
          credentialProxy: opts.credentialProxy,
          rules: opts.rules,
        });
      } catch (err) {
        if (!(err instanceof RunSuspended)) throw err;
        // No reports once the slot is given back: the job may be running
        // elsewhere by the time one arrived.
        clearInterval(ticker);
        const end = await giveBack(
          opts,
          workspaceId,
          job.id,
          err.questionId,
          reporter
        );
        if (end === 'suspended') return 'suspended';
        if (end === 'ended') {
          await discardSuspended(
            opts.settings.workRoot,
            job.id,
            shellAfterSuspend(opts, say),
            say,
            stepsAfterSuspend(opts, say)
          );
          throw new JobCancelled('the run ended while it waited');
        }
        ticker = startTicking();
      }
    }
    clearInterval(ticker);
    const logAppend = await reporter.drain();
    await report({
      status: 'done',
      result: outcome.result,
      steps: outcome.steps,
      ...(outcome.costUsd === undefined ? {} : { costUsd: outcome.costUsd }),
      ...(outcome.tokens === undefined ? {} : { tokens: outcome.tokens }),
      ...(outcome.changes ? { changes: outcome.changes } : {}),
      ...(logAppend ? { logAppend } : {}),
    });
    return 'done';
  } catch (err) {
    clearInterval(ticker);
    const logAppend = await reporter.drain();
    // Claimed again by another run: it isn't this runner's to report on.
    if (isLostClaim(err)) return 'cancelled';
    if (stop.signal.aborted || err instanceof JobCancelled) {
      // Stopped from NotesGraph: the server already has it as cancelled.
      if (logAppend) {
        await report({ logAppend }).catch(() => {});
      }
      return 'cancelled';
    }
    await report({
      status: 'error',
      error: String(err instanceof Error ? err.message : err).slice(0, 2000),
      ...(err instanceof RunFailed ? err.usage : {}),
      ...(err instanceof RunFailed && err.changes
        ? { changes: err.changes }
        : {}),
      ...(logAppend ? { logAppend } : {}),
    }).catch(() => {});
    return 'error';
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });

/**
 * Two lanes, each across the workspaces. Agent runs: up to `maxJobs` at once,
 * or what the device is set to run at once in the app ("jobs at once") when
 * it is. Automations: up to `automationJobs` at once, whatever the agent runs
 * are doing. With a lane full, nothing more of its kind is claimed, so the
 * rest stay queued. Resolves once `signal` aborts and the running jobs have
 * ended.
 */
export async function serve(opts: ServeOptions): Promise<void> {
  const log = opts.log ?? (() => {});
  const ownMax = Math.max(1, opts.maxJobs ?? 2);
  const automationLane =
    opts.automations === false ? 0 : Math.max(0, opts.automationJobs ?? 1);
  // What each workspace set this device to run at once in the app, from its
  // last claim; unset ones leave it to `ownMax`. The server also refuses an
  // agent run past its own workspace's setting, so this only decides how
  // many this runner tries for.
  const setInApp = new Map<string, number | null>();
  const maxJobs = () => {
    const set = [...setInApp.values()].filter((n): n is number => n !== null);
    return set.length ? Math.max(...set) : ownMax;
  };
  const setLimit = (workspaceId: string, limit: number | null) => {
    if (setInApp.has(workspaceId) && setInApp.get(workspaceId) === limit)
      return;
    setInApp.set(workspaceId, limit);
    log(
      limit === null
        ? `${workspaceId}: jobs at once is this runner's own (${ownMax})`
        : `${workspaceId}: jobs at once set to ${limit} in the app`
    );
  };
  const agents = new Set<Promise<unknown>>();
  const automations = new Set<Promise<unknown>>();
  // Workspaces where this runner's token may not take automation jobs (the
  // claim reveals secrets, so it needs workspace settings access): they get
  // agent jobs only, rather than no jobs at all.
  const agentOnly = new Set<string>();
  /** The kinds with a free slot that this workspace may hand out. */
  const wanted = (workspaceId: string): JobKind[] => [
    ...(agents.size < maxJobs() ? (['agent'] as const) : []),
    ...(automations.size < automationLane && !agentOnly.has(workspaceId)
      ? (['automation'] as const)
      : []),
  ];
  const claim = async (workspaceId: string, kinds: JobKind[]) => {
    try {
      return await opts.api.claim(
        workspaceId,
        opts.deviceKey,
        opts.runnerId,
        LEASE_SECONDS,
        kinds
      );
    } catch (err) {
      if (
        kinds.includes('automation') &&
        err instanceof NotesGraphError &&
        err.status === 403
      ) {
        agentOnly.add(workspaceId);
        log(
          `${workspaceId}: this token may not run automations; taking agent jobs only`
        );
        if (!kinds.includes('agent')) return null;
        return await opts.api.claim(
          workspaceId,
          opts.deviceKey,
          opts.runnerId,
          LEASE_SECONDS,
          ['agent']
        );
      }
      throw err;
    }
  };

  let sweptAt = 0;
  let sweeping: Promise<void> = Promise.resolve();
  while (!opts.signal?.aborted) {
    if (Date.now() - sweptAt > SWEEP_MS) {
      sweptAt = Date.now();
      sweeping = sweepSuspended(
        opts.settings.workRoot,
        opts.api,
        shellAfterSuspend(opts, log),
        log,
        stepsAfterSuspend(opts, log)
      ).catch(err => log(`cleaning up suspended jobs failed: ${err}`));
    }
    let claimed = false;
    let asked = false;
    for (const workspaceId of opts.workspaces) {
      if (opts.signal?.aborted) break;
      const kinds = wanted(workspaceId);
      if (!kinds.length) continue;
      asked = true;
      let job: Job | null;
      try {
        const got = await claim(workspaceId, kinds);
        if (!got) continue;
        setLimit(workspaceId, got.maxJobs);
        job = got.job;
      } catch (err) {
        log(`claim failed: ${err}`);
        await sleep(Math.min((opts.pollMs ?? 5000) * 4, 60_000), opts.signal);
        continue;
      }
      if (!job) continue;
      claimed = true;
      log(
        `claimed ${job.id} (${job.kind === 'automation' ? 'automation' : (job.model ?? 'plain')}) in ${workspaceId}`
      );
      const lane = job.kind === 'automation' ? automations : agents;
      const work = runClaimed(opts, workspaceId, job).then(
        end => log(`${end} ${job.id}`),
        err => log(`failed ${job.id}: ${err}`)
      );
      lane.add(work);
      work
        .finally(() => lane.delete(work))
        .catch(err => log(`failed ${job.id}: ${err}`));
    }
    if (!asked) {
      // Every lane is full: wait for a slot to free up, and meanwhile notice,
      // without claiming, that the device was given more in the app.
      await Promise.race([
        ...agents,
        ...automations,
        sleep(opts.pollMs ?? 5000, opts.signal),
      ]);
      for (const workspaceId of opts.workspaces) {
        if (agents.size < maxJobs() || opts.signal?.aborted) break;
        try {
          setLimit(
            workspaceId,
            await opts.api.maxJobs(workspaceId, opts.deviceKey)
          );
        } catch (err) {
          log(`reading jobs at once failed: ${err}`);
        }
      }
    } else if (!claimed) {
      await sleep(opts.pollMs ?? 5000, opts.signal);
    }
  }
  await Promise.allSettled([...agents, ...automations, sweeping]);
}
