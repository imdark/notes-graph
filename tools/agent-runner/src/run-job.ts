/**
 * Run one claimed job, as its profile describes:
 *
 *   1. automation setup: shell steps that prepare the ground (a worktree of
 *      the repo, a sources folder), before any model runs;
 *   2. Claude Code (through the Agent SDK) with NotesGraph's tools, the run's
 *      own tools, the automation's tools and, for research, OmniSeek;
 *   3. automation teardown, however the run ended.
 *
 * The cloud twin of wf's run_job for claude-code and research jobs. Every
 * line of the transcript goes through `say`, rendered as a Mac's runner
 * renders it (narrate.ts).
 */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import type {
  McpServerConfig,
  Options,
  query as sdkQuery,
} from '@anthropic-ai/claude-agent-sdk';

import { type AgentUser, type JobFiles, ownFiles } from './agent-user';
import {
  type Job,
  type ModelRoute,
  type NotesGraphApi,
  NotesGraphError,
} from './api';
import { ApprovalGate } from './approval-gate';
import {
  automationServer,
  emptyAutomation,
  jobPlaceholders,
  render,
  runSteps,
  type ShellEnv,
} from './automation';
import {
  type Available,
  availableBlock,
  listNotesTools,
  missingLine,
  probeTools,
  secretStates,
} from './available';
import {
  ChangeRecorder,
  collectChanges,
  gitBase,
  type RunChanges,
} from './changes';
import { ClaudeProcess } from './claude-process';
import type { CredentialProxy, ProxyRun } from './credential-proxy';
import { fetchGuardHooks } from './fetch-guard';
import {
  answerGitHubRequest,
  type Gh,
  ghCli,
  isGitHubRequest,
  parseGitHubRequest,
  repoFromUrl,
} from './github';
import { healthReading, isHealthCheck } from './health';
import { type ClaudeLogin, isOutOfCredit, LoginRouter } from './login-router';
import { billingDrift, modelDrift } from './model-check';
import { movedGit, restoreMoved } from './moved';
import { Narrator } from './narrate';
import { paidGate } from './paid';
import {
  commitLeftovers,
  gitFor,
  laneHooks,
  mergedCode,
  prepareWork,
  pushWork,
  workOf,
} from './plan-work';
import { PushGuard, teardownWithin } from './push-guard';
import { QueryLog } from './query-log';
import {
  permissionPrompt,
  type RunContext,
  runServer,
  steerHooks,
} from './run-tools';
import { SessionInput } from './session-input';
import { SkillLedger } from './skill-ledger';
import { skillsPlugin } from './skills';
import {
  forgetSuspended,
  readSuspended,
  resumePrompt,
  RunSuspended,
  saveSuspended,
  Suspender,
} from './suspend';
import { mergeHooks, VerifyGate } from './verify-gate';
import { SECRET_DENIES, type WfRules, wfRules } from './wf-rules';
import { jobDir } from './workdir';

export interface RunnerSettings {
  workRoot: string;
  /** The repo a code task works in, e.g. https://github.com/imdark/notes-graph. */
  repo?: string;
  repoBranch?: string;
  omniseekUrl?: string;
  omniseekToken?: string;
  /**
   * How Claude Code signs in, passed to it and nothing else: an Anthropic
   * API key or a Claude subscription token (`claude setup-token`,
   * CLAUDE_CODE_OAUTH_TOKEN). One of them is set; the key wins when both
   * are, until it is out of credit (see LoginRouter).
   */
  claudeOauthToken?: string;
  anthropicApiKey?: string;
  /**
   * Remembers across runs that the key is out of credit, so the next ones
   * start on the token. Without it each run finds out for itself.
   */
  logins?: LoginRouter;
  ghToken?: string;
  /**
   * The Headroom proxy (`headroom proxy`) Claude Code goes through when the
   * job's profile asks for compressed context. Defaults to localhost:8787.
   */
  headroomUrl?: string;
  /**
   * Whom Claude Code and the job's commands run as (RUNNER_ISOLATE=1): a user
   * that can't read this process and that the firewall lets reach only the
   * credential proxy. Unset, they run as this process does.
   */
  agentUser?: AgentUser;
}

