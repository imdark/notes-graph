import { randomBytes } from 'node:crypto';

import {
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type {
  Prisma,
  RegistryJob,
  RegistryJobArtifact,
  RegistryJobQuestion,
} from '@prisma/client';

// See the note in service.ts: a plain HttpException is reported as a 500 by
// the global filter, so bad input has to be a UserFriendlyError.
import {
  ActionForbidden,
  BadRequest,
  Config,
  EventBus,
  NotFound,
  OneMB,
} from '../../base';
import { agentRunTokenName, runTokenName } from '../../core/auth';
import { WorkspaceBlobStorage } from '../../core/storage';
import { Models } from '../../models';
import {
  type CreateRegistryJobInput,
  DECISION_KIND,
  HANDOFF_KIND,
  JOB_TERMINAL,
  type JobKind,
  type JobState,
  leaseLapseMarker,
  QUESTION_KINDS,
  type QuestionKind,
  ReportRefused,
  STEER_KIND,
} from '../../models/registry-job';
import { withHeadroom } from '../headroom';
import { AgentMemoryService } from './agent-memory';
import {
  type AgentProfile,
  alwaysAsks,
  MAX_DETAIL,
  parseAccess,
  profileFor,
  WEB_READING_MODELS,
} from './agent-profiles';
import { AgentRules, withAgentRules } from './agent-rules';
import { type CatchUp, catchUpText, jobCatchUp } from './catch-up';
import { assertClaim, orConflict, parseClaim } from './claim';
import { WAITING_LIMITS } from './config';
import { mayShareRun, sameStart } from './duplicate-starts';
import { JobGates } from './job-gates';
import { grantFor, libraryRefId } from './library/refs';
import { type ModelRoute, parseRoute, routeModel } from './model-router';
import { AgentPushService } from './push';
import { quotesRules } from './rule-quotes';
import { quietLimits, type RunKind } from './run-progress';
import {
  type DeclaredNeeds,
  declaredNeeds,
  type RunSurroundings,
  surroundings,
} from './run-surroundings';
import { isSessionLimit, sessionLimitRunAfter } from './session-limit';
import { SkillNoteService } from './skill-notes';
import { JobTaskClaims } from './task-claims';
import { readsPublicWeb } from './web-read';

declare global {
  interface Events {
    /** A runner claimed a device job and is starting it. */
    'registry.job.started': {
      workspaceId: string;
      jobId: string;
      agentId: string;
      deviceKey: string;
      kind: string;
    };
    /** A device job reached done, error or cancelled. */
    'registry.job.finished': {
      workspaceId: string;
      jobId: string;
      agentId: string;
      deviceKey: string;
      kind: string;
      status: string;
      result: string | null;
      error: string | null;
      /** Its tasks' statuses as the run left them, before they were handed back. */
      taskStatuses?: Record<string, string>;
    };
  }
}

/** What a run's answer must be, when whoever started it said. */
export interface JobOutputSpec {
  /** JSON Schema of the structured answer. */
  schema?: Record<string, unknown>;
  /** Names or URLs already known, to leave out of the answer. */
  exclusion?: string[];
}

/** Wire shape for a job. Epoch seconds, matching the device DTO. */
/** The server's own runner's device: it runs each job afresh. */
export const CLOUD_RUNNER_KEY = 'cloud';

export interface JobDto {
  id: string;
  /** 'agent' or 'automation'; see JOB_KINDS. */
  kind: string;
  /** What an automation job runs; null for an agent run. */
  payload: unknown;
  /**
   * The ended job this one follows up: the runner (wf agent serve) resumes
   * that run's Claude session in the worktree it left. Null for a fresh run.
   */
  continues: string | null;
  /**
   * The moved job this one goes on from: its runner restores that job's
   * newest checkpoint (`GET /jobs/:movedFrom/checkpoint`) before starting.
   */
  movedFrom: string | null;
  /** On a `moved` job: the job it goes on as. */
  movedTo: string | null;
  /**
   * On a running job: the device the person asked to move it to. Its runner
   * stops the agent, uploads a last checkpoint and reports `moved`.
   */
  moveTo: string | null;
  /** The newest checkpoint the runner uploaded: its number and when. */
  checkpointSeq: number | null;
  checkpointAt: number | null;
  deviceKey: string;
  agentId: string;
  agentName: string;
  instructions: string;
  context: string;
  model: string | null;
  tools: unknown[];
  maxSteps: number;
  targetKind: string | null;
  docId: string | null;
  blockId: string | null;
  /** What the run is about; null when neither the starter nor the agent named it. */
  title: string | null;
  /** Task blocks in `docId` the run is on; see task-claims.ts. */
  taskIds: string[];
  status: string;
  /**
   * The run's latest lifecycle record: its status, or 'waiting' while it runs
   * with a question open to the person, and since when. Reads and listings
   * only; absent for a run without a record.
   */
  state?: string;
  stateSince?: number;
  result: string | null;
  error: string | null;
  steps: number;
  /** What the run cost (USD) and the tokens it used, once its runner says. */
  costUsd: number | null;
  tokens: number | null;
  /** The run stops once it has spent this much (USD); null for no cap. */
  maxCostUsd: number | null;
  /** The agent's permission level; null for its profile's own tool list. */
  access: string | null;
  /** Device-side tmux session the run is in, for `tmux attach -t`. */
  tmuxSession: string | null;
  claimedBy: string | null;
  /** Which claim holds the job; its runner sends it back with each report. */
  claimSeq: number;
  /** A queued job waits until this (the session limit's reset), if set. */
  runAfter: number | null;
  /**
   * When the runner holding a running job must next report by. Past it, the
   * runner has gone quiet (crashed, asleep, offline) and the job is waiting
   * to be claimed again.
   */
  leaseExpiresAt: number | null;
  /** "Allow all": every permission the run asks is allowed without asking. */
  allowAllTools: boolean;
  /** The automation whose run queued this agent job; null otherwise. */
  startedByAutomation: string | null;
  /** The plan run and step this run carries out, when a plan queued it. */
  planRunId: string | null;
  planStepId: string | null;
  /** The run this one was started from. */
  parentJobId: string | null;
  /** For a plan step that changes code: its branch, merges and paths. */
  work: unknown;
  /**
   * Transcript text from absolute offset `logFrom` to `logEnd`. Omitted from
   * listings, which would otherwise ship every job's transcript at once.
   */
  log?: string;
  logFrom?: number;
  logEnd?: number;
  /** Everything the run has asked, open ones last. Single-job reads only. */
  questions?: QuestionDto[];
  /** What the person sent the run while it worked. Single-job reads only. */
  steers?: SteerDto[];
  /** The run's decision log, oldest first. Single-job reads only. */
  decisions?: RunDecisionDto[];
  /** Files the run sent back (previews, renders). Single-job reads only. */
  artifacts?: ArtifactDto[];
  /**
   * What the run changed (notes, file edits, git diff and commits), as its
   * runner recorded it; null before it ended or from an older runner.
   * Single-job reads only: a diff can be large.
   */
  changes?: unknown;
  /**
   * How to run it, for the runner that claimed it (see agent-profiles.ts);
   * null for a model that isn't a Claude agent. Claims only.
   */
  profile?: AgentProfile | null;
  /**
   * How long the runner lets a question go unanswered before it suspends the
   * run; null never to. Claims only.
   */
  suspendAfterMs?: number | null;
  /** Whether the run is suspended, waiting for an answer with no slot. */
  suspended: boolean;
  /**
   * For an automation: the workspace secrets its code may read, by name.
   * Claims only, so a secret's value never sits in the job row.
   */
  secrets?: Record<string, string>;
  /**
   * For an agent run whose runner asked for one: the run's own access token,
   * for what the agent itself calls. It may act on this run only (see
   * core/auth/run-permissions.ts). Claims only, like `secrets`.
   */
  runToken?: string;
  /**
   * How its starter rated the ended run: 'up' or 'down', with an optional
   * note; null until they do.
   */
  rating: { value: 'up' | 'down'; note: string | null; at: number } | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /**
   * In the answer to a start: a run already doing the same was there, and
   * this is it. No run was added.
   */
  shared?: boolean;
}

export interface QuestionDto {
  id: string;
  kind: string;
  text: string;
  detail: string | null;
  /** For a question: choices offered; empty means free text only. */
  options: string[];
  /**
   * Blob keys of the job's artifacts shown with the question: a preview the
   * person approves or sends back. Fetched at
   * `/api/workspaces/:workspaceId/blobs/:key`.
   */
  attachments: string[];
  answer: string | null;
  allowed: boolean | null;
  createdAt: number;
  answeredAt: number | null;
}

/** A file the run sent back (see RegistryJobArtifact). */
export interface ArtifactDto {
  id: string;
  key: string;
  name: string;
  mime: string;
  size: number;
  /** Where to fetch it, relative to the server. */
  url: string;
  createdAt: number;
}

export const artifactUrl = (workspaceId: string, key: string) =>
  `/api/workspaces/${workspaceId}/blobs/${encodeURIComponent(key)}`;

export function toArtifactDto(artifact: RegistryJobArtifact): ArtifactDto {
  return {
    id: artifact.id,
    key: artifact.key,
    name: artifact.name,
    mime: artifact.mime,
    size: artifact.size,
    url: artifactUrl(artifact.workspaceId, artifact.key),
    createdAt: artifact.createdAt.getTime() / 1000,
  };
}

export function toQuestionDto(question: RegistryJobQuestion): QuestionDto {
  return {
    id: question.id,
    kind: question.kind,
    text: question.text,
    detail: question.detail,
    options: question.options ?? [],
    attachments: question.attachments ?? [],
    answer: question.answer,
    allowed: question.allowed,
    createdAt: question.createdAt.getTime() / 1000,
    answeredAt: question.answeredAt
      ? question.answeredAt.getTime() / 1000
      : null,
  };
}

/** A message sent to a running job; `deliveredAt` once its runner took it. */
export interface SteerDto {
  id: string;
  text: string;
  createdAt: number;
  deliveredAt: number | null;
}

export function toSteerDto(steer: RegistryJobQuestion): SteerDto {
  return {
    id: steer.id,
    text: steer.text,
    createdAt: steer.createdAt.getTime() / 1000,
    deliveredAt: steer.answeredAt ? steer.answeredAt.getTime() / 1000 : null,
  };
}

/** Where a run's question goes, as a QuestionRouter decides. */
export type RoutedQuestion =
  | { to: 'user' }
  | { refuse: string }
  /** Answered by another run: `by` names who, for the log. */
  | { handOff: string };

/**
 * Something that decides where some runs' questions go: the plan conductor,
 * for its steps (a role says whom it may ask). The registry can't depend on
 * plans, so the conductor registers itself (routeQuestionsWith).
 */
export interface QuestionRouter {
  /** Where a question from this job goes; null when it is not this router's job. */
  route(job: RegistryJob, to: string | null): Promise<RoutedQuestion | null>;
  /** Start the run that answers a handed-off question. */
  handOff(
    job: RegistryJob,
    question: RegistryJobQuestion,
    to: string | null
  ): Promise<void>;
}

/** A row of the run's decision log (see DECISION_KIND). */
export interface RunDecisionDto {
  id: string;
  decision: string;
  why: string;
  evidence: string | null;
  result: string | null;
  at: number;
}

export function toRunDecisionDto(row: RegistryJobQuestion): RunDecisionDto {
  let detail: Record<string, unknown> = {};
  try {
    detail = JSON.parse(row.detail ?? '{}') ?? {};
  } catch {
    // A row is only written by logDecision; a bad one still shows its text.
  }
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    id: row.id,
    decision: row.text,
    why: text(detail.why) ?? '',
    evidence: text(detail.evidence),
    result: text(detail.result),
    at: row.createdAt.getTime() / 1000,
  };
}

export interface JobDtoOptions {
  /** Include the transcript, starting at this absolute offset (0 = all kept). */
  logFrom?: number;
  questions?: RegistryJobQuestion[];
  artifacts?: RegistryJobArtifact[];
  state?: JobState;
}