export interface RunDeps {
  api: NotesGraphApi;
  workspaceId: string;
  settings: RunnerSettings;
  /** The SDK's query; a stand-in in tests. */
  query: typeof sdkQuery;
  /** One transcript line (or a few), as it happens. */
  say: (line: string) => void;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  /** `gh`; a stand-in in tests. */
  gh?: Gh;
  /**
   * Whether Claude Code finds a session for a working directory (the SDK's
   * getSessionInfo), to check a moved run's restored conversation.
   */
  findSession?: (sessionId: string, cwd: string) => Promise<boolean>;
  /** How often to look for an answer to an open question. */
  pollMs?: number;
  /**
   * The credential proxy, when RUNNER_CREDENTIAL_PROXY turns it on: Claude
   * Code goes out through it and holds placeholders for the keys it injects.
   */
  credentialProxy?: CredentialProxy;
  /** What a run may push and what a skill may say; a stand-in in tests. */
  rules?: WfRules;
}

/** What a run spent, reported with its end whichever way it ended. */
export interface RunUsage {
  costUsd?: number;
  tokens?: number;
}

export interface RunOutcome extends RunUsage {
  result: string;
  steps: number;
  /** What the run changed, when it changed anything. */
  changes?: RunChanges;
  /** What the run left unchecked when it stopped (see VerifyGate). */
  unverified?: string;
}

/** A run that ended in an error, with what it spent getting there. */
export class RunFailed extends Error {
  constructor(
    message: string,
    readonly usage: RunUsage,
    readonly changes?: RunChanges
  ) {
    super(message);
  }
}

const usageOf = (narrator: Narrator): RunUsage => ({
  ...(narrator.cost === null ? {} : { costUsd: narrator.cost }),
  ...(narrator.tokens === null ? {} : { tokens: narrator.tokens }),
});

/**
 * What a job asks, as wf words it (jobs.py _prompt). The note item the run
 * was started on leads as the task; the agent's instructions follow as how to
 * work on it. Led by the instructions, runs took standing ones ("work through
 * the checkboxes until all are done") for a feature to build.
 */
export const jobPrompt = (job: Job) => {
  const context = job.context.trim();
  const instructions = job.instructions.trim();
  if (!context) return job.instructions;
  if (!instructions) return job.context;
  return (
    `THE TASK - the note item this run was started on:\n${context}\n\n` +
    `HOW TO WORK ON IT - standing instructions from the agent "${job.agentName}". ` +
    'They say how to approach the task above; they are not a separate ' +
    `feature or change to make:\n${instructions}`
  );
};

/**
 * The most turns a run may take. The agent editor hides the step limit for
 * Claude agents, so most jobs carry its default (8): far too few for Claude
 * Code, where each round of tool calls is a turn. The limit is kept as a
 * floor-raised cap, a guard against a run that loops, not a budget: a code
 * task gets at least 200 turns, anything else (research) at least 150.
 * Research at 40 stopped mid-work: in the 30 days to 2026-12-16, cloud
 * research runs that finished took up to 78 turns, and four that didn't
 * were cut off at 40 while still reading sources.
 */
export const turnLimit = (job: Job): number | undefined => {
  const steps = job.maxSteps;
  if (typeof steps !== 'number' || !Number.isFinite(steps) || steps <= 0)
    return undefined;
  const floor = job.profile?.workdir === 'repo' ? 200 : 150;
  return Math.max(Math.floor(steps), floor);
};

/** Turns a run has, after reaching its limit, to write up what it found. */
export const WRAP_UP_TURNS = 10;

/** The CLI takes no budget of zero. */
const MIN_BUDGET_USD = 0.01;

/** The turns a run has from here, those before a suspension taken off. */
const turnsLeft = (
  limit: number,
  before: { turns: number; wrappingUp: boolean } | null
) =>
  !before
    ? limit
    : before.wrappingUp
      ? WRAP_UP_TURNS
      : Math.max(limit - before.turns, WRAP_UP_TURNS);

const wrapUpPrompt = (limit: number) =>
  `You have used this run's ${limit} turns, so stop gathering. In the next ` +
  'few turns, finish with what you have: save the write-up the task asked ' +
  'for, if any, then give your final answer. Say plainly what you did not ' +
  'get to.';

const OUT_OF_CREDIT_LINE =
  '! Billing: the Anthropic API key is out of credit, so this run goes on ' +
  'with the Claude subscription. Add credit in the Anthropic Console to ' +
  'bill runs to the key again.';

const SKIPPED_KEY_LINE =
  '! Billing: the Anthropic API key was out of credit a short while ago, so ' +
  'this run uses the Claude subscription.';

const OUT_OF_CREDIT_RESUME_PROMPT =
  'The run was cut off by a billing error, not by anything you did. It is ' +
  'sorted out: go on with the task from where you stopped.';

/**
 * Run one conversation with Claude Code to its end, every message to the
 * narrator. After an error result (the turn limit, the cost cap) the CLI exits
 * failing and the SDK throws "Claude Code returned an error result: …". The
 * narrator already has that result, in the person's words and with what the
 * run spent, so that throw is not the run's error.
 */