export function toJobDto(
  job: RegistryJob,
  options: JobDtoOptions = {}
): JobDto {
  return {
    id: job.id,
    kind: job.kind,
    payload: job.payload ?? null,
    continues: job.continues ?? null,
    movedFrom: job.movedFrom ?? null,
    movedTo: job.movedTo ?? null,
    moveTo: job.moveTo ?? null,
    checkpointSeq: job.checkpointSeq ?? null,
    checkpointAt: job.checkpointAt ? job.checkpointAt.getTime() / 1000 : null,
    deviceKey: job.deviceKey,
    agentId: job.agentId,
    agentName: job.agentName,
    instructions: job.instructions,
    context: job.context,
    model: job.model,
    tools: (job.tools ?? []) as unknown[],
    maxSteps: job.maxSteps,
    targetKind: job.targetKind,
    docId: job.docId,
    blockId: job.blockId,
    title: job.title,
    taskIds: job.taskIds ?? [],
    status: job.status,
    suspended: !!job.suspendedOn,
    ...(options.state
      ? {
          state: options.state.state,
          stateSince: options.state.since.getTime() / 1000,
        }
      : {}),
    result: job.result,
    error: job.error,
    steps: job.steps,
    costUsd: job.costUsd,
    tokens: job.tokens,
    maxCostUsd: job.maxCostUsd,
    access: job.access,
    tmuxSession: job.tmuxSession,
    claimedBy: job.claimedBy,
    claimSeq: job.claimSeq,
    runAfter: job.runAfter ? job.runAfter.getTime() / 1000 : null,
    leaseExpiresAt: job.leaseExpiresAt
      ? job.leaseExpiresAt.getTime() / 1000
      : null,
    allowAllTools: job.allowAllTools,
    startedByAutomation: job.startedByAutomation ?? null,
    planRunId: job.planRunId ?? null,
    planStepId: job.planStepId ?? null,
    parentJobId: job.parentJobId ?? null,
    work: job.work ?? null,
    ...(options.logFrom === undefined
      ? {}
      : { ...sliceLog(job, options.logFrom), changes: job.changes ?? null }),
    // Steers and decisions share the questions table but are no question:
    // anything reading `questions` for what the run waits on must not see them.
    ...(options.questions
      ? {
          questions: options.questions
            .filter(q => q.kind !== STEER_KIND && q.kind !== DECISION_KIND)
            .map(toQuestionDto),
          steers: options.questions
            .filter(q => q.kind === STEER_KIND)
            .map(toSteerDto),
          decisions: options.questions
            .filter(q => q.kind === DECISION_KIND)
            .map(toRunDecisionDto),
        }
      : {}),
    rating:
      (job.rating === 'up' || job.rating === 'down') && job.ratedAt
        ? {
            value: job.rating,
            note: job.ratingNote ?? null,
            at: job.ratedAt.getTime() / 1000,
          }
        : null,
    createdAt: job.createdAt.getTime() / 1000,
    startedAt: job.startedAt ? job.startedAt.getTime() / 1000 : null,
    finishedAt: job.finishedAt ? job.finishedAt.getTime() / 1000 : null,
  };
}

/**
 * The part of a job's transcript at or after `from`.
 *
 * Offsets count code points, not UTF-16 units, because that is what
 * Postgres LENGTH() counts when the append trims the head; counting JS
 * string length instead would drift by one per emoji.
 */
function sliceLog(job: RegistryJob, from: number) {
  const chars = Array.from(job.log);
  const start = Math.max(0, Math.floor(from) - job.logDropped);
  return {
    log: chars.slice(start).join(''),
    logFrom: job.logDropped + start,
    logEnd: job.logDropped + chars.length,
  };
}

/** Most a run's recorded changes may take, as JSON; runners cap below it. */
export const MAX_CHANGES_BYTES = 200_000;

/**
 * Most one artifact may weigh: the raw body parser's own limit (server.ts),
 * and enough for a 720p preview of a few minutes. A final render that is
 * bigger stays on the device and the run says where.
 */
export const MAX_ARTIFACT_BYTES = 100 * OneMB;
/** Previews a run may send; iterating past this is a run that won't converge. */
export const MAX_ARTIFACTS_PER_JOB = 40;
/** Files shown with one question. */
const MAX_ATTACHMENTS = 6;

/** A file name safe for a blob key: one segment, plain characters, short. */
export function safeArtifactName(name: unknown): string {
  const base = String(name ?? '')
    .split(/[\\/]/)
    .at(-1)
    ?.normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return base || 'artifact';
}

const MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  srt: 'text/plain',
  json: 'application/json',
  md: 'text/markdown',
  txt: 'text/plain',
};

export function mimeFromName(name: string): string | undefined {
  const ext = name.split('.').pop()?.toLowerCase();
  return ext ? MIME_BY_EXT[ext] : undefined;
}

/** A question's attachments: trimmed keys, de-duplicated, capped. */
function parseAttachments(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    const key = String(item ?? '').trim();
    if (key && !key.includes('/')) seen.add(key);
    if (seen.size >= MAX_ATTACHMENTS) break;
  }
  return [...seen];
}

const jsonBytes = (value: unknown) =>
  Buffer.byteLength(JSON.stringify(value), 'utf8');

/**
 * A runner's `changes`, kept within MAX_CHANGES_BYTES: the patch goes first
 * (the stat and commits still say what changed), then the file edits.
 * Anything that isn't an object is dropped.
 */
export function capChanges(
  value: unknown
): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const changes = { ...(value as Record<string, unknown>) };
  if (jsonBytes(changes) <= MAX_CHANGES_BYTES) return changes;
  const git = changes.git;
  if (git && typeof git === 'object' && !Array.isArray(git)) {
    changes.git = { ...git, patch: '', truncated: true };
    if (jsonBytes(changes) <= MAX_CHANGES_BYTES) return changes;
  }
  changes.files = [];
  changes.filesDropped = true;
  return jsonBytes(changes) <= MAX_CHANGES_BYTES ? changes : undefined;
}

const MAX_INSTRUCTIONS = 20_000;
const MAX_QUESTION = 4_000;
const MAX_ANSWER = 20_000;
const MAX_OPTIONS = 10;
const MAX_OPTION = 500;
/** Most of a rating's note kept: a sentence or two on what went wrong. */
const MAX_RATING_NOTE = 2000;
/** Most of each field of a decision-log row kept: one row is a few lines. */
const MAX_DECISION_FIELD = 2000;
/** Most runs one catch-up reads besides its own: each comes with its log. */
const MAX_CATCH_UP_RUNS = 20;
/**
 * The most runs that may stand above one an agent starts, so a chain holds at
 * most four. Automations that call each other have their own limit
 * (MAX_CALL_DEPTH).
 */
export const MAX_RUN_ANCESTORS = 3;

// The run's own tools only talk back to NotesGraph: naming the run, asking
// the person something, logging a decision. A runner that still puts them to
// the user (one started before they were pre-approved) gets them allowed here
// instead.
const ALWAYS_ALLOWED_PERMISSIONS = new Set([
  'Allow mcp__run__set_title?',
  'Allow mcp__run__ask_user?',
  'Allow mcp__run__log_decision?',
]);

/**
 * How long past its lease a running job's runner may be before the run's log
 * says it was lost. A little slack, so a runner renewing a moment late (or a
 * clock a second off) isn't reported as gone.
 */
const LEASE_LAPSE_GRACE_MS = 30_000;

/**
 * How long a run may sit queued before its log asks whether anything on the
 * device is listening, and how recently that device's runner must have asked
 * for work to count as listening (runners poll every few seconds).
 */
const UNCLAIMED_AFTER_MS = 60_000;
const RUNNER_QUIET_MS = 2 * 60_000;

/**
 * The transcript line for a queued run that no runner is picking up. `marker`
 * is part of it so the note is written once per job.
 */
function unclaimedNote(
  job: RegistryJob,
  host: string,
  runnerSeenAt: Date | null
) {
  const marker = `Nothing on ${job.deviceKey} is picking up runs`;
  const seen = runnerSeenAt
    ? `its runner last asked for work at ${runnerSeenAt.toISOString()}`
    : 'no runner there has asked for work since this was first tracked';
  const where = host ? ` on ${host}` : '';
  const note =
    `⏳ ${marker}: ${seen}. Start one with \`wf agent serve\`${where} ` +
    `(or restart it if it stopped); this run starts as soon as it does.`;
  return { marker, note };
}

/**
 * The transcript line for a run whose runner stopped reporting. `marker` is
 * part of it so the note is written once per lapsed lease.
 */
function leaseLapsedNote(job: RegistryJob, lease: Date) {
  const marker = leaseLapseMarker(lease);
  const runner = job.claimedBy ? `The runner (${job.claimedBy})` : 'The runner';
  const resume = job.checkpointSeq
    ? `from its last checkpoint (#${job.checkpointSeq})`
    : 'from the beginning';
  // Most often a laptop that went to sleep (a Mac can claim a run in a
  // Power Nap wake and sleep again before its first report): the run is
  // paused, not lost, and goes on when the machine wakes.
  const note =
    `⚠ Lost contact with ${job.deviceKey}. ${runner} stopped reporting ` +
    `and its ${marker}: the machine is most likely asleep or offline, or ` +
    `the runner crashed or was stopped. If that runner reports again, the ` +
    `run goes on where it was and this log says so; if another runner on ` +
    `${job.deviceKey} picks it up, it carries the run on ${resume}. To go ` +
    `on without it, move the run to the cloud (Continue in the cloud on its ` +
    `log), or stop it.`;
  return { marker, note };
}

/** Most a checkpoint may weigh: the raw body parser's limit, as for artifacts. */
export const MAX_CHECKPOINT_BYTES = 100 * OneMB;

/** How long an ended run's checkpoint is kept, as wf keeps its own. */
export const CHECKPOINT_KEEP_DAYS = 14;

/**
 * How long a runner asked to hand its job over has to send its last
 * checkpoint and report `moved`. Past it the job moves from the newest
 * checkpoint it sent; a runner from before moves never answers.
 */
export const MOVE_WAIT_MS = 90_000;

/**
 * Jobs the server starts for itself (monitors, health checks, chat turns,
 * GitHub requests) have an agent id with a prefix: they aren't a person's
 * run, and something waits on each by its id, so they are never moved.
 */
const isSystemJob = (job: RegistryJob) => job.agentId.includes(':');

/** What a moved run's budget is: what is left of its cap, never nothing. */
export function remainingCap(job: {
  maxCostUsd: number | null;
  costUsd: number | null;
}): number | null {
  if (job.maxCostUsd === null) return null;
  const left = job.maxCostUsd - (job.costUsd ?? 0);
  return Math.max(0.01, Math.round(left * 10_000) / 10_000);
}

/** A question's choices: trimmed, non-empty, de-duplicated and capped. */
function parseOptions(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const options = value
    .map(option =>
      String(option ?? '')
        .trim()
        .slice(0, MAX_OPTION)
    )
    .filter(Boolean);
  return [...new Set(options)].slice(0, MAX_OPTIONS);
}
const MAX_CONTEXT = 200_000;
const MAX_TITLE = 200;
const MAX_TASKS = 200;

/** The task block ids a job is on: strings, de-duplicated and capped. */
function parseTaskIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const ids = value
    .filter((id): id is string => typeof id === 'string')
    .map(id => id.trim().slice(0, 200))
    .filter(Boolean);
  return [...new Set(ids)].slice(0, MAX_TASKS);
}

/** A positive amount of dollars, or null for none. */
function parseUsd(value: unknown): number | null {
  const usd = Number(value);
  return value !== null &&
    value !== undefined &&
    value !== '' &&
    Number.isFinite(usd) &&
    usd > 0
    ? Math.round(usd * 10_000) / 10_000
    : null;
}

/** The first moment of the current calendar month, UTC. */
export function monthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** A GitHub repo as owner/name, as in its pull request URLs. */
export const parseRepoName = (value: unknown): string | null =>
  typeof value === 'string' && /^[\w.-]+\/[\w.-]+$/.test(value.trim())
    ? value.trim()
    : null;

/**
 * A git branch name, as `git check-ref-format --branch` would take it,
 * near enough: the shell commands it ends up in quote it as well.
 */
export const parseBranchName = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return /^[\w][\w./-]*$/.test(name) &&
    !name.includes('..') &&
    !name.endsWith('/') &&
    !name.endsWith('.lock') &&
    name.length <= 200
    ? name
    : null;
};

/** A repo's branches as the Deployments screen ships it. */
export interface DeployRepoDto {
  repo: string;
  /** Where its pull requests merge. */
  baseBranch: string;
  /** What prod deploys from. */
  deployBranch: string;
}

export interface AgentBudgetDto {
  /** Null: no budget, runs are never refused for cost. */
  monthlyUsd: number | null;
  /** What this month's runs have cost so far. */
  spentUsd: number;
  /** The month counted, as YYYY-MM (UTC). */
  month: string;
}

/** Longest window, in days, a spend report covers. */
const MAX_SPEND_DAYS = 120;
/** Ended runs read for one spend report. */
const MAX_SPEND_RUNS = 5000;

/** What one ended run used, for spend reports grouped on the client. */
export interface SpentRunDto {
  docId: string | null;
  status: string;
  createdAt: string;
  /** Claim to end; null when it was never claimed. */
  durationMs: number | null;
  costUsd: number | null;
  tokens: number | null;
}

/** A run title on one line, or null when there is nothing left of it. */
function parseTitle(value: unknown): string | null {
  const title = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TITLE);
  return title || null;
}