async function converse(
  deps: RunDeps,
  prompt: string,
  options: Options,
  narrator: Narrator,
  ledger: SkillLedger,
  suspender: Suspender,
  claude: ClaudeProcess,
  /** Called once the conversation is under way. */
  onStart?: () => Promise<void>
): Promise<void> {
  // Open until the run is over, background work included: see SessionInput.
  const input = new SessionInput(prompt);
  const stopInput = () => input.end();
  deps.signal.addEventListener('abort', stopInput);
  try {
    claude.query = deps.query({ prompt: input.stream(), options });
    for await (const message of claude.query) {
      // Being closed: what it still says is not part of the run.
      if (suspender.question) continue;
      if (message.type === 'system' && message.subtype === 'init') {
        await onStart?.();
        onStart = undefined;
      }
      narrator.feed(message);
      input.feed(message);
      ledger.feed(message);
      suspender.feed(message);
    }
  } catch (err) {
    // Closed on purpose, while it waited for an answer.
    if (suspender.question && !deps.signal.aborted) return;
    const why = claude.explain(err);
    const afterErrorResult =
      err instanceof Error &&
      err.message.startsWith('Claude Code returned an error result') &&
      narrator.error !== null;
    if (deps.signal.aborted || !afterErrorResult) throw why;
  } finally {
    input.end();
    deps.signal.removeEventListener('abort', stopInput);
  }
}

/** What a research agent is told when its run starts without OmniSeek. */
export const WITHOUT_OMNISEEK = `\
OmniSeek is not available in this run: the mcp__omniseek__* tools are missing.
Follow the same method with WebSearch, WebFetch and curl instead. Say at the
top of the gap ledger that OmniSeek was unavailable, and list there what it
would have reached that these tools could not (sources in other languages,
papers and PDFs, audio and video, the citation graph).`;

async function omniseek(settings: RunnerSettings, fetchImpl: typeof fetch) {
  const url = settings.omniseekUrl?.replace(/\/$/, '');
  if (!url || !settings.omniseekToken) {
    throw new Error(
      "OmniSeek isn't set up on the cloud runner (OMNISEEK_URL and OMNISEEK_TOKEN)."
    );
  }
  // The sidecar shares a 2 vCPU box and can stall past a single 5s probe while
  // busy, so give it a second, longer try before calling it down.
  let healthErr: unknown;
  for (const timeoutMs of [5000, 15000]) {
    try {
      const health = await fetchImpl(`${url}/healthz`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!health.ok) throw new Error(`HTTP ${health.status}`);
      healthErr = undefined;
      break;
    } catch (err) {
      healthErr = err;
    }
  }
  if (healthErr) {
    throw new Error(
      `OmniSeek isn't running for the cloud runner (${url}: ${healthErr}).`
    );
  }
  // /healthz can pass while /mcp refuses the runner (token, Host header), and
  // the run would then start with OmniSeek silently disconnected.
  try {
    const mcp = await fetchImpl(`${url}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${settings.omniseekToken}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'agent-runner', version: '1' },
        },
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (!mcp.ok) throw new Error(`HTTP ${mcp.status}`);
  } catch (err) {
    throw new Error(
      `OmniSeek is up but its MCP endpoint refused the cloud runner (${url}/mcp: ${err}). Check OMNISEEK_TOKEN.`
    );
  }
  return { url, token: settings.omniseekToken };
}

/** The transcript line that says which model the run is on, and why. */
export const routeLine = (route: ModelRoute) =>
  `  Model: ${route.model}, effort ${route.effort}` +
  (route.reasons?.length ? ` (${route.reasons.join('; ')})` : '') +
  '. Set the defaults on the Agents page, or put #model:<name> or #effort:<level> in the note for one run.';

export const DEFAULT_HEADROOM_URL = 'http://127.0.0.1:8787';

/**
 * Where Claude Code is to send its API calls for this run: the Headroom proxy
 * when the profile asks for it and the proxy answers, or null to call the API
 * directly. A proxy that is down is not worth failing a run over; the
 * transcript says it was skipped.
 */
export async function headroomBaseUrl(
  job: Job,
  settings: RunnerSettings,
  fetchImpl: typeof fetch,
  say: (line: string) => void
): Promise<string | null> {
  if (!job.profile?.headroom?.compressContext) return null;
  const url = (settings.headroomUrl?.trim() || DEFAULT_HEADROOM_URL).replace(
    /\/+$/,
    ''
  );
  try {
    // Any HTTP answer means the proxy is listening.
    await fetchImpl(`${url}/health`, { signal: AbortSignal.timeout(3000) });
  } catch (err) {
    say(
      `  Headroom: no proxy at ${url} (${err}), so this run's context is not compressed.`
    );
    return null;
  }
  say(`  Headroom: compressing this run's context through ${url}.`);
  return url;
}

/**
 * What a job's steps and tools run with: the runner's credentials for git and
 * the network, never the API key the model runs on.
 */
export const shellFor = (
  settings: RunnerSettings,
  jobId: string,
  dir: string,
  signal?: AbortSignal
): ShellEnv => ({
  cwd: dir,
  env: {
    PATH: process.env.PATH,
    HOME: settings.agentUser?.home ?? process.env.HOME,
    LANG: 'C.UTF-8',
    JOB_ID: jobId,
    JOB_DIR: dir,
    ...(settings.ghToken ? { GH_TOKEN: settings.ghToken } : {}),
    // The host's "no dev servers here" switch (tools/cli dev-allowed.ts):
    // a job's steps, tools and agent must see it for it to hold.
    ...(process.env.NOTESGRAPH_NO_DEV_SERVER
      ? { NOTESGRAPH_NO_DEV_SERVER: process.env.NOTESGRAPH_NO_DEV_SERVER }
      : {}),
  },
  signal,
  ...(settings.agentUser ? { user: settings.agentUser } : {}),
});

/** The question as it stands; null when the server can't be reached. */
async function answerTo(deps: RunDeps, jobId: string, questionId: string) {
  try {
    const { question } = await deps.api.getQuestion(
      deps.workspaceId,
      jobId,
      questionId
    );
    return question;
  } catch (err) {
    if (err instanceof NotesGraphError && err.status === undefined) return null;
    throw err;
  }
}

/**
 * Run a job to its end, or until it is suspended on an open question: then it
 * throws RunSuspended, its directory kept, and the next runJob for the same
 * job goes on from there.
 */