/** "90 minutes", "1 hour", "24 hours": how long a run may wait, in words. */
function waitText(minutes: number): string {
  const [n, unit] =
    minutes % 60 === 0 ? [minutes / 60, 'hour'] : [minutes, 'minute'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

/** How long past its timeout a run's token stays good: reports can lag. */
const RUN_TOKEN_MARGIN_SECONDS = 120;
/**
 * How long an agent run's token is good for. A run has no timeout, so this is
 * only for one whose end is never heard of; every other token goes when its
 * run ends, moves or is claimed again.
 */
const AGENT_TOKEN_DAYS = 7;

/**
 * Dispatching agent work to registered devices.
 *
 * Enqueue is the only privileged direction: it makes someone else's machine
 * run something. Claiming and reporting are the device's own side of a job
 * it was already given.
 */
@Injectable()
export class RegistryJobService {
  private readonly logger = new Logger(RegistryJobService.name);

  constructor(
    private readonly models: Models,
    @Optional() private readonly push?: AgentPushService,
    @Optional() private readonly event?: EventBus,
    @Optional() private readonly tasks?: JobTaskClaims,
    @Optional() private readonly rules?: AgentRules,
    @Optional() private readonly skillNotes?: SkillNoteService,
    @Optional() private readonly memory?: AgentMemoryService,
    @Optional() private readonly gates?: JobGates,
    @Optional() private readonly blobStorage?: WorkspaceBlobStorage,
    @Optional() private readonly config?: Config
  ) {}

  private router?: QuestionRouter;

  /** Let `router` decide where its runs' questions go (see QuestionRouter). */
  routeQuestionsWith(router: QuestionRouter) {
    this.router = router;
  }

  /** Where a run's files go; absent only in tests built without storage. */
  private get blobs(): WorkspaceBlobStorage {
    if (!this.blobStorage) {
      throw new BadRequest('This server keeps no files for agent runs');
    }
    return this.blobStorage;
  }

  /**
   * An admin-only device (the prod host, whose runner has a shell there) runs
   * work only for server admins: every way onto it (agent runs, monitors,
   * triage, health checks, automations) comes through here as the person it
   * runs for.
   */
  private async assertMayRunOn(
    device: { adminOnly: boolean; name: string },
    userId: string
  ) {
    if (
      device.adminOnly &&
      !(await this.models.userFeature.has(userId, 'administrator'))
    ) {
      throw new ActionForbidden(
        `Only a server admin can run agents on '${device.name}'.`
      );
    }
  }

  /** Push without holding up the request it rides on, or failing it. */
  private notify(send: (push: AgentPushService) => Promise<void>) {
    if (!this.push) return;
    send(this.push).catch(err => {
      this.logger.warn(`agent push failed: ${err}`);
    });
  }

  async enqueue(
    workspaceId: string,
    userId: string,
    deviceKey: string,
    body: Record<string, unknown>,
    /**
     * Who queued it, as the server knows it rather than as the body says:
     * the automation whose run token made the request.
     */
    origin: {
      automationId?: string | null;
      /** The plan step this job carries out: only the conductor says so. */
      plan?: {
        runId: string;
        stepId: string;
        parentJobId?: string | null;
        work?: Prisma.InputJsonValue | null;
      };
      /**
       * The run that asked for this one with start_agent_run. Kept only when
       * it is a run of this workspace: it is what a catch-up lists under it.
       */
      parentJobId?: string | null;
      /**
       * An agent asked for this run (start_agent_run), so MAX_RUN_ANCESTORS
       * applies. Runs the server starts after another (a research review, a
       * hand-off answer) keep their parent without it: they start no others.
       */
      limitChain?: boolean;
      /**
       * The question this run answers (a plan hand-off): its final message
       * is the answer. Kept in the job's payload; only the conductor says so.
       */
      answers?: { jobId: string; questionId: string };
      /** What start_agent_run asked of the answer; kept in the payload. */
      output?: JobOutputSpec | null;
    } = {}
  ): Promise<JobDto> {
    const device = await this.models.registryDevice.get(workspaceId, deviceKey);
    if (!device) {
      throw new BadRequest(`No device '${deviceKey}' in this workspace`);
    }
    // Registering a device is not consent to run code on it. That is a
    // separate opt-in, and it is checked here rather than in the UI so a
    // direct API call cannot skip it.
    if (!device.agentTarget) {
      throw new BadRequest(
        `Device '${deviceKey}' is not an agent target. Re-register it with agent execution allowed.`
      );
    }
    await this.assertMayRunOn(device, userId);

    const instructions = String(body.instructions ?? '').trim();
    if (!instructions) {
      throw new BadRequest('instructions are required');
    }
    if (instructions.length > MAX_INSTRUCTIONS) {
      throw new BadRequest(
        `instructions exceed ${MAX_INSTRUCTIONS} characters`
      );
    }
    const context = String(body.context ?? '');
    if (context.length > MAX_CONTEXT) {
      throw new BadRequest(`context exceeds ${MAX_CONTEXT} characters`);
    }

    await this.checkBudget(workspaceId);
    const forked = await this.forkedJob(workspaceId, body.forkOf);
    // What a person allowed their run goes to their own fork of it only; a
    // read-only run's fork is read-only whoever asks.
    const ownFork = forked?.createdBy === userId;
    const access = parseAccess(
      forked
        ? ownFork || forked.access === 'read'
          ? forked.access
          : null
        : body.access
    );
    const skills =
      forked && Array.isArray(forked.skills) ? forked.skills : body.skills;

    // A device that hit its session limit can't run anything until it
    // resets, so a job asked for meanwhile waits with the others.
    const runAfter = await this.models.registryJob.heldUntil(
      workspaceId,
      deviceKey
    );

    const docId = body.docId ? String(body.docId) : null;
    const agentId = String(body.agentId ?? '');
    const followed = await this.followedJob(
      workspaceId,
      deviceKey,
      body.continues
    );
    const continues = followed?.id ?? null;
    const parent = origin.parentJobId
      ? await this.models.registryJob.get(workspaceId, origin.parentJobId)
      : null;
    if (parent && origin.limitChain) {
      await this.assertChainMayGrow(workspaceId, parent.id);
    }
    // A gate (an automation's prestart hook) may need to see the job before
    // any runner can take it.
    const held =
      (await this.gates?.holds({ workspaceId, agentId, deviceKey })) ?? false;
    const input: CreateRegistryJobInput = {
      workspaceId,
      deviceKey,
      status: held ? 'held' : 'queued',
      agentId,
      agentName: String(body.agentName ?? 'agent').slice(0, 200),
      instructions,
      context,
      model: body.model ? String(body.model) : null,
      tools: (Array.isArray(body.tools) ? body.tools : []) as never,
      maxSteps: Number(body.maxSteps ?? 8),
      targetKind: body.targetKind ? String(body.targetKind) : null,
      docId,
      blockId: body.blockId ? String(body.blockId) : null,
      title: parseTitle(body.title),
      // Tasks are blocks of the job's note; without one there is nowhere to
      // find them.
      taskIds: docId ? parseTaskIds(body.taskIds) : [],
      skills: Array.isArray(skills) ? skills.map(String) : null,
      createdBy: userId,
      runAfter,
      maxCostUsd: parseUsd(body.maxCostUsd),
      access,
      continues,
      startedByAutomation: origin.automationId ?? null,
      planRunId: origin.plan?.runId ?? null,
      planStepId: origin.plan?.stepId ?? null,
      parentJobId: origin.plan?.parentJobId ?? parent?.id ?? null,
      work: origin.plan?.work ?? null,
      ...(origin.answers
        ? { payload: { answers: origin.answers } }
        : forked
          ? { payload: { forkOf: forked.id } }
          : origin.output
            ? { payload: { output: origin.output as Prisma.InputJsonObject } }
            : {}),
    };
    const placed = await this.models.registryJob.createInLine(input, {
      maxWaiting: this.limit('maxWaitingRuns'),
      same: mayShareRun(input) ? job => sameStart(job, input) : null,
    });
    if (placed.outcome === 'full') {
      throw new BadRequest(
        `${placed.waiting} runs are already waiting for '${deviceKey}', the most ` +
          'that may. Start this one once some have run, cancel one that is ' +
          'waiting, or pick another device.'
      );
    }
    const { job } = placed;
    if (placed.outcome === 'shared') {
      this.logger.log(`a second start of job ${job.id} shares its run`);
      return { ...toJobDto(job), shared: true };
    }
    // Full access is "Allow all" from the start. So is a follow-up of a run
    // that was given Allow all, when the same person asks for it: it builds
    // on that run's work and would otherwise ask for every tool again. A
    // fork has what its run has.
    const inheritsAllowAll =
      (!!followed?.allowAllTools && followed.createdBy === userId) ||
      (!!forked?.allowAllTools && ownFork);
    if (access === 'full' || inheritsAllowAll) {
      await this.models.registryJob.allowAllTools(job.id, userId);
      job.allowAllTools = true;
    }

    this.logger.log(
      `queued job ${job.id} for ${workspaceId}/${deviceKey}` +
        (runAfter ? ` (held until ${runAfter.toISOString()})` : '') +
        (held ? ' (held for its prestart hooks)' : '')
    );
    await this.tasks?.queued(job);
    if (held && this.gates) {
      try {
        await this.gates.start(job);
      } catch (err) {
        const failed = await this.failHeld(
          workspaceId,
          job.id,
          `Couldn't start its prestart hooks: ${(err as Error).message}`
        );
        return toJobDto(failed ?? job);
      }
    }
    return toJobDto(job);
  }

  /**
   * Refuse a run that `starterId` asks for when it would have more than
   * MAX_RUN_ANCESTORS runs above it. A moved run, and a follow-up no run
   * started, are the run they go on from, so that link is walked but not
   * counted. A plan step's parent is the step before it, not its starter: the
   * plan began that chain.
   */
  private async assertChainMayGrow(workspaceId: string, starterId: string) {
    const seen = new Set<string>();
    let ancestors = 1;
    let next: string | null = starterId;
    while (next && !seen.has(next)) {
      seen.add(next);
      const job = await this.models.registryJob.startLinks(workspaceId, next);
      if (!job || job.planStepId) break;
      if (job.parentJobId && !seen.has(job.parentJobId)) ancestors++;
      if (ancestors > MAX_RUN_ANCESTORS) {
        throw new BadRequest(
          `this run is ${MAX_RUN_ANCESTORS} starts below the first run of its chain, ` +
            'the most allowed, so it may not start another. Do the work in ' +
            'this run, or say in your answer what is left for the run that ' +
            'started you.'
        );
      }
      next = job.parentJobId ?? job.movedFrom ?? job.continues;
    }
  }

  /**
   * A held job's hooks passed: queue it for a runner, with the instructions
   * or context they rewrote, if any.
   */
  async releaseHeld(
    workspaceId: string,
    id: string,
    changes: { instructions?: string; context?: string } = {},
    note?: string
  ): Promise<RegistryJob | null> {
    const job = await this.models.registryJob.leaveHeld(
      workspaceId,
      id,
      { status: 'queued', ...changes },
      note
    );
    if (job) this.logger.log(`job ${id} released by its prestart hooks`);
    return job;
  }

  /**
   * A held job may not run: it fails without a runner seeing it, handing its
   * tasks back like any job that ends.
   */
  async failHeld(
    workspaceId: string,
    id: string,
    error: string
  ): Promise<RegistryJob | null> {
    const job = await this.models.registryJob.leaveHeld(
      workspaceId,
      id,
      { status: 'error', error },
      `⛔ ${error}\n`
    );
    if (!job) return null;
    this.logger.log(`job ${id} blocked: ${error}`);
    await this.ended(job);
    return job;
  }

  /** A limit on the waiting line; null when it is set to 0, for none. */
  private limit(name: keyof typeof WAITING_LIMITS): number | null {
    return (this.config?.registry?.[name] ?? WAITING_LIMITS[name]) || null;
  }

  /**
   * Refuse the runs that waited longer than a run may and never started, so
   * whoever asked hears of it and their tasks go back. A run that has started
   * is left alone however long it takes. Returns how many were refused.
   */
  async refuseOverdue(now = new Date()): Promise<number> {
    const minutes = this.limit('maxWaitMinutes');
    if (minutes === null) return 0;
    const cutoff = new Date(now.getTime() - minutes * 60_000);
    let refused = 0;
    for (const { id, deviceKey } of await this.models.registryJob.listOverdue(
      cutoff
    )) {
      const error =
        `It waited ${waitText(minutes)} for a free slot on '${deviceKey}', ` +
        'the longest a run may wait, and never started. Check that the ' +
        'device is on and its runner is going, or start it on another device.';
      try {
        const job = await this.models.registryJob.refuseOverdue(
          id,
          cutoff,
          error,
          `⛔ ${error}\n`
        );
        if (!job) continue;
        refused++;
        this.logger.log(`job ${id} refused: ${error}`);
        await this.ended(job);
      } catch (err) {
        this.logger.warn(`refusing overdue job ${id} failed: ${err}`);
      }
    }
    return refused;
  }

  /**
   * An end hook found that a run which ended done didn't do its job: it is
   * failed after the fact. Nothing is re-announced, so the hooks that end
   * runs don't run on it twice.
   */
  async failAfterEnd(
    workspaceId: string,
    id: string,
    error: string
  ): Promise<RegistryJob | null> {
    return this.models.registryJob.failAfterEnd(
      workspaceId,
      id,
      error,
      `⛔ ${error}\n`
    );
  }

  /** Set a job's tasks to these statuses, by block id; see JobTaskClaims.set. */
  async setTaskStatuses(
    job: RegistryJob,
    statuses: Record<string, string>
  ): Promise<string[]> {
    return (await this.tasks?.set(job, statuses)) ?? [];
  }

  /**
   * Queue an automation's code for a device. Same consent as an agent run:
   * code only goes to a device registered as an agent target. With
   * `runAfter`, no runner gets it before then (a retry's wait).
   */
  async enqueueAutomation(
    workspaceId: string,
    userId: string,
    deviceKey: string,
    automation: { id: string; name: string },
    payload: Prisma.InputJsonValue,
    runAfter: Date | null = null
  ): Promise<RegistryJob> {
    const device = await this.models.registryDevice.get(workspaceId, deviceKey);
    if (!device) {
      throw new BadRequest(`No device '${deviceKey}' in this workspace`);
    }
    if (!device.agentTarget) {
      throw new BadRequest(
        `Device '${deviceKey}' is not an agent target. Re-register it with agent execution allowed.`
      );
    }
    await this.assertMayRunOn(device, userId);
    const job = await this.models.registryJob.create({
      workspaceId,
      deviceKey,
      agentId: automation.id,
      agentName: automation.name.slice(0, 200),
      instructions: `Run automation "${automation.name}"`,
      context: '',
      title: automation.name,
      createdBy: userId,
      kind: 'automation',
      payload,
      runAfter,
    });
    this.logger.log(
      `queued automation job ${job.id} for ${workspaceId}/${deviceKey}` +
        (runAfter ? ` (held until ${runAfter.toISOString()})` : '')
    );
    return job;
  }

  async get(
    workspaceId: string,
    id: string,
    logFrom?: number
  ): Promise<JobDto | null> {
    let job = await this.models.registryJob.get(workspaceId, id);
    if (!job) return null;
    job = await this.finishStaleMove(job);
    job = await this.noteLostRunner(job);
    job = await this.noteUnclaimed(job);
    // Questions travel with the transcript: both are what a viewer of one
    // run needs, and neither belongs in a listing.
    const questions =
      logFrom === undefined
        ? undefined
        : await this.models.registryJob.listQuestions(id);
    const artifacts =
      logFrom === undefined
        ? undefined
        : await this.models.registryJob.listArtifacts(id);
    const state = (await this.models.registryJob.latestStates([id])).get(id);
    return toJobDto(job, { logFrom, questions, artifacts, state });
  }

  /**
   * How long each kind of run may go here with no side effects, from the
   * workspace's past runs (run-progress.ts).
   */
  async quietLimits(workspaceId: string): Promise<Record<RunKind, number>> {
    return quietLimits(
      await this.models.registryJob.recentRunLengths(workspaceId)
    );
  }

  /**
   * A run and the runs it started, as a catch-up (catch-up.ts): what waits
   * on the person, each thread's tag, one next move. Null for no such run.
   */
  async catchUp(
    workspaceId: string,
    jobId: string
  ): Promise<{ catchUp: CatchUp; text: string } | null> {
    // Whole logs: a thread's tag comes from its side effects.
    const job = await this.get(workspaceId, jobId, 0);
    if (!job) return null;
    const rows = await this.models.registryJob.list(workspaceId, {
      parentJobId: jobId,
      limit: MAX_CATCH_UP_RUNS,
    });
    const started: JobDto[] = [];
    for (const row of rows.reverse()) {
      const child = await this.get(workspaceId, row.id, 0);
      if (child) started.push(child);
    }
    const catchUp = jobCatchUp(job, started, {
      quietLimits: await this.quietLimits(workspaceId),
    });
    return { catchUp, text: catchUpText(catchUp) };
  }

  /**
   * A running job sends a file back: a preview to approve, a filmstrip, the
   * final render. The bytes go to the workspace's blob storage under a key of
   * their own (one path segment, as the blob route wants), the row to the job.
   */
  async addArtifact(
    workspaceId: string,
    jobId: string,
    name: string,
    bytes: Buffer,
    claimed?: unknown
  ): Promise<ArtifactDto> {
    const claim = parseClaim(claimed);
    const job = await this.runningJob(workspaceId, jobId);
    assertClaim(job, claim);
    if (job.status !== 'running') {
      throw new BadRequest(`Job '${jobId}' is ${job.status}, not running`);
    }
    if (bytes.length === 0) {
      throw new BadRequest('The file is empty');
    }
    if (bytes.length > MAX_ARTIFACT_BYTES) {
      throw new BadRequest(
        `The file is ${Math.round(bytes.length / OneMB)} MB; artifacts are capped at ${MAX_ARTIFACT_BYTES / OneMB} MB. Send a shorter or lower-resolution preview.`
      );
    }
    const count = await this.models.registryJob.countArtifacts(jobId);
    if (count >= MAX_ARTIFACTS_PER_JOB) {
      throw new BadRequest(
        `This run already sent ${count} files; at most ${MAX_ARTIFACTS_PER_JOB} per run.`
      );
    }
    const safeName = safeArtifactName(name);
    const key = `agent-${jobId.slice(0, 8)}-${randomBytes(5).toString('hex')}-${safeName}`;
    await this.blobs.put(workspaceId, key, bytes);
    const stored = await this.blobs.get(workspaceId, key);
    const mime =
      stored.metadata?.contentType ??
      mimeFromName(safeName) ??
      'application/octet-stream';
    const artifact = await this.keepingBlob(
      workspaceId,
      key,
      this.models.registryJob.addArtifact(
        {
          jobId,
          workspaceId,
          key,
          name: safeName,
          mime,
          size: bytes.length,
        },
        claim
      )
    );
    this.logger.log(
      `job ${jobId} sent artifact ${safeName} (${Math.round(bytes.length / 1024)} KB)`
    );
    return toArtifactDto(artifact);
  }

  async listArtifacts(
    workspaceId: string,
    jobId: string
  ): Promise<ArtifactDto[]> {
    await this.runningJob(workspaceId, jobId);
    const artifacts = await this.models.registryJob.listArtifacts(jobId);
    return artifacts.map(toArtifactDto);
  }

  /**
   * A running job whose runner stopped renewing its lease would otherwise
   * sit silent until a runner claims it again — possibly never, with nothing
   * in its log to say why. Write that into the log when someone looks.
   */
  private async noteLostRunner(job: RegistryJob): Promise<RegistryJob> {
    const lease = job.leaseExpiresAt;
    if (
      job.status !== 'running' ||
      !lease ||
      lease.getTime() + LEASE_LAPSE_GRACE_MS > Date.now()
    ) {
      return job;
    }
    const { marker, note } = leaseLapsedNote(job, lease);
    // Its own line, even when the last report ended mid-line.
    const text = `${job.log && !job.log.endsWith('\n') ? '\n' : ''}${note}\n`;
    const written = await this.models.registryJob.noteLeaseLapsed(
      job.id,
      lease,
      marker,
      text
    );
    if (!written) return job;
    this.logger.warn(
      `job ${job.id} on ${job.workspaceId}/${job.deviceKey}: runner ` +
        `${job.claimedBy ?? '?'} lost (lease ran out ${lease.toISOString()})`
    );
    return (await this.models.registryJob.get(job.workspaceId, job.id)) ?? job;
  }

  /**
   * A queued run on a device whose runner isn't asking for work just waits,
   * with an empty log. Say so, and how to start one, when someone looks.
   * A run held back to a later time (a session limit) is waiting on purpose.
   */
  private async noteUnclaimed(job: RegistryJob): Promise<RegistryJob> {
    const now = Date.now();
    if (
      job.status !== 'queued' ||
      job.createdAt.getTime() + UNCLAIMED_AFTER_MS > now ||
      (job.runAfter && job.runAfter.getTime() > now)
    ) {
      return job;
    }
    const device = await this.models.registryDevice.get(
      job.workspaceId,
      job.deviceKey
    );
    // No device row: the server's own cloud runner, which isn't polled for.
    if (!device) return job;
    const seen = device.runnerSeenAt;
    if (seen && seen.getTime() + RUNNER_QUIET_MS > now) return job;
    const { marker, note } = unclaimedNote(job, device.host, seen);
    const text = `${job.log && !job.log.endsWith('\n') ? '\n' : ''}${note}\n`;
    if (!(await this.models.registryJob.noteUnclaimed(job.id, marker, text))) {
      return job;
    }
    return (await this.models.registryJob.get(job.workspaceId, job.id)) ?? job;
  }

  async list(
    workspaceId: string,
    deviceKey?: string,
    status?: string,
    options: {
      kind?: string;
      finishedSince?: Date;
      createdSince?: Date;
      createdUntil?: Date;
      docId?: string;
      agentId?: string;
      text?: string;
      limit?: number;
    } = {}
  ): Promise<JobDto[]> {
    const jobs = await this.models.registryJob.list(workspaceId, {
      deviceKey,
      status,
      kind: options.kind,
      finishedSince: options.finishedSince,
      createdSince: options.createdSince,
      createdUntil: options.createdUntil,
      docId: options.docId,
      agentId: options.agentId,
      text: options.text,
      limit: options.limit,
    });
    const states = await this.models.registryJob.latestStates(
      jobs.map(job => job.id)
    );
    return jobs.map(job => toJobDto(job, { state: states.get(job.id) }));
  }

  /**
   * The job a follow-up continues, checked: one of this workspace's, ended,
   * and on the device the follow-up goes to, since only that device has the
   * run's session and worktree. The cloud runner can't resume a session.
   */
  private async followedJob(
    workspaceId: string,
    deviceKey: string,
    value: unknown
  ) {
    if (value === undefined || value === null || value === '') return null;
    const id = String(value);
    if (deviceKey === CLOUD_RUNNER_KEY) {
      throw new BadRequest(
        "The cloud runner can't resume a run's session; continue it from its transcript instead."
      );
    }
    const earlier = await this.models.registryJob.get(workspaceId, id);
    if (!earlier) {
      throw new BadRequest(`No job '${id}' in this workspace to follow up`);
    }
    if (!['done', 'error', 'cancelled'].includes(earlier.status)) {
      throw new BadRequest(
        `Job '${id}' hasn't ended yet: tell it more from its log instead`
      );
    }
    if (earlier.deviceKey !== deviceKey) {
      throw new BadRequest(
        `Job '${id}' ran on ${earlier.deviceKey}: follow it up there, where its session and files are`
      );
    }
    return earlier;
  }

  /**
   * The run a side chat's turn is a fork of, in any state: its permissions
   * are read from its row, so the asker can't claim others for it.
   */
  private async forkedJob(workspaceId: string, value: unknown) {
    if (value === undefined || value === null || value === '') return null;
    const id = String(value);
    const job = await this.models.registryJob.get(workspaceId, id);
    if (!job) {
      throw new BadRequest(`No job '${id}' in this workspace to fork`);
    }
    return job;
  }

  /**
   * What a job changed, in full: notes created and edited, files, and its
   * git work with the patch, which the run's list entry leaves out. The
   * patch is how work a run never pushed can still be recovered.
   */
  async changes(workspaceId: string, id: string): Promise<unknown> {
    const job = await this.models.registryJob.get(workspaceId, id);
    if (!job) throw new NotFoundException(`No job '${id}' in this workspace`);
    return job.changes ?? null;
  }

  /** Every question still waiting across the workspace's runs: Needs you. */
  async openQuestions(workspaceId: string) {
    const rows = await this.models.registryJob.openQuestions(workspaceId);
    return rows.map(({ job, ...question }) => ({
      ...toQuestionDto(question),
      job: {
        id: job.id,
        title: job.title,
        agentId: job.agentId,
        agentName: job.agentName,
        deviceKey: job.deviceKey,
        status: job.status,
        docId: job.docId,
        blockId: job.blockId,
        createdAt: job.createdAt.getTime() / 1000,
      },
    }));
  }

  /**
   * Queue a job again as it was asked for: the same device, agent, brief,
   * note and limits, as a new job. Its transcript, outcome and changes
   * aren't carried over.
   */
  async rerun(
    workspaceId: string,
    userId: string,
    id: string
  ): Promise<JobDto> {
    const job = await this.models.registryJob.get(workspaceId, id);
    if (!job) throw new NotFoundException(`No job '${id}' in this workspace`);
    if (job.kind !== 'agent') {
      throw new BadRequest('Only agent runs can be run again from here.');
    }
    return this.enqueue(
      workspaceId,
      userId,
      job.deviceKey,
      {
        agentId: job.agentId,
        agentName: job.agentName,
        instructions: job.instructions,
        context: job.context,
        model: job.model,
        tools: job.tools,
        skills: job.skills,
        maxSteps: job.maxSteps,
        maxCostUsd: job.maxCostUsd,
        access: job.access,
        targetKind: job.targetKind,
        docId: job.docId,
        blockId: job.blockId,
        title: job.title,
        taskIds: job.taskIds,
      },
      // Still that automation's brief, so still listed though on no note.
      { automationId: job.startedByAutomation }
    );
  }

  /** How a device's job runner stands: when it last asked for work, its build, its load. */
  async runnerStatus(workspaceId: string, deviceKey: string) {
    const device = await this.models.registryDevice.get(workspaceId, deviceKey);
    if (!device) {
      throw new NotFoundException(`No device '${deviceKey}' in this workspace`);
    }
    const [running, queued] = await Promise.all([
      this.models.registryJob.list(workspaceId, {
        deviceKey,
        status: 'running',
        limit: 100,
      }),
      this.models.registryJob.list(workspaceId, {
        deviceKey,
        status: 'queued',
        limit: 100,
      }),
    ]);
    return {
      deviceKey,
      seenAt: device.runnerSeenAt ? device.runnerSeenAt.getTime() / 1000 : null,
      version: device.runnerVersion ?? null,
      maxJobs: device.maxJobs ?? null,
      running: running.length,
      queued: queued.length,
    };
  }

  async claim(
    workspaceId: string,
    deviceKey: string,
    runnerId: string,
    leaseSeconds?: number,
    kinds?: readonly JobKind[]
  ): Promise<JobDto | null> {
    return (
      await this.claimNext(
        workspaceId,
        deviceKey,
        runnerId,
        leaseSeconds,
        kinds
      )
    ).job;
  }

  /**
   * A runner's claim: the next job, if the device has a free slot, and how
   * many jobs the device may run at once (null: the runner's own setting),
   * so a runner can follow what was set in the app.
   *
   * The limit counts agent runs holding a live lease on the device, from
   * every runner on it. A run waiting on its starter holds its slot until its
   * runner suspends it.
   * Automations don't count, and are handed out whatever it says.
   */
  async claimNext(
    workspaceId: string,
    deviceKey: string,
    runnerId: string,
    leaseSeconds?: number,
    kinds?: readonly JobKind[],
    /** What the runner says it is (its build), shown as the device's runner. */
    runnerVersion?: string | null,
    /** Whose token an agent run gets: the runner's user, if it asked for one. */
    runTokenFor?: string | null
  ): Promise<{ job: JobDto | null; maxJobs: number | null }> {
    // Asking is what "a runner is listening" means, whether or not there is
    // work to hand out. Best effort: never fail a claim over it.
    try {
      await this.models.registryDevice.touchRunner(
        workspaceId,
        deviceKey,
        runnerVersion
      );
    } catch (err) {
      this.logger.warn(`touchRunner failed: ${err}`);
    }
    // Runs moved here whose own runner won't hand them over (its machine
    // went to sleep, say) are queued here now, so this claim can take them.
    try {
      await this.finishStaleMovesTo(workspaceId, deviceKey);
    } catch (err) {
      this.logger.warn(`moving stale runs to ${deviceKey} failed: ${err}`);
    }
    // Best effort too: unread, the runner's own limit still holds.
    let maxJobs: number | null = null;
    try {
      const device = await this.models.registryDevice.get(
        workspaceId,
        deviceKey
      );
      maxJobs = device?.maxJobs ?? null;
    } catch (err) {
      this.logger.warn(`reading ${deviceKey}'s job limit failed: ${err}`);
    }
    // The limit is on agent runs. Automations are short code with a lane of
    // their own on the runner, so a device full of long runs still takes
    // them.
    let wanted: readonly JobKind[] = kinds ?? ['agent'];
    if (
      maxJobs !== null &&
      wanted.includes('agent') &&
      (await this.models.registryJob.countHeld(workspaceId, deviceKey, [
        'agent',
      ])) >= maxJobs
    ) {
      wanted = wanted.filter(kind => kind !== 'agent');
      if (!wanted.length) return { job: null, maxJobs };
    }
    const job = await this.models.registryJob.claim(
      workspaceId,
      deviceKey,
      runnerId || 'runner',
      leaseSeconds,
      wanted,
      maxJobs
    );
    if (!job) return { job: null, maxJobs };
    return { job: await this.claimed(job, runTokenFor), maxJobs };
  }

  private async claimed(
    job: RegistryJob,
    runTokenFor?: string | null
  ): Promise<JobDto> {
    this.event?.emit('registry.job.started', {
      workspaceId: job.workspaceId,
      jobId: job.id,
      agentId: job.agentId,
      deviceKey: job.deviceKey,
      kind: job.kind,
    });
    if (job.kind === 'automation') {
      return {
        ...toJobDto(job),
        secrets: {
          ...(await this.revealSecrets(job)),
          ...(await this.runIdentity(job)),
        },
      };
    }
    await this.tasks?.claimed(job);
    const profile = await this.profile(job);
    // What earlier runs learned about whoever started this one.
    const recalled = this.memory
      ? await this.memory.withRecall(job, profile)
      : profile;
    const minutes = this.config?.registry?.suspendWaitingMinutes ?? 0;
    return {
      ...toJobDto(job),
      ...(runTokenFor ? await this.agentToken(job, runTokenFor) : {}),
      suspendAfterMs: minutes > 0 ? minutes * 60_000 : null,
      // Last, so the steering line ends the system prompt.
      profile: recalled && withHeadroom(recalled, this.config?.headroom),
    };
  }

  /**
   * A token for the agent's own calls, in place of its runner's. It is for the
   * runner's user, not the run's starter: a claim needs only workspace read,
   * so it must not hand out somebody else's access.
   */
  private async agentToken(
    job: RegistryJob,
    userId: string
  ): Promise<{ runToken?: string }> {
    try {
      // An earlier claim's token: whoever held it has lost the job.
      await this.revokeAgentToken(job.id);
      const { token } = await this.models.accessToken.create({
        userId,
        name: agentRunTokenName(job.id),
        expiresAt: new Date(Date.now() + AGENT_TOKEN_DAYS * 86_400_000),
      });
      return { runToken: token };
    } catch (err) {
      // The run still goes, with its runner's token.
      this.logger.warn(`no token for job ${job.id}: ${err}`);
      return {};
    }
  }

  private async revokeAgentToken(jobId: string) {
    await this.models.accessToken?.revokeAllNamed(agentRunTokenName(jobId));
  }

  /** As its run ends; the token's own expiry is there if this fails. */
  private async dropAgentToken(job: RegistryJob) {
    if (job.kind !== 'agent') return;
    try {
      await this.revokeAgentToken(job.id);
    } catch (err) {
      this.logger.warn(`revoking job ${job.id}'s token failed: ${err}`);
    }
  }

  /**
   * The run's own identity: a token for the automation's creator that lives
   * as long as the run may (its timeout plus a margin) and is revoked when
   * the run ends (AutomationService.finishRun). The runner hands it to the
   * code as `notesgraph.fetch`, so an automation can read and write the
   * workspace through the ordinary API as the person who made it, with no
   * secret to set up. Reserved names: a workspace secret cannot shadow them.
   */
  private async runIdentity(job: RegistryJob): Promise<Record<string, string>> {
    if (!job.createdBy) return {};
    const payload = job.payload as {
      automationId?: string;
      runId?: string;
      timeoutSeconds?: number;
    } | null;
    if (!payload?.automationId || !payload.runId) return {};
    const seconds = Math.max(60, Number(payload.timeoutSeconds) || 60);
    try {
      const { token } = await this.models.accessToken.create({
        userId: job.createdBy,
        name: runTokenName(payload.automationId, payload.runId),
        expiresAt: new Date(
          Date.now() + (seconds + RUN_TOKEN_MARGIN_SECONDS) * 1000
        ),
      });
      return {
        NOTESGRAPH_TOKEN: token,
        NOTESGRAPH_WORKSPACE: job.workspaceId,
      };
    } catch (err) {
      // The run still goes, without `notesgraph`; its code will say so.
      this.logger.warn(`no identity for run ${payload.runId}: ${err}`);
      return {};
    }
  }

  /**
   * The secrets an automation job's payload names, read now so a secret
   * changed since the run was queued is the one it gets. A name with no
   * secret behind it is left out; the code sees it as unset.
   */
  private async revealSecrets(
    job: RegistryJob
  ): Promise<Record<string, string>> {
    const payload = job.payload as { secrets?: unknown } | null;
    const names = Array.isArray(payload?.secrets)
      ? payload.secrets.filter((n): n is string => typeof n === 'string')
      : [];
    const secrets: Record<string, string> = {};
    for (const name of names) {
      const value = await this.models.workspaceSecret.reveal(
        job.workspaceId,
        name
      );
      if (value !== null) secrets[name] = value;
    }
    return secrets;
  }

  /**
   * How the runner is to run a claimed job: its model's profile, with the
   * skill notes it names (looked up in the job's own workspace only) and
   * the workspace's "Agent rules" note (see agent-rules.ts), with only
   * the "For …" sections that match this job, both read now, at the start
   * of the run, so the user's latest edits are the ones it follows.
   */
  /** The library skills and approved permissions among a job's skills. */
  private async libraryGrant(job: RegistryJob) {
    const refs = Array.isArray(job.skills) ? job.skills : [];
    const ids = refs.map(libraryRefId).filter((id): id is string => !!id);
    const none = { skills: [], permissions: [], needs: declaredNeeds([]) };
    if (!ids.length) return none;
    try {
      const items = await this.models.library.getMany(job.workspaceId, ids);
      return {
        ...grantFor(job.workspaceId, refs, items),
        needs: declaredNeeds(items),
      };
    } catch (err) {
      // A run goes on without what it can't have, as with skill notes.
      this.logger.warn(`library for job ${job.id} failed: ${err}`);
      return none;
    }
  }

  /** Best effort: what can't be read is left out, and the claim goes on. */
  private async surroundings(
    job: RegistryJob,
    needs: DeclaredNeeds
  ): Promise<RunSurroundings> {
    let name: string | undefined;
    let saved: Set<string> | null = null;
    try {
      const device = await this.models.registryDevice.get(
        job.workspaceId,
        job.deviceKey
      );
      name = device?.name || undefined;
    } catch (err) {
      this.logger.warn(`device of job ${job.id} not read: ${err}`);
    }
    if (needs.secrets.size) {
      try {
        const rows = await this.models.workspaceSecret.list(job.workspaceId);
        saved = new Set(rows.map(row => row.name));
      } catch (err) {
        this.logger.warn(`secret names for job ${job.id} not read: ${err}`);
      }
    }
    return surroundings(
      { key: job.deviceKey, ...(name ? { name } : {}) },
      needs,
      saved
    );
  }

  private async profile(job: RegistryJob): Promise<AgentProfile | null> {
    const noteSkills =
      (await this.skillNotes?.forJob(
        job.workspaceId,
        job.skills,
        job.createdBy
      )) ?? [];
    const library = await this.libraryGrant(job);
    let base = profileFor(job.model, job.skills, job.access, [
      ...noteSkills,
      ...library.skills,
    ]);
    // What a person approved from the library items' analyses goes with
    // every run given them, except a read-only run, which stays read-only.
    if (base && library.permissions.length && job.access !== 'read') {
      base = {
        ...base,
        allowedTools: [
          ...new Set([...base.allowedTools, ...library.permissions]),
        ],
      };
    }
    const profile = base && {
      ...base,
      routing: await this.route(job, base.workdir),
      surroundings: await this.surroundings(job, library.needs),
    };
    if (!profile || !this.rules) return profile;
    const rules = await this.rules.read(job.workspaceId, job.createdBy);
    if (!rules) return profile;
    return withAgentRules(profile, rules, await this.rules.runContext(job));
  }

  /**
   * The run's model and effort: chosen and recorded at its first claim, and
   * the same at every later one (after a restart, a session limit or a move),
   * so a run keeps one model and the router audit knows which. Best effort: a
   * route that can't be recorded still runs.
   */
  private async route(
    job: RegistryJob,
    workdir: AgentProfile['workdir']
  ): Promise<ModelRoute> {
    const recorded = parseRoute(job.route);
    if (recorded) return recorded;
    const route = routeModel({
      agent: job.model,
      workdir,
      context: job.context,
      instructions: job.instructions,
      title: job.title,
      maxCostUsd: job.maxCostUsd,
      saved: await this.savedRoutes(job.createdBy),
    });
    try {
      await this.models.registryJob.recordRoute(job.id, { ...route });
    } catch (err) {
      this.logger.warn(`couldn't record the route of job ${job.id}: ${err}`);
    }
    return route;
  }

  /**
   * The model and effort the run's starter saved per kind of run (the Agents
   * page). A job the server queued itself has no starter and gets the
   * defaults, and settings that can't be read mustn't fail the claim.
   */
  private async savedRoutes(userId: string | null | undefined) {
    if (!userId) return null;
    try {
      return (await this.models.userSettings.get(userId)).agentRoutes ?? null;
    } catch (err) {
      this.logger.warn(
        `couldn't read the agent routes of ${userId}: ${(err as Error).message}`
      );
      return null;
    }
  }

  async report(
    workspaceId: string,
    id: string,
    body: Record<string, unknown>
  ): Promise<JobDto | null> {
    const status = body.status ? String(body.status) : undefined;
    if (status && !['running', ...JOB_TERMINAL].includes(status)) {
      throw new BadRequest(
        `status must be one of running, ${JOB_TERMINAL.join(', ')}`
      );
    }
    const result =
      body.result === undefined ? undefined : String(body.result ?? '');
    const error =
      body.error === undefined ? undefined : String(body.error ?? '');
    const logAppend = body.logAppend ? String(body.logAppend) : undefined;
    const claim = parseClaim(body.claim);
    return orConflict(
      this.reportAs(workspaceId, id, body, {
        status,
        result,
        error,
        logAppend,
        claim,
      })
    );
  }

  private async reportAs(
    workspaceId: string,
    id: string,
    body: Record<string, unknown>,
    {
      status,
      result,
      error,
      logAppend,
      claim,
    }: {
      status?: string;
      result?: string;
      error?: string;
      logAppend?: string;
      claim?: number;
    }
  ): Promise<JobDto | null> {
    // Claude stopped at the device's session limit: nothing was done, so the
    // job goes back in the queue until the limit resets, and so does
    // everything else waiting for that device, rather than failing in turn.
    // A "done" whose whole answer is the limit message counts too.
    const limit =
      status === 'error'
        ? error
        : status === 'done' && (result ?? '').length < 300
          ? result
          : undefined;
    if (limit && isSessionLimit(limit)) {
      const runAfter = sessionLimitRunAfter(limit);
      const note =
        `⏸ Claude session limit reached (${limit.trim()}). ` +
        `Queued to run again at ${runAfter.toISOString()}.\n`;
      const requeued = await this.models.registryJob.requeue(
        workspaceId,
        id,
        runAfter,
        (logAppend ?? '') +
          (logAppend && !logAppend.endsWith('\n') ? '\n' : '') +
          note,
        claim
      );
      if (requeued?.status === 'queued') {
        const held = await this.models.registryJob.holdQueued(
          workspaceId,
          requeued.deviceKey,
          runAfter
        );
        this.logger.log(
          `job ${id} hit the session limit; ${held} job(s) on ` +
            `${requeued.deviceKey} held until ${runAfter.toISOString()}`
        );
      }
      return requeued ? toJobDto(requeued) : null;
    }

    // A runner asked to hand its job over reports `moved` once its last
    // checkpoint is up. What it sends with that is an ordinary progress
    // report; the move itself is the server's to make.
    const handedOver = status === 'moved';
    const reported = await this.models.registryJob.report(workspaceId, id, {
      status: handedOver ? undefined : status,
      result: result && (await this.withCheckedQuotes(workspaceId, id, result)),
      error,
      steps: body.steps === undefined ? undefined : Number(body.steps),
      costUsd:
        body.costUsd == null || !Number.isFinite(Number(body.costUsd))
          ? undefined
          : Math.max(0, Number(body.costUsd)),
      tokens:
        body.tokens == null || !Number.isFinite(Number(body.tokens))
          ? undefined
          : Math.max(0, Math.round(Number(body.tokens))),
      logAppend,
      tmuxSession: body.tmuxSession
        ? String(body.tmuxSession).slice(0, 200)
        : undefined,
      leaseSeconds:
        body.leaseSeconds === undefined ? undefined : Number(body.leaseSeconds),
      changes: capChanges(body.changes) as Prisma.InputJsonValue | undefined,
      claim,
    });
    const job = !reported
      ? null
      : handedOver
        ? await this.handOver(reported)
        : await this.finishStaleMove(reported);
    if (job && job.status === 'moved') {
      // Never announced as ended: it goes on as its continuation, which is.
      return toJobDto(job);
    }
    // Whoever queued the job may be waiting on its end (a monitor, say).
    if (job && (JOB_TERMINAL as readonly string[]).includes(job.status)) {
      // Only on the report that ended it: a cancelled job answers later
      // reports with itself, and the user cancelled it anyway.
      await this.ended(job, { push: status === job.status });
    }
    return job ? toJobDto(job) : null;
  }

  /**
   * A run's answer with the "Agent rules" lines it quotes checked. A check
   * that fails leaves the answer as it was: it must not lose the report.
   */
  private async withCheckedQuotes(
    workspaceId: string,
    id: string,
    result: string
  ): Promise<string> {
    if (!this.rules || !quotesRules(result)) return result;
    try {
      const job = await this.models.registryJob.get(workspaceId, id);
      return job ? await this.rules.checkQuotes(job, result) : result;
    } catch (err) {
      this.logger.warn(
        `couldn't check the rules job ${id} quotes: ${(err as Error).message}`
      );
      return result;
    }
  }

  /**
   * A job has ended: hand its tasks back, push its starter, and announce it
   * with where its tasks were left.
   */
  private async ended(job: RegistryJob, { push = true } = {}) {
    const taskStatuses = (await this.tasks?.finished(job)) ?? {};
    await this.dropCheckpoints(job);
    await this.dropAgentToken(job);
    if (push) this.notify(p => p.runFinished(job, taskStatuses));
    this.event?.emit('registry.job.finished', {
      workspaceId: job.workspaceId,
      jobId: job.id,
      agentId: job.agentId,
      deviceKey: job.deviceKey,
      kind: job.kind,
      status: job.status,
      result: job.result,
      error: job.error,
      taskStatuses,
    });
  }

  /** The agent names its run once it knows what it is doing. */
  async setTitle(
    workspaceId: string,
    id: string,
    body: Record<string, unknown>
  ): Promise<JobDto | null> {
    const title = parseTitle(body.title);
    if (!title) {
      throw new BadRequest('title is required');
    }
    const job = await orConflict(
      this.models.registryJob.setTitle(
        workspaceId,
        id,
        title,
        parseClaim(body.claim)
      )
    );
    return job ? toJobDto(job) : null;
  }

  private async runningJob(workspaceId: string, jobId: string) {
    const job = await this.models.registryJob.get(workspaceId, jobId);
    if (!job) {
      throw new NotFound(`No job '${jobId}' in this workspace`);
    }
    return job;
  }

  /**
   * Its starter rates an ended run: 'up' or 'down' with an optional note
   * on what was wrong, or null to take the rating back. wf learn counts a
   * 'down' as a complaint, next to re-runs and cancels.
   */
  async rate(
    workspaceId: string,
    jobId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<JobDto> {
    const job = await this.runningJob(workspaceId, jobId);
    if (job.createdBy && job.createdBy !== userId) {
      throw new ActionForbidden(
        'Only the person who started this run can rate it.'
      );
    }
    if (!(JOB_TERMINAL as readonly string[]).includes(job.status)) {
      throw new BadRequest('A run is rated once it has ended.');
    }
    const value = body.rating;
    if (value !== 'up' && value !== 'down' && value !== null) {
      throw new BadRequest("rating must be 'up', 'down' or null");
    }
    const note =
      value && typeof body.note === 'string'
        ? body.note.trim().slice(0, MAX_RATING_NOTE) || null
        : null;
    const rated = await this.models.registryJob.setRating(
      job.id,
      value ? { value, note, at: new Date() } : null
    );
    this.logger.log(`job ${jobId} rated ${value ?? '(cleared)'}`);
    return toJobDto(rated);
  }

  /** A runner asks the person who started the job something, and waits. */
  async ask(
    workspaceId: string,
    jobId: string,
    body: Record<string, unknown>
  ): Promise<QuestionDto> {
    const claim = parseClaim(body.claim);
    const job = await this.runningJob(workspaceId, jobId);
    assertClaim(job, claim);
    if (job.status !== 'running') {
      throw new BadRequest(`Job '${jobId}' is ${job.status}, not running`);
    }
    const kind = String(body.kind ?? 'question') as QuestionKind;
    if (!QUESTION_KINDS.includes(kind)) {
      throw new BadRequest(`kind must be one of ${QUESTION_KINDS.join(', ')}`);
    }
    const text = String(body.text ?? '').trim();
    if (!text) {
      throw new BadRequest('text is required');
    }
    const detail = body.detail
      ? String(body.detail).slice(0, MAX_DETAIL)
      : null;
    const ownTool =
      kind === 'permission' && ALWAYS_ALLOWED_PERMISSIONS.has(text);
    // A research run's curl that only GETs public pages reads the web, as
    // its WebFetch does without asking: at every level, "read" included.
    const webRead =
      kind === 'permission' &&
      !ownTool &&
      WEB_READING_MODELS.has(job.model ?? '') &&
      (await readsPublicWeb(text, detail));
    // A read-level agent is refused anything its tool list doesn't cover,
    // without asking anyone.
    const refused =
      kind === 'permission' && !ownTool && !webRead && job.access === 'read'
        ? 'This agent can only read (its permission level is "read"); it may not use this tool.'
        : undefined;
    // After "Allow all" a permission is recorded as allowed by whoever
    // started the run, rather than waiting on them again, unless it deploys,
    // spends, deletes or sends to other people. So is one of the run's own
    // tools, or a web read.
    const allowAll =
      kind === 'permission' &&
      !refused &&
      (ownTool || webRead || (job.allowAllTools && !alwaysAsks(text, detail)));
    // Only this job's own files can be shown with its question: a key the
    // job did not upload is dropped, so a run can't surface another's.
    const requested =
      kind === 'question' ? parseAttachments(body.attachments) : [];
    const attachments = requested.length
      ? await this.models.registryJob.ownArtifactKeys(jobId, requested)
      : [];
    // A plan step's question goes where its role's `asks` says: to the
    // person, to a run of another role (a hand-off), or nowhere.
    const to =
      body.to === undefined || body.to === null
        ? null
        : String(body.to).trim() || null;
    const router = this.router;
    const routed =
      kind === 'question' && router ? await router.route(job, to) : null;
    const handOff = routed && 'handOff' in routed ? routed.handOff : null;
    const why =
      refused ?? (routed && 'refuse' in routed ? routed.refuse : undefined);
    const question = await orConflict(
      this.models.registryJob.ask(
        jobId,
        {
          kind: handOff ? HANDOFF_KIND : kind,
          text: text.slice(0, MAX_QUESTION),
          detail,
          options: kind === 'question' ? parseOptions(body.options) : [],
          attachments,
          ...(allowAll ? { allowedBy: job.createdBy } : {}),
          ...(why ? { refused: why } : {}),
        },
        claim
      )
    );
    this.logger.log(
      `job ${jobId} asked a ${kind}` +
        (webRead
          ? ' (allowed: reads a public page)'
          : allowAll
            ? ' (allowed: allow all)'
            : refused
              ? ' (refused: read only)'
              : why
                ? ' (refused: not whom its role may ask)'
                : handOff
                  ? ` (handed to ${handOff})`
                  : '')
    );
    if (handOff && router) {
      try {
        await router.handOff(job, question, to);
      } catch (err) {
        // The run must not wait on a hand-off that never started.
        const answered = await this.models.registryJob.answer(
          jobId,
          question.id,
          {
            answer: `Couldn't hand the question to ${handOff} (${err instanceof Error ? err.message : err}). Decide, and say what you assumed in your document.`,
          },
          'server'
        );
        return toQuestionDto(answered ?? question);
      }
      return toQuestionDto(question);
    }
    if (!allowAll && !why) {
      this.notify(push => push.questionAsked(job, question));
    }
    return toQuestionDto(question);
  }

  /**
   * One question, plus the job's status: a runner waiting on an answer must
   * also notice that the job was cancelled underneath it.
   */
  async getQuestion(workspaceId: string, jobId: string, questionId: string) {
    const job = await this.runningJob(workspaceId, jobId);
    const question = await this.models.registryJob.getQuestion(
      jobId,
      questionId
    );
    if (!question) {
      throw new NotFound(`No question '${questionId}' on job '${jobId}'`);
    }
    return { question: toQuestionDto(question), jobStatus: job.status };
  }

  /**
   * A runner that closed a waiting job's session gives up its slot until
   * `questionId` is answered, which queues the job again (models'
   * registryJob.wake). Not suspended means the answer or the job's end got
   * there first; `jobStatus` says which.
   */
  async suspend(
    workspaceId: string,
    jobId: string,
    questionId: string,
    claimed?: unknown
  ): Promise<{ suspended: boolean; jobStatus: string }> {
    const claim = parseClaim(claimed);
    await this.runningJob(workspaceId, jobId);
    const minutes = this.config?.registry?.suspendWaitingMinutes;
    const suspended = await orConflict(
      this.models.registryJob.suspend(
        jobId,
        questionId,
        `⏸ Suspended: no answer${minutes ? ` for ${minutes} min` : ''}, so the ` +
          `session was closed and its slot is free. Your answer resumes it.\n`,
        claim
      )
    );
    const job = await this.runningJob(workspaceId, jobId);
    return { suspended, jobStatus: job.status };
  }

  /**
   * Answer a question. Only the person who started the job may: a permission
   * answered here runs a tool on someone's machine, and a question's answer
   * is written into their notes.
   */
  async answer(
    workspaceId: string,
    jobId: string,
    questionId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<QuestionDto> {
    const job = await this.runningJob(workspaceId, jobId);
    if (job.createdBy && job.createdBy !== userId) {
      throw new ActionForbidden(
        'Only the person who started this run can answer it.'
      );
    }
    const question = await this.models.registryJob.getQuestion(
      jobId,
      questionId
    );
    // A steer is taken by the runner; answering one would mark it delivered.
    // A decision is a row of the run's own log, not something it asked.
    if (
      !question ||
      question.kind === STEER_KIND ||
      question.kind === DECISION_KIND
    ) {
      throw new NotFound(`No question '${questionId}' on job '${jobId}'`);
    }
    if (question.answeredAt) {
      throw new BadRequest('That question has already been answered.');
    }

    let input: { answer?: string; allowed?: boolean };
    const allowAll = body.allowAll === true;
    if (question.kind === 'permission') {
      if (typeof body.allowed !== 'boolean') {
        throw new BadRequest(
          'allowed (true or false) is required for a permission'
        );
      }
      if (allowAll && !body.allowed) {
        throw new BadRequest('allowAll only goes with allowed: true');
      }
      input = {
        allowed: body.allowed,
        answer: body.answer
          ? String(body.answer).slice(0, MAX_ANSWER)
          : undefined,
      };
    } else {
      const answer = String(body.answer ?? '').trim();
      if (!answer) {
        throw new BadRequest('answer is required');
      }
      input = { answer: answer.slice(0, MAX_ANSWER) };
    }

    const answered = await this.models.registryJob.answer(
      jobId,
      questionId,
      input,
      userId
    );
    if (!answered) {
      throw new BadRequest('That question has already been answered.');
    }
    const closed = [questionId];
    if (allowAll && question.kind === 'permission') {
      // The permissions still open beside this one are allowed with it, so
      // their notifications go too; those that deploy, spend, delete or send
      // stay.
      const { allowed, kept } = await this.openPermissions(jobId, questionId);
      closed.push(...allowed);
      await this.models.registryJob.allowAllTools(jobId, userId, kept);
      this.logger.log(`job ${jobId}: allow all tools`);
    }
    this.notify(push => push.questionsClosed(job, closed));
    return toQuestionDto(answered);
  }

  /**
   * Send a running job a new instruction. Its runner picks it up after the
   * agent's next tool call, so the run changes course without restarting.
   * Only the job's starter may, as with answering it. A queued job keeps it
   * for its first step.
   */
  async steer(
    workspaceId: string,
    jobId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<SteerDto> {
    const job = await this.runningJob(workspaceId, jobId);
    if (job.createdBy && job.createdBy !== userId) {
      throw new ActionForbidden(
        'Only the person who started this run can message it.'
      );
    }
    if ((JOB_TERMINAL as readonly string[]).includes(job.status)) {
      throw new BadRequest(
        `Job '${jobId}' is ${job.status}; it can't take a message now.`
      );
    }
    const text = String(body.text ?? '').trim();
    if (!text) {
      throw new BadRequest('text is required');
    }
    if (text.length > MAX_ANSWER) {
      throw new BadRequest(`The message exceeds ${MAX_ANSWER} characters.`);
    }
    const steer = await this.models.registryJob.steer(jobId, text);
    this.logger.log(`job ${jobId}: message queued`);
    return toSteerDto(steer);
  }

  /**
   * A running job adds a row to its decision log: what it decided and why,
   * with the evidence and what came of it when it has them. The log only
   * grows; a row that turns out wrong is corrected by a later one.
   */
  async logDecision(
    workspaceId: string,
    jobId: string,
    body: Record<string, unknown>
  ): Promise<RunDecisionDto> {
    const claim = parseClaim(body.claim);
    const job = await this.runningJob(workspaceId, jobId);
    assertClaim(job, claim);
    if (job.status !== 'running') {
      throw new BadRequest(`Job '${jobId}' is ${job.status}, not running`);
    }
    const field = (name: string) => {
      const value = String(body[name] ?? '').trim();
      return value ? value.slice(0, MAX_DECISION_FIELD) : null;
    };
    const decision = field('decision');
    if (!decision) throw new BadRequest('decision is required');
    const why = field('why');
    if (!why) throw new BadRequest('why is required');
    const row = await orConflict(
      this.models.registryJob.addDecision(
        jobId,
        {
          decision,
          why,
          evidence: field('evidence'),
          result: field('result'),
        },
        claim
      )
    );
    return toRunDecisionDto(row);
  }

  /**
   * The runner takes the messages waiting for its job, each once. Empty for
   * a job that is no longer running: an ended run has no next step.
   */
  async takeSteers(workspaceId: string, jobId: string, claimed?: unknown) {
    const claim = parseClaim(claimed);
    const job = await this.runningJob(workspaceId, jobId);
    assertClaim(job, claim);
    if (job.status !== 'running') {
      return { steers: [], jobStatus: job.status };
    }
    const steers = await orConflict(
      this.models.registryJob.takeSteers(jobId, claim)
    );
    if (steers.length) {
      this.logger.log(`job ${jobId}: delivered ${steers.length} message(s)`);
    }
    return {
      steers: steers.map(steer => ({
        id: steer.id,
        text: steer.text,
        createdAt: steer.createdAt.getTime() / 1000,
      })),
      jobStatus: job.status,
    };
  }

  /**
   * "Allow all" up front, before the run has asked anything: from the moment
   * it is queued, every permission it asks is allowed. Only the job's starter
   * may, as with answering one.
   */
  async allowAll(
    workspaceId: string,
    jobId: string,
    userId: string
  ): Promise<JobDto> {
    const job = await this.runningJob(workspaceId, jobId);
    if (job.createdBy && job.createdBy !== userId) {
      throw new ActionForbidden(
        'Only the person who started this run can allow its tools.'
      );
    }
    if ((JOB_TERMINAL as readonly string[]).includes(job.status)) {
      throw new BadRequest(
        `Job '${jobId}' is ${job.status}; there is nothing left to allow.`
      );
    }
    // Any permission already waiting is allowed with it, so its notification
    // goes, unless it deploys, spends, deletes or sends.
    const { allowed: open, kept } = await this.openPermissions(jobId);
    await this.models.registryJob.allowAllTools(jobId, userId, kept);
    this.logger.log(`job ${jobId}: allow all tools (up front)`);
    if (open.length) {
      this.notify(push => push.questionsClosed(job, open));
    }
    return toJobDto({ ...job, allowAllTools: true });
  }

  /** A job's open permissions, split by whether "Allow all" covers them. */
  private async openPermissions(jobId: string, except?: string) {
    const open = (await this.models.registryJob.listQuestions(jobId)).filter(
      q => q.kind === 'permission' && !q.answeredAt && q.id !== except
    );
    return {
      allowed: open.filter(q => !alwaysAsks(q.text, q.detail)).map(q => q.id),
      kept: open.filter(q => alwaysAsks(q.text, q.detail)).map(q => q.id),
    };
  }

  /** Refuse a new run once this month's runs have used the budget. */
  private async checkBudget(workspaceId: string) {
    const { monthlyUsd, spentUsd, month } = await this.budget(workspaceId);
    if (monthlyUsd !== null && spentUsd >= monthlyUsd) {
      throw new BadRequest(
        `This workspace's agent runs have used their $${monthlyUsd.toFixed(2)} ` +
          `budget for ${month} ($${spentUsd.toFixed(2)} spent). Raise the budget ` +
          'on the Agents page, or wait for next month.'
      );
    }
  }

  async budget(workspaceId: string): Promise<AgentBudgetDto> {
    const since = monthStart();
    const [monthlyUsd, spentUsd] = await Promise.all([
      this.models.registryJob.getBudget(workspaceId),
      this.models.registryJob.spentSince(workspaceId, since),
    ]);
    return {
      monthlyUsd,
      spentUsd: Math.round(spentUsd * 10_000) / 10_000,
      month: since.toISOString().slice(0, 7),
    };
  }

  async setBudget(
    workspaceId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<AgentBudgetDto> {
    const monthlyUsd =
      body.monthlyUsd === null ? null : parseUsd(body.monthlyUsd);
    if (body.monthlyUsd !== null && monthlyUsd === null) {
      throw new BadRequest(
        'monthlyUsd must be a positive number of dollars, or null for no budget'
      );
    }
    await this.models.registryJob.setBudget(workspaceId, monthlyUsd, userId);
    return this.budget(workspaceId);
  }

  async deployRepos(workspaceId: string): Promise<DeployRepoDto[]> {
    const rows = await this.models.registryJob.listDeployRepos(workspaceId);
    return rows.map(({ repo, baseBranch, deployBranch }) => ({
      repo,
      baseBranch,
      deployBranch,
    }));
  }

  /** Set a repo's branches; both are needed, as neither is ever guessed. */
  async setDeployRepo(
    workspaceId: string,
    userId: string,
    body: Record<string, unknown>
  ): Promise<DeployRepoDto[]> {
    const repo = parseRepoName(body.repo);
    if (!repo) throw new BadRequest('repo must be owner/name');
    const baseBranch = parseBranchName(body.baseBranch);
    const deployBranch = parseBranchName(body.deployBranch);
    if (!baseBranch || !deployBranch) {
      throw new BadRequest(
        'baseBranch and deployBranch must both be branch names'
      );
    }
    await this.models.registryJob.setDeployRepo(
      workspaceId,
      repo,
      { baseBranch, deployBranch },
      userId
    );
    return this.deployRepos(workspaceId);
  }

  async removeDeployRepo(
    workspaceId: string,
    body: Record<string, unknown>
  ): Promise<DeployRepoDto[]> {
    const repo = parseRepoName(body.repo);
    if (!repo) throw new BadRequest('repo must be owner/name');
    await this.models.registryJob.removeDeployRepo(workspaceId, repo);
    return this.deployRepos(workspaceId);
  }

  /** Ended runs created in the last `days` days, newest first. */
  async spend(
    workspaceId: string,
    days: number
  ): Promise<{ since: string; runs: SpentRunDto[] }> {
    const window = Math.min(Math.max(Math.floor(days) || 1, 1), MAX_SPEND_DAYS);
    const since = new Date(Date.now() - window * 24 * 60 * 60 * 1000);
    const rows = await this.models.registryJob.endedSince(
      workspaceId,
      since,
      MAX_SPEND_RUNS
    );
    return {
      since: since.toISOString(),
      runs: rows.map(row => ({
        docId: row.docId,
        status: row.status,
        createdAt: row.createdAt.toISOString(),
        durationMs:
          row.startedAt && row.finishedAt
            ? Math.max(0, row.finishedAt.getTime() - row.startedAt.getTime())
            : null,
        costUsd: row.costUsd,
        tokens: row.tokens,
      })),
    };
  }

  async cancel(workspaceId: string, id: string): Promise<JobDto | null> {
    const job = await this.models.registryJob.cancel(workspaceId, id);
    if (job?.status === 'cancelled') {
      await this.tasks?.finished(job);
      await this.dropCheckpoints(job);
      await this.dropAgentToken(job);
      // A plan's conductor has to hear that its step was stopped.
      if (job.planRunId) {
        this.event?.emit('registry.job.finished', {
          workspaceId: job.workspaceId,
          jobId: job.id,
          agentId: job.agentId,
          deviceKey: job.deviceKey,
          kind: job.kind,
          status: job.status,
          result: job.result,
          error: job.error,
        });
      }
    }
    return job ? toJobDto(job) : null;
  }

  // --- moving a run to another device (docs/MOBILE_AGENTS.md) ---------------

  /**
   * A running job's runner sends its newest checkpoint: a gzipped tar of its
   * manifest, a git bundle of the work and the provider's session. Only the
   * newest is kept; it is what a move continues from.
   */
  async uploadCheckpoint(
    workspaceId: string,
    jobId: string,
    seq: unknown,
    bytes: Buffer,
    claimed?: unknown
  ): Promise<{ seq: number; at: number; size: number }> {
    const claim = parseClaim(claimed);
    const job = await this.runningJob(workspaceId, jobId);
    assertClaim(job, claim);
    if (job.status !== 'running') {
      throw new BadRequest(`Job '${jobId}' is ${job.status}, not running`);
    }
    if (bytes.length === 0) {
      throw new BadRequest('The checkpoint is empty');
    }
    if (bytes.length > MAX_CHECKPOINT_BYTES) {
      throw new BadRequest(
        `The checkpoint is ${Math.round(bytes.length / OneMB)} MB; at most ${MAX_CHECKPOINT_BYTES / OneMB} MB is kept.`
      );
    }
    const given = Number(seq);
    const number =
      Number.isInteger(given) && given > 0
        ? given
        : (job.checkpointSeq ?? 0) + 1;
    const key = `checkpoint-${jobId.slice(0, 8)}-${number}-${randomBytes(5).toString('hex')}`;
    const at = new Date();
    await this.blobs.put(workspaceId, key, bytes);
    const saved = await this.keepingBlob(
      workspaceId,
      key,
      this.models.registryJob.saveCheckpoint(
        jobId,
        { key, seq: number, at },
        claim
      )
    );
    if (!saved) {
      await this.deleteBlob(workspaceId, key);
      throw new BadRequest(
        `Job '${jobId}' stopped running; its checkpoint wasn't kept.`
      );
    }
    if (saved.replaced) await this.deleteBlob(workspaceId, saved.replaced);
    return { seq: number, at: at.getTime() / 1000, size: bytes.length };
  }

  /** A job's newest checkpoint, for the runner that goes on from it. */
  async readCheckpoint(workspaceId: string, jobId: string) {
    const job = await this.runningJob(workspaceId, jobId);
    if (!job.checkpointKey) {
      throw new NotFound(`Job '${jobId}' has no checkpoint`);
    }
    const stored = await this.blobs.get(workspaceId, job.checkpointKey);
    if (!stored.body) {
      throw new NotFound(`Job '${jobId}''s checkpoint is gone from storage`);
    }
    return { body: stored.body, seq: job.checkpointSeq };
  }

  /**
   * Move a run to another device (the cloud runner unless another is
   * named), to go on there from its newest checkpoint.
   *
   * - Not started yet: it is just pointed at the other device.
   * - Running, its runner still reporting: the runner is asked to stop the
   *   agent, send a last checkpoint and report `moved` (see `handOver`);
   *   past MOVE_WAIT_MS it moves anyway.
   * - Running on a lapsed lease (the laptop went to sleep), or failed: it
   *   moves now, from the checkpoint the server already has.
   *
   * Only its starter may, as with steering it. Returns the job that now
   * carries the run: the continuation, or this one while its runner hands it
   * over.
   */
  async move(
    workspaceId: string,
    userId: string,
    id: string,
    body: Record<string, unknown>
  ): Promise<JobDto> {
    const job = await this.runningJob(workspaceId, id);
    if (job.createdBy && job.createdBy !== userId) {
      throw new ActionForbidden(
        'Only the person who started this run can move it.'
      );
    }
    if (job.kind !== 'agent' || isSystemJob(job)) {
      throw new BadRequest(
        "Only an agent run someone started can be moved; this one is the server's own."
      );
    }
    const deviceKey = String(body.deviceKey ?? CLOUD_RUNNER_KEY).trim();
    if (deviceKey === job.deviceKey) {
      throw new BadRequest(`It already runs on ${deviceKey}.`);
    }
    const device = await this.models.registryDevice.get(workspaceId, deviceKey);
    if (!device) {
      throw new BadRequest(`No device '${deviceKey}' in this workspace`);
    }
    if (!device.agentTarget) {
      throw new BadRequest(
        `Device '${deviceKey}' is not an agent target. Re-register it with agent execution allowed.`
      );
    }
    await this.assertMayRunOn(device, userId);
    if (
      deviceKey === CLOUD_RUNNER_KEY &&
      !profileFor(job.model, job.skills, job.access)
    ) {
      throw new BadRequest(
        `A ${job.model ?? 'plain'} run can't go to the cloud runner, which runs Claude Code, Workflow and Research agents.`
      );
    }
    if (job.maxCostUsd !== null && (job.costUsd ?? 0) >= job.maxCostUsd) {
      throw new BadRequest(
        `It has spent its $${job.maxCostUsd.toFixed(2)} cap, so it can't go on anywhere.`
      );
    }

    switch (job.status) {
      case 'queued':
      case 'held': {
        const runAfter = await this.models.registryJob.heldUntil(
          workspaceId,
          deviceKey
        );
        const moved = await this.models.registryJob.retarget(
          id,
          deviceKey,
          runAfter,
          `↪ Moved to ${deviceKey} before any runner on ${job.deviceKey} took it.\n`
        );
        if (!moved) {
          throw new BadRequest('A runner took it just now; move it again.');
        }
        this.logger.log(`job ${id} moved to ${deviceKey} before it started`);
        return toJobDto(moved);
      }
      case 'running': {
        if (job.moveTo === deviceKey) return toJobDto(job);
        if (!this.leaseLapsed(job)) {
          const asked = await this.models.registryJob.askMove(
            id,
            deviceKey,
            `↪ Moving to ${deviceKey}: asked ${job.deviceKey}'s runner to stop and send a last checkpoint.\n`
          );
          if (!asked) throw new BadRequest(`Job '${id}' ended just now.`);
          this.logger.log(`job ${id}: move to ${deviceKey} asked`);
          return toJobDto(asked);
        }
        return toJobDto(
          await this.moveNow(
            job,
            deviceKey,
            `lost contact with ${job.deviceKey}`
          )
        );
      }
      case 'error':
        return toJobDto(
          await this.moveNow(job, deviceKey, `it failed on ${job.deviceKey}`)
        );
      case 'done':
        throw new BadRequest(
          'It has finished. To go on from it, ask for more in its Ask tab.'
        );
      case 'moved':
        throw new BadRequest(
          `It has already moved; it goes on as job ${job.movedTo}.`
        );
      default:
        throw new BadRequest('It was stopped; run it again instead.');
    }
  }

  private leaseLapsed(job: RegistryJob, now = Date.now()) {
    return (
      !job.leaseExpiresAt ||
      job.leaseExpiresAt.getTime() + LEASE_LAPSE_GRACE_MS < now
    );
  }

  /** A pending move whose runner won't hand it over: its lease lapsed, or it took too long. */
  private moveIsStale(job: RegistryJob, now = Date.now()) {
    return (
      job.status === 'running' &&
      !!job.moveTo &&
      (this.leaseLapsed(job, now) ||
        !job.moveAskedAt ||
        job.moveAskedAt.getTime() + MOVE_WAIT_MS < now)
    );
  }

  /** The runner reported `moved`: its last checkpoint is up, so move it. */
  private async handOver(job: RegistryJob): Promise<RegistryJob> {
    if (job.status !== 'running' || !job.moveTo) return job;
    await this.moveNow(job, job.moveTo, 'moved by you');
    return (await this.models.registryJob.get(job.workspaceId, job.id)) ?? job;
  }

  /** Move a job whose runner didn't hand it over in time; others are as they were. */
  private async finishStaleMove(job: RegistryJob): Promise<RegistryJob> {
    if (!job.moveTo || !this.moveIsStale(job)) return job;
    const why = this.leaseLapsed(job)
      ? `moved by you; lost contact with ${job.deviceKey}`
      : `moved by you; ${job.deviceKey}'s runner didn't send a last checkpoint`;
    try {
      await this.moveNow(job, job.moveTo, why);
    } catch (err) {
      this.logger.warn(`job ${job.id}: move to ${job.moveTo} failed: ${err}`);
      return job;
    }
    return (await this.models.registryJob.get(job.workspaceId, job.id)) ?? job;
  }

  /** Every run waiting to move to this device that its own runner won't hand over. */
  private async finishStaleMovesTo(workspaceId: string, deviceKey: string) {
    const now = Date.now();
    const stale = await this.models.registryJob.staleMoves(
      workspaceId,
      deviceKey,
      {
        leaseBefore: new Date(now - LEASE_LAPSE_GRACE_MS),
        askedBefore: new Date(now - MOVE_WAIT_MS),
      }
    );
    for (const job of stale) await this.finishStaleMove(job);
  }

  /**
   * End `job` as moved and queue its continuation on `deviceKey`: the same
   * agent, brief, note and tasks, what is left of its cost cap, and Allow
   * all if it had it. The continuation's runner restores the newest
   * checkpoint (`movedFrom`); without one it starts over, told the run moved.
   * Its tasks stay in progress: the continuation holds them now.
   */
  private async moveNow(
    job: RegistryJob,
    deviceKey: string,
    why: string
  ): Promise<RegistryJob> {
    const runAfter = await this.models.registryJob.heldUntil(
      job.workspaceId,
      deviceKey
    );
    const from = job.checkpointSeq
      ? `checkpoint #${job.checkpointSeq} (${job.checkpointAt?.toISOString() ?? 'time unknown'})`
      : 'no checkpoint, so it starts over and is told what this run did';
    const output = (job.payload as { output?: Prisma.InputJsonObject } | null)
      ?.output;
    const moved = await this.models.registryJob.moveJob(
      job.id,
      {
        workspaceId: job.workspaceId,
        deviceKey,
        agentId: job.agentId,
        agentName: job.agentName,
        instructions: job.instructions,
        context: job.context,
        model: job.model,
        tools: job.tools as Prisma.InputJsonValue,
        maxSteps: job.maxSteps,
        targetKind: job.targetKind,
        docId: job.docId,
        blockId: job.blockId,
        title: job.title,
        taskIds: job.taskIds,
        skills: Array.isArray(job.skills) ? job.skills.map(String) : null,
        createdBy: job.createdBy,
        runAfter,
        maxCostUsd: remainingCap(job),
        access: job.access,
        movedFrom: job.id,
        startedByAutomation: job.startedByAutomation,
        startedTaskIds: job.startedTaskIds,
        route: job.route as Prisma.InputJsonValue,
        // Its answer is still checked against what was asked of it.
        ...(output ? { payload: { output } } : {}),
      },
      toId => ({
        from: `↪ Moved to ${deviceKey} (${why}). It goes on there as job ${toId}, from ${from}.\n`,
        to: `↪ Goes on from job ${job.id} on ${job.deviceKey} (${why}), from ${from}.\n`,
      })
    );
    if (!moved) {
      throw new BadRequest(
        `Job '${job.id}' changed just now (it ended, or moved); look at it again.`
      );
    }
    await this.dropAgentToken(job);
    if (job.allowAllTools && job.createdBy) {
      await this.models.registryJob.allowAllTools(moved.to.id, job.createdBy);
      moved.to.allowAllTools = true;
    }
    this.logger.log(
      `job ${job.id} moved from ${job.deviceKey} to ${deviceKey} as ${moved.to.id} (${why})`
    );
    return moved.to;
  }

  /**
   * Drop the checkpoints nothing will go on from: an ended run's own, and,
   * once a continuation has finished or been stopped, the one it started
   * from. A failed run keeps its own, to be continued elsewhere.
   */
  private async dropCheckpoints(job: RegistryJob) {
    if (!['done', 'cancelled'].includes(job.status)) return;
    const drop = async (owner: RegistryJob | null) => {
      if (!owner?.checkpointKey) return;
      await this.deleteBlob(owner.workspaceId, owner.checkpointKey);
      await this.models.registryJob.clearCheckpoint(
        owner.id,
        owner.checkpointKey
      );
    };
    try {
      await drop(job);
      if (job.movedFrom) {
        await drop(
          await this.models.registryJob.get(job.workspaceId, job.movedFrom)
        );
      }
    } catch (err) {
      this.logger.warn(`dropping job ${job.id}'s checkpoints failed: ${err}`);
    }
  }

  /**
   * Drop checkpoints kept past CHECKPOINT_KEEP_DAYS after their run ended: a
   * failed run's, kept to be continued elsewhere, and a moved run's whose
   * continuation never finished. They can hold tool output a person would
   * not want kept. Returns how many went.
   */
  async pruneCheckpoints(now = Date.now()): Promise<number> {
    const before = new Date(now - CHECKPOINT_KEEP_DAYS * 24 * 60 * 60 * 1000);
    const stale = await this.models.registryJob.endedWithCheckpoint(before);
    for (const job of stale) {
      if (!job.checkpointKey) continue;
      await this.deleteBlob(job.workspaceId, job.checkpointKey);
      await this.models.registryJob.clearCheckpoint(job.id, job.checkpointKey);
    }
    if (stale.length) {
      this.logger.log(`dropped ${stale.length} checkpoint(s) past their keep`);
    }
    return stale.length;
  }

  /**
   * The write that puts a blob just stored on its job. Refused, the blob goes
   * again: nothing will ever name it. Any other failure leaves it, since the
   * write may have landed.
   */
  private async keepingBlob<T>(
    workspaceId: string,
    key: string,
    write: Promise<T>
  ): Promise<T> {
    try {
      return await write;
    } catch (err) {
      if (err instanceof ReportRefused) await this.deleteBlob(workspaceId, key);
      return orConflict(Promise.reject(err));
    }
  }

  private async deleteBlob(workspaceId: string, key: string) {
    try {
      await this.blobs.delete(workspaceId, key, true);
    } catch (err) {
      this.logger.warn(`deleting blob ${key} failed: ${err}`);
    }
  }
}