export async function runJob(job: Job, deps: RunDeps): Promise<RunOutcome> {
  const { api, workspaceId, settings, say } = deps;
  // A health check is answered from here; its script is never run.
  if (isHealthCheck(job)) {
    say('$ health check (read by the cloud runner)');
    return { result: await healthReading(settings.workRoot), steps: 0 };
  }
  // So is a Deployments request: gh runs with arguments built here.
  if (isGitHubRequest(job)) {
    const request = parseGitHubRequest(job);
    say(`$ gh: ${request.op} (run by the cloud runner)`);
    const gh = deps.gh ?? ghCli(settings.ghToken);
    return {
      result: await answerGitHubRequest(
        request,
        gh,
        repoFromUrl(settings.repo)
      ),
      steps: 0,
    };
  }
  const profile = job.profile;
  if (!profile) {
    throw new Error(
      `A ${job.model ?? 'plain'} job runs on a Mac device only; the cloud runner runs ` +
        'Claude Code, Workflow and Research agents.'
    );
  }
  // Suspended here on a question: nothing to do until it is answered.
  const before = await readSuspended(settings.workRoot, job.id);
  const answer = before
    ? await answerTo(deps, job.id, before.question.id)
    : null;
  if (before && !answer?.answeredAt) throw new RunSuspended(before.question.id);

  const automation = profile.automation ?? emptyAutomation;
  const fetchImpl = deps.fetchImpl ?? fetch;
  // Research starts with or without OmniSeek: when the sidecar is down, not
  // set up or refuses the runner, the run goes on with its other tools and
  // says so, to the person and to the agent.
  let seek: Awaited<ReturnType<typeof omniseek>> | null = null;
  let seekMissing: string | null = null;
  if (profile.mcpServers.includes('omniseek')) {
    try {
      seek = await omniseek(settings, fetchImpl);
    } catch (err) {
      seekMissing = err instanceof Error ? err.message : String(err);
    }
  }
  if (
    automation.setup.some(step => step.run.includes('{repo}')) &&
    !settings.repo
  ) {
    throw new Error('The cloud runner has no repo to work in (RUNNER_REPO).');
  }

  say(`$ claude … (${job.model}, job ${job.id}, cloud)`);
  say(
    '  Claude can read and write your notes, and will ask you in NotesGraph when it needs something.'
  );
  if (seekMissing) {
    say(
      `  ${seekMissing} This run goes on without it, on web search and page reads.`
    );
  }

  const user = settings.agentUser;
  const files = user?.files ?? ownFiles;
  const workdir = await jobDir(settings.workRoot, job.id, !!before, user);
  const cache = join(settings.workRoot, 'cache');
  await mkdir(cache, { recursive: true });
  const values = {
    ...jobPlaceholders(
      job.id,
      workdir.path,
      cache,
      settings.repo,
      settings.repoBranch ?? 'main'
    ),
    // What the job asks, for a step that turns it into something (a ticket).
    prompt_file: join(workdir.path, 'prompt.md'),
  };
  await files.write(values.prompt_file, jobPrompt(job));
  // What the job is about, for the ticket's title (`wf agent prepare-task`
  // reads it from the job directory): the note item, not the instructions.
  if (job.title?.trim()) {
    await files.write(join(workdir.path, 'title.txt'), job.title.trim());
  }
  const shell = shellFor(settings, job.id, workdir.path, deps.signal);

  const abortController = new AbortController();
  deps.signal.addEventListener('abort', () => abortController.abort());
  const claude = new ClaudeProcess(user?.wrap);
  const suspender = new Suspender(
    job.suspendAfterMs ?? null,
    () => claude.close(),
    before?.turns
  );
  const ctx: RunContext = {
    api,
    workspaceId,
    jobId: job.id,
    signal: deps.signal,
    pollMs: deps.pollMs,
    suspender,
    decisions: before?.decisions,
    granted: answer?.allowed ? before?.question.tool : null,
    paidApproved: new Set(before?.paidApproved),
    files,
  };
  const ledger = new SkillLedger(use =>
    api.recordSkillUse(workspaceId, job.id, use)
  );
  // Research runs only, with or without OmniSeek up.
  const queryLog = profile.mcpServers.includes('omniseek')
    ? new QueryLog(!!job.movedFrom, before?.lookups, before?.research, files)
    : undefined;
  const rules = deps.rules ?? wfRules;
  const pushes = new PushGuard(ctx, rules, shell.env, before?.pushes, user);
  if (before?.question.push) {
    pushes.answered(before.question.push, answer?.answer);
  }
  let proxied = null as ProxyRun | null;
  const signIn = (proxy: CredentialProxy) => {
    proxied = proxy.register(job.id, say);
    say(
      '  Credential proxy: API keys are added on the way out; this run holds placeholders.'
    );
    return proxied;
  };
  let suspended = false;
  try {
    // Shut in, the job's own steps and tools have no other way out either.
    if (user && deps.credentialProxy) {
      Object.assign(shell.env, signIn(deps.credentialProxy).env);
    }
    if (!before) await runSteps('setup', automation.setup, values, shell, say);
    const handed = await handedOver(workdir.path, files);
    const skills = await skillsPlugin(
      profile.skills ?? [],
      workdir.path,
      fetchImpl,
      say,
      api,
      rules.withoutGrants,
      files
    );
    const plugins = [...(handed.plugins ?? []), ...(skills ? [skills] : [])];
    let cwd =
      before?.cwd ??
      handed.cwd ??
      render(automation.cwd ?? '{job_dir}', values);
    // A run moved here from another device (its laptop was shut) goes on
    // from that device's last checkpoint: its work, its conversation.
    const moved =
      job.movedFrom && !before
        ? await restoreMoved(job, handed.prompt ?? jobPrompt(job), {
            api,
            workspaceId,
            jobDir: workdir.path,
            cwd,
            repo: settings.repo,
            say,
            findSession: deps.findSession,
            files,
            git: movedGit(shell),
            ...(user ? { configDir: join(user.home, '.claude') } : {}),
          })
        : null;
    if (moved) cwd = moved.cwd;
    // Tools and teardown work where the agent does.
    shell.env.AGENT_CWD = cwd;
    // A plan step's code: its own branch, the earlier steps' work merged.
    // Before the base is taken, so the run's changes are its own alone.
    const work = workOf(job.work);
    const git = gitFor(shell);
    // A bare mirror's worktree doesn't know the default branch, which is what
    // a push is measured against.
    if (!before) await git(cwd, ['remote', 'set-head', 'origin', '--auto']);
    // A moved run's checkout already has the earlier steps' work in it.
    const unmerged = moved ? 'origin/HEAD' : await gitBase(cwd);
    const top = before
      ? before.top
      : work
        ? await prepareWork(cwd, work, git, say)
        : null;
    const reviews =
      !before &&
      !!work?.merge.length &&
      !work.branch &&
      (await mergedCode(cwd, top ?? cwd, unmerged, git));
    // Where the run starts from, to say later what it committed and changed:
    // for a moved run, where the first device started it.
    const base = before
      ? (before.base ?? undefined)
      : (moved?.base ?? (await gitBase(cwd, shell)));

    const approvals = new ApprovalGate(profile.gates ?? [], before?.approvals);
    // Its answer came while the run was suspended, so ask_user never got it.
    if (before?.question.kind === 'question' && !before.question.push) {
      approvals.answered(
        answer?.answer,
        before.question.approves,
        before.question.to
      );
    }
    const mcpServers: Record<string, McpServerConfig> = {};
    if (profile.mcpServers.includes('notesgraph')) {
      mcpServers.notesgraph = {
        type: 'http',
        url: `${api.url}/api/workspaces/${workspaceId}/mcp`,
        // The run's own token, not the runner's, which could stop other runs
        // and claim their secrets. Naming the run lets NotesGraph link its
        // edits' stamps to it.
        headers: {
          Authorization: `Bearer ${job.runToken ?? api.token}`,
          'X-NotesGraph-Run': job.id,
        },
        timeout: profile.toolTimeoutMs,
      };
    }
    if (profile.mcpServers.includes('run')) {
      mcpServers.run = runServer(ctx, queryLog, approvals);
    }
    if (seek) {
      mcpServers.omniseek = {
        type: 'http',
        url: `${seek.url}/mcp`,
        headers: { Authorization: `Bearer ${seek.token}` },
        timeout: profile.toolTimeoutMs,
      };
    }
    // The automation's tools are the profile owner's own commands: allowed
    // without asking, like NotesGraph's. A paid one asks from inside.
    const allowedTools = [...profile.allowedTools];
    if (automation.tools.length) {
      mcpServers.automation = automationServer(
        automation.tools,
        values,
        shell,
        say,
        paidGate(ctx, say)
      );
      allowedTools.push('mcp__automation');
    }

    // Headroom is reached directly (local, plain HTTP) and would pass the
    // run's placeholder key on to the API, so a proxied run goes without it.
    let headroom: string | null = null;
    if (!deps.credentialProxy) {
      headroom = await headroomBaseUrl(job, settings, fetchImpl, say);
    } else if (job.profile?.headroom?.compressContext) {
      say(
        "  Headroom: skipped, because it would send the credential proxy's placeholder key to the API; this run's context is not compressed."
      );
    }
    const route = profile.routing;
    if (route) say(routeLine(route));

    const maxTurns = turnLimit(job);
    const gate = new VerifyGate(cwd, before ? before.gate : { reviews }, files);
    // The conversation a suspended run goes on in, if it is still there.
    const session =
      before?.sessionId &&
      (await deps.findSession?.(before.sessionId, cwd).catch(() => false))
        ? before.sessionId
        : undefined;
    if (before && !session)
      say("! The run's conversation is gone, so it starts over in its files.");
    if (deps.credentialProxy && !proxied) signIn(deps.credentialProxy);
    const logins = settings.logins ?? new LoginRouter(settings);
    let login = logins.pick();
    if (login === 'token' && logins.canFallBack) say(SKIPPED_KEY_LINE);
    /** Claude Code's env on a sign-in: that one credential and no other. */
    const envFor = (as: ClaudeLogin) => {
      const env: Record<string, string | undefined> = {
        ...shell.env,
        ...logins.env(as),
        ...(headroom ? { ANTHROPIC_BASE_URL: headroom } : {}),
        MCP_TOOL_TIMEOUT: String(profile.toolTimeoutMs),
        // Last, so a placeholder replaces the real key it stands for.
        ...proxied?.env,
      };
      // Claude Code takes a key over a token, a placeholder for one too.
      if (as === 'token') delete env.ANTHROPIC_API_KEY;
      return env;
    };
    const env = envFor(login);
    const notes = mcpServers.notesgraph as
      | { url: string; headers?: Record<string, string> }
      | undefined;
    const [tools, notesTools] = await Promise.all([
      probeTools(
        automation.requires ?? [],
        profile.surroundings?.commands ?? [],
        shell
      ),
      notes && listNotesTools(notes, fetchImpl, deps.signal),
    ]);
    const here: Available = {
      device: profile.surroundings?.device,
      tools,
      servers: Object.keys(mcpServers),
      notesTools,
      profileTools: automation.tools.map(t => t.name),
      secrets: secretStates(profile.surroundings?.secrets ?? [], env),
    };
    const missing = missingLine(here);
    if (missing) say(missing);
    let options: Options = {
      cwd,
      ...((session ?? moved?.resume)
        ? { resume: session ?? moved?.resume }
        : {}),
      ...(maxTurns ? { maxTurns: turnsLeft(maxTurns, before) } : {}),
      ...(route
        ? {
            model: route.model,
            effort: route.effort,
            ...(route.fallbackModel
              ? { fallbackModel: route.fallbackModel }
              : {}),
          }
        : {}),
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        append: [
          profile.systemPrompt,
          ...(seekMissing ? [WITHOUT_OMNISEEK] : []),
          availableBlock(here),
        ].join('\n\n'),
      },
      allowedTools,
      canUseTool: permissionPrompt(ctx),
      // What the person sends the run from NotesGraph while it works, no
      // more fetches from a site that keeps failing, no gated tool before
      // the person approves, and no stopping on failing checks or open
      // research gaps until MAX_ROUNDS.
      hooks: mergeHooks(
        steerHooks(ctx),
        fetchGuardHooks(),
        approvals.hooks(),
        gate.hooks(),
        queryLog?.hooks() ?? {},
        work && top ? laneHooks(cwd, top, work) : {},
        pushes.hooks(work?.branch ? cwd : null)
      ),
      mcpServers,
      strictMcpConfig: true,
      // Nothing from the runner's own settings or CLAUDE.md files; the profile is the agent.
      settingSources: [],
      settings: { permissions: { deny: SECRET_DENIES } },
      abortController,
      ...(suspender.afterMs === null && !user
        ? {}
        : { spawnClaudeCodeProcess: claude.spawn }),
      // The CLI counts from this start, so what the run spent before a
      // suspension comes off its cap.
      ...(job.maxCostUsd
        ? {
            maxBudgetUsd: Math.max(
              job.maxCostUsd - (before?.costUsd ?? 0),
              MIN_BUDGET_USD
            ),
          }
        : {}),
      ...(plugins.length
        ? { plugins: plugins.map(path => ({ type: 'local' as const, path })) }
        : {}),
      env,
    };

    const recorder = new ChangeRecorder(cwd, before?.changes);
    const narrator = new Narrator(say, maxTurns, recorder);
    let prompt = moved?.prompt ?? handed.prompt ?? jobPrompt(job);
    if (before && answer) {
      narrator.resume(before.turns);
      prompt = resumePrompt(before, answer, session ? undefined : prompt);
      await forgetSuspended(settings.workRoot, job.id);
    }
    let wrappingUp = before?.wrappingUp ?? false;
    // Sent back in its last few turns, a run would end with no answer at all.
    const endLoops = () => {
      gate.wrappingUp = true;
      if (queryLog) queryLog.wrappingUp = true;
    };
    if (wrappingUp) endLoops();
    /** One conversation; throws RunSuspended if it was closed on a question. */
    const talk = async (
      text: string,
      how: Options,
      onStart?: () => Promise<void>
    ) => {
      await converse(
        deps,
        text,
        how,
        narrator,
        ledger,
        suspender,
        claude,
        onStart
      );
      const { question } = suspender;
      if (!question || deps.signal.aborted) return;
      if (claude.spentAtClose) narrator.spent(claude.spentAtClose);
      await saveSuspended(settings.workRoot, {
        version: 1,
        jobId: job.id,
        workspaceId,
        question,
        suspendedAt: Date.now(),
        sessionId: narrator.sessionId,
        cwd,
        top,
        base: base ?? null,
        turns: suspender.turns,
        wrappingUp,
        costUsd: narrator.cost,
        tokens: narrator.tokens,
        decisions: ctx.decisions ?? 0,
        paidApproved: [...(ctx.paidApproved ?? [])],
        lookups: queryLog?.lookups,
        research: queryLog?.loop(),
        approvals: approvals.state(),
        pushes: pushes.state(),
        changes: recorder.state(),
        gate: gate.state(),
        teardown: { steps: automation.teardown, values },
      });
      suspended = true;
      throw new RunSuspended(question.id);
    };
    await talk(prompt, options, async () => {
      if (before)
        narrator.carry(
          { costUsd: before.costUsd ?? 0, tokens: before.tokens ?? 0 },
          await claude.spent()
        );
    });
    // The key's balance is its own, and it can run out while the subscription
    // beside it still works: the run goes on with the token, from where it
    // stopped when it had got anywhere.
    if (
      login === 'key' &&
      logins.canFallBack &&
      isOutOfCredit(narrator.error) &&
      !deps.signal.aborted
    ) {
      logins.keyOutOfCredit();
      login = 'token';
      say(OUT_OF_CREDIT_LINE);
      const resume =
        narrator.sessionId &&
        (await deps.findSession?.(narrator.sessionId, cwd).catch(() => false))
          ? narrator.sessionId
          : undefined;
      options = {
        ...options,
        env: envFor(login),
        ...(resume ? { resume } : {}),
      };
      if (resume) narrator.wrapUp();
      await talk(resume ? OUT_OF_CREDIT_RESUME_PROMPT : prompt, options);
    }
    // Stopped by the limit, a run has found things: rather than lose them,
    // it goes on in the same session for an answer from what it has.
    if (
      maxTurns &&
      !wrappingUp &&
      narrator.hitTurnLimit &&
      narrator.sessionId &&
      !deps.signal.aborted
    ) {
      say(
        `! Reached the ${maxTurns}-turn limit: asking for a final answer from what it found`
      );
      narrator.wrapUp();
      wrappingUp = true;
      endLoops();
      await talk(wrapUpPrompt(maxTurns), {
        ...options,
        resume: narrator.sessionId,
        maxTurns: WRAP_UP_TURNS,
      });
    }
    const cutShort = wrappingUp && narrator.result !== null;
    narrator.finish();
    const drift = modelDrift(route, narrator.model, narrator.modelsUsed);
    if (drift) say(`! Model: ${drift}`);
    const billing = billingDrift(
      !settings.anthropicApiKey && !!settings.claudeOauthToken,
      narrator.apiKeySource
    );
    if (billing) say(`! Billing: ${billing}`);
    if (work) await commitLeftovers(cwd, work, git, say);
    // Before teardown, which may remove the checkout.
    const changes = await collectChanges(recorder, cwd, base, shell);
    if (narrator.result !== null) {
      // The plan would take the verdict and go on: it has to fail here.
      if (gate.unbackedPass(narrator.result)) {
        throw new RunFailed(
          `the review passed code it did not check: ${gate.problems(narrator.result).join('; ')}`,
          usageOf(narrator),
          changes
        );
      }
      // The next step gets this work from the branch, so it has to be up.
      if (work?.branch) await pushes.mayPush(cwd);
      if (work) await pushWork(cwd, work, git, say);
      const unverified = gate.unverified;
      if (unverified) say(`! Not verified: ${unverified}`);
      const open = queryLog?.leftOpen();
      if (open) say(`! Open gaps: ${open}`);
      const result =
        narrator.result +
        (cutShort
          ? `\n\nCut short: the run reached its ${maxTurns}-turn ` +
            'limit, so this answer covers what it found by then.'
          : '') +
        (open ? `\n\nOpen gaps: ${open}.` : '');
      return {
        result: unverified
          ? `${result}\n\nNot verified: ${unverified}.`
          : result,
        steps: narrator.steps,
        ...usageOf(narrator),
        ...(changes ? { changes } : {}),
        ...(unverified ? { unverified } : {}),
      };
    }
    throw new RunFailed(
      narrator.error ?? 'the run ended without a result',
      usageOf(narrator),
      changes
    );
  } finally {
    // Shut in, teardown still needs its way out.
    if (!user) proxied?.dispose();
    try {
      await ledger.flush();
      if (!suspended) {
        await queryLog?.save((name, bytes) =>
          api.uploadArtifact(workspaceId, job.id, name, bytes)
        );
        await runSteps(
          'teardown',
          await teardownWithin(
            automation.teardown,
            [shell.env.AGENT_CWD, join(workdir.path, 'repo')].filter(
              (folder): folder is string => !!folder
            ),
            pushes,
            gitFor(shell),
            (name, bytes) =>
              api.uploadArtifact(workspaceId, job.id, name, bytes),
            say
          ),
          values,
          { ...shell, signal: undefined },
          say
        ).catch(() => {});
        await workdir.dispose().catch(() => {});
      }
    } finally {
      if (user) proxied?.dispose();
    }
  }
}

/**
 * What setup handed over for the agent, if a step wrote it: where to start,
 * the prompt to give (`wf ai`'s, for a task), plugins to load (its skills).
 * See `wf agent prepare-task`.
 */
interface HandOver {
  cwd?: string;
  prompt?: string;
  plugins?: string[];
}

async function handedOver(jobDir: string, files: JobFiles): Promise<HandOver> {
  let raw: string;
  try {
    raw = (await files.read(join(jobDir, 'automation.json'))).toString('utf8');
  } catch {
    return {};
  }
  const data = JSON.parse(raw) as Record<string, unknown>;
  return {
    cwd: typeof data.cwd === 'string' && data.cwd ? data.cwd : undefined,
    prompt:
      typeof data.prompt === 'string' && data.prompt.trim()
        ? data.prompt
        : undefined,
    plugins: Array.isArray(data.plugins)
      ? data.plugins.filter((p): p is string => typeof p === 'string')
      : undefined,
  };
}
