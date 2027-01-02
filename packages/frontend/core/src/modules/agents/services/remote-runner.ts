import { UserFriendlyError } from '@notesgraph/error';
import { Service } from '@notesgraph/infra';

import { FetchService, type WorkspaceServerService } from '../../cloud';
import type { AgentAccess } from '../stores/agents';
import type { ChecksState, MergeReadiness } from './deployments';
import type { RunChanges } from './run-changes';
import type { SkillText } from './skills-prompt';

/**
 * Runs an agent on a registered device instead of in this browser.
 *
 * The job is queued against the device registry and the device claims it;
 * nothing here connects to the machine. That direction matters: a device in
 * the field sits behind NAT, and having it initiate every connection means
 * the server never needs a route in, and no credential for it lives here.
 */

/**
 * The skills the editor offers a Claude agent, by the names the server's
 * catalog knows (agent-profiles.ts SKILL_CATALOG); it drops any other.
 */
export const AGENT_SKILLS: { name: string; desc: string }[] = [
  { name: 'antislop', desc: 'Core filter against generic AI output' },
  { name: 'antislop-ui', desc: 'Color, layout, components, motion' },
  { name: 'antislop-copywriting', desc: 'Headlines, tone, prose' },
  { name: 'antislop-human', desc: 'Contrast, keyboard, focus, states' },
  {
    name: 'antislop-layoutmobile',
    desc: 'Layouts that reflow phone to desktop',
  },
  { name: 'antislop-code', desc: 'Code comment hygiene' },
  { name: 'ponytail', desc: 'Smallest change that fully solves the task' },
  { name: 'ponytail-review', desc: 'Plain-English review of a change' },
  { name: 'ponytail-audit', desc: 'Ranked quality audit of a whole repo' },
  { name: 'ponytail-debt', desc: 'Ledger of deferred shortcut: comments' },
  {
    name: 'loop-design-check',
    desc: 'Goals and guards for an agent loop, so it cannot run away',
  },
  { name: 'omniseek-investigate', desc: 'Deep multi-source research method' },
  {
    name: 'video-use',
    desc: 'Edit video by conversation: transcribe, cut, grade, captions',
  },
];

/**
 * A note titled "Skill: <name>", offered as a skill beside the catalog's
 * (the server's plugins/registry/skill-notes.ts). An agent names it by
 * `ref` ("note:<docId>"); the server only hands a run the ones in its own
 * workspace.
 */
export interface SkillNote {
  ref: string;
  name: string;
  title: string;
  docId: string;
}

/**
 * A skill or an agent imported into the workspace's skill library from a
 * git repository (the server's plugins/registry/library). An agent is given
 * a library skill by `ref` ("library:<id>"), as it is a skill note.
 */
export interface LibraryItem {
  id: string;
  ref: string;
  kind: 'skill' | 'agent';
  name: string;
  description: string;
  source: { repo: string; ref: string; sha: string; path: string; url: string };
  files: string[];
  analysis: LibraryAnalysis | null;
  analysisState: 'none' | 'running' | 'done' | 'failed' | string;
  analysisJobId: string | null;
  analysisError: string | null;
  analyzedAt: string | null;
  approvedPermissions: string[];
  /**
   * The analysis's permissions that can be approved ahead of time; the rest
   * (a whole shell, a command that deploys, publishes or deletes) keep
   * asking on every run.
   */
  approvable: string[];
  /** For an agent: what a NotesGraph agent made from it is given. */
  agent?: { tools: string[]; model: string; instructions: string };
  createdAt: string;
  updatedAt: string;
}

/** What an analysis run found a library item needs to run. */
export interface LibraryAnalysis {
  summary: string;
  dependencies: { command: string; install?: string; update?: string }[];
  /** The operating systems it needs; empty when any will do. */
  platforms: ('macos' | 'linux' | 'windows')[];
  platformReason: string;
  placement: 'any' | 'cloud' | 'device';
  placementReason: string;
  needs: { network: boolean; browser: boolean; gpu: boolean };
  secrets: string[];
  permissions: string[];
  notes: string;
}

/** What a GitHub link offers the library, before importing. */
export interface LibraryPreview {
  repo: string;
  ref: string;
  sha: string;
  path: string;
  items: {
    kind: 'skill' | 'agent';
    name: string;
    description: string;
    path: string;
    files: number;
    skipped: number;
    existing: 'same' | 'changed' | null;
  }[];
}

/** Whether a note's title makes it a skill note. */
export const isSkillNoteTitle = (title: string | undefined | null) =>
  /^\s*skill\s*:\s*\S/i.test(title ?? '');

/** The skills a Claude model gets when the agent doesn't choose. */
export const defaultSkillsFor = (model: string | undefined): string[] =>
  model === RESEARCH_MODEL
    ? ['omniseek-investigate']
    : model === VIDEO_EDITOR_MODEL
      ? ['video-use']
      : model === VIDEO_MAKER_MODEL
        ? [
            'hyperframes',
            'hyperframes-cli',
            'media-use',
            'hyperframes-registry',
          ]
        : AGENT_SKILLS.map(s => s.name).filter(n => n.startsWith('antislop'));

/**
 * The model a remote agent names to run as Claude Code on the device, with
 * NotesGraph's tools and a way to ask the reader things (`wf agent serve`
 * keys on this exact string).
 */
export const CLAUDE_CODE_MODEL = 'claude-code';

/**
 * The same Claude Code, started on the device the way `wf start` + `wf ai`
 * start a task: a ticket in the device's task backend, wf's branch and
 * worktree, the project's Claude account, skills and task memory.
 */
export const WORKFLOW_MODEL = 'workflow';

/**
 * Claude Code with the device's OmniSeek attached (github.com/Battam1111/omniseek):
 * cross-lingual search, reading papers and PDFs, transcription, and a
 * citation graph, for runs that research rather than edit.
 */
export const RESEARCH_MODEL = 'research';

/**
 * Claude Code with the video-use skill (github.com/browser-use/video-use)
 * on a device that has ffmpeg and the footage: it transcribes, proposes a
 * cut, renders previews and iterates. Previews come back to the phone as
 * attachments on its questions (`RemoteQuestion.attachments`); the server's
 * `video-editor` profile supplies the helpers as automation tools.
 */
export const VIDEO_EDITOR_MODEL = 'video-editor';

/**
 * Claude Code with HyperFrames (github.com/heygen-com/hyperframes) on a Mac
 * with Node 22.19+ and ffmpeg: it makes a video from a note's brief and
 * script, records the web app (demo mode) and wf in a terminal, and sends
 * each preview to the phone like the video editor. The server's
 * `video-maker` profile supplies the tools.
 */
export const VIDEO_MAKER_MODEL = 'video-maker';

/**
 * The device key of the server's own runner (tools/agent-runner): Claude
 * Code, Workflow and Research agents run there with no Mac on.
 */
export const CLOUD_DEVICE_KEY = 'cloud';

/**
 * No model at all: the device runs `instructions` as a shell command and its
 * output is the result. Only on devices whose owner turned it on
 * (`agent.allow_commands` in the wf config); monitors and the Deployments
 * screen use it to read things only that machine can.
 */
export const COMMAND_MODEL = 'command';

/** Models that run Claude Code on the device; they exist only remotely. */
export const isDeviceClaudeModel = (model: string | undefined) =>
  model === CLAUDE_CODE_MODEL ||
  model === WORKFLOW_MODEL ||
  model === RESEARCH_MODEL ||
  model === VIDEO_EDITOR_MODEL ||
  model === VIDEO_MAKER_MODEL;

/**
 * Where an agent set up in the editor is saved. Claude Code (or Workflow,
 * Research) picked under "Cloud (server copilot)" runs on the server's own
 * runner, so it is saved as that device: every run, monitor and deployment
 * path then treats it like any other device run. Anything else is kept as
 * picked, with a device only on a remote agent and no device-only model
 * carried to a runtime that would read it as an unknown model name.
 */
export const savedPlacement = <H extends string>(
  harness: H | undefined,
  model: string | undefined,
  deviceKey: string | undefined
): { harness: H | 'remote' | undefined; model?: string; deviceKey?: string } =>
  harness === 'cloud' && isDeviceClaudeModel(model)
    ? { harness: 'remote', model, deviceKey: CLOUD_DEVICE_KEY }
    : {
        harness,
        model:
          isDeviceClaudeModel(model) && harness !== 'remote'
            ? undefined
            : model,
        deviceKey: harness === 'remote' ? deviceKey : undefined,
      };

/**
 * The editor's view of a saved agent: Claude Code on the server's runner
 * reads back as "Cloud", where it was picked.
 */
export const editorHarness = <H extends string>(
  harness: H | undefined,
  model: string | undefined,
  deviceKey: string | undefined
): H | 'cloud' | undefined =>
  harness === 'remote' &&
  deviceKey === CLOUD_DEVICE_KEY &&
  isDeviceClaudeModel(model)
    ? 'cloud'
    : harness;

/** What a device Claude model is called in lists; null for any other model. */
export const deviceHarnessName = (model: string | undefined) =>
  model === RESEARCH_MODEL
    ? 'Research'
    : model === WORKFLOW_MODEL
      ? 'Workflow'
      : model === CLAUDE_CODE_MODEL
        ? 'Claude Code'
        : model === VIDEO_EDITOR_MODEL
          ? 'Video editor'
          : model === VIDEO_MAKER_MODEL
            ? 'Video maker'
            : null;

/** Something a running job asked the person who started it. */
export interface RemoteQuestion {
  id: string;
  /** 'question' wants text back; 'permission' wants allow or deny. */
  kind: 'question' | 'permission';
  text: string;
  /** For a permission: the tool input being approved. */
  detail: string | null;
  /** For a question: choices to pick from. Absent from older servers. */
  options?: string[];
  /**
   * Workspace blob keys of files the run attached to the question (a video
   * preview to approve, a filmstrip). Resolve with
   * `RemoteAgentRunnerService.blobUrl`. Absent from older servers.
   */
  attachments?: string[];
  answer: string | null;
  allowed: boolean | null;
  createdAt: number;
  answeredAt: number | null;
}

/** A file a run uploaded to the workspace (registry jobs `artifacts`). */
export interface RemoteArtifact {
  id: string;
  /** Workspace blob key; see `RemoteAgentRunnerService.blobUrl`. */
  key: string;
  name: string;
  mime: string;
  size: number;
  /** Server-relative URL the blob is served at. */
  url: string;
  createdAt: number;
}

/** What kind of media an attachment or artifact is, by its file extension. */
export const attachmentKind = (
  keyOrName: string
): 'video' | 'image' | 'file' => {
  const ext = /\.([a-z0-9]+)$/i.exec(keyOrName)?.[1]?.toLowerCase();
  if (!ext) return 'file';
  if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) return 'video';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) return 'image';
  return 'file';
};

/** The file name at the end of a blob key or URL. */
export const attachmentName = (keyOrUrl: string) =>
  decodeURIComponent(keyOrUrl.split('/').pop() ?? keyOrUrl);

/** A run's public read-only link (see the server's registry/share.ts). */
export interface RunShare {
  token: string;
  url: string;
  /** When the snapshot it shows was taken, epoch seconds. */
  sharedAt: number;
}

/** What a share link shows: a snapshot, not the live run. */
export interface SharedRun {
  title: string | null;
  status: string;
  log: string;
  result: string | null;
  error: string | null;
  questions: {
    kind: string;
    text: string;
    answer: string | null;
    allowed: boolean | null;
  }[];
  sharedAt: number;
}

export interface RemoteJob {
  id: string;
  deviceKey: string;
  /** The agent it runs as, and its model; null for a shell command. */
  agentId: string;
  agentName: string;
  model: string | null;
  /** The agent's instructions, and the item it was started on, as text. */
  instructions?: string;
  context?: string;
  /**
   * 'held' while the workspace's prestart automations check it; 'moved'
   * once it goes on as another job (`movedTo`) on another device.
   */
  status:
    | 'held'
    | 'queued'
    | 'running'
    | 'done'
    | 'error'
    | 'cancelled'
    | 'moved';
  /**
   * Its latest lifecycle record: the status, or 'waiting' while a running
   * job has a question open for a person. Absent from older servers.
   */
  state?: string;
  /** When it entered that state (seconds). Absent from older servers. */
  stateSince?: number;
  /** On a moved job: the job it goes on as. Absent from older servers. */
  movedTo?: string | null;
  /** The moved job this one goes on from. Absent from older servers. */
  movedFrom?: string | null;
  /**
   * On a running job: the device it is being moved to, while its runner
   * sends a last checkpoint. Absent from older servers.
   */
  moveTo?: string | null;
  /** The newest checkpoint its runner sent: its number, and when (seconds). */
  checkpointSeq?: number | null;
  checkpointAt?: number | null;
  /** What the run is called; the agent may rename it. Absent from older servers. */
  title?: string | null;
  result: string | null;
  error: string | null;
  steps: number;
  /** tmux session on the device; `tmux attach -t` it there to watch. */
  tmuxSession: string | null;
  /**
   * Epoch seconds a queued job waits until: the device hit its Claude
   * session limit and the job runs again once it resets.
   */
  runAfter?: number | null;
  /**
   * Epoch seconds the runner holding a running job must next report by;
   * past it the runner has gone quiet. Absent from older servers.
   */
  leaseExpiresAt?: number | null;
  /**
   * "Allow all": every tool the run asks for is allowed without asking.
   * Absent from older servers.
   */
  allowAllTools?: boolean;
  /** What the run cost in USD, once its runner reports it. Absent from older servers. */
  costUsd?: number | null;
  /** Tokens the run used, once its runner reports them. Absent from older servers. */
  tokens?: number | null;
  /** The cost cap the run was queued with, in USD. */
  maxCostUsd?: number | null;
  /** The permission level the run was queued with; unset is `write`. */
  access?: AgentAccess | null;
  /** Transcript from absolute offset `logFrom` to `logEnd`. */
  log?: string;
  logFrom?: number;
  logEnd?: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** When it was queued (seconds); absent from older servers. */
  createdAt?: number;
  /** In the answer to a start: the same was already asked for, and this is that run. */
  shared?: boolean;
  /** The note (and block) it was started on, when it was started on one. */
  targetKind?: string | null;
  docId?: string | null;
  blockId?: string | null;
  /**
   * The automation whose run queued it; such a run may be on no note.
   * Absent from older servers.
   */
  startedByAutomation?: string | null;
  /** For a plan's step: the plan run it belongs to (plans.ts). */
  planRunId?: string | null;
  /** Present on single-job reads. */
  questions?: RemoteQuestion[];
  /** What the starter sent the run while it worked. Single-job reads only. */
  steers?: RemoteSteer[];
  /**
   * The run's decision log, oldest first. Single-job reads only; absent
   * from older servers.
   */
  decisions?: RemoteDecision[];
  /**
   * Files the run uploaded (previews, renders). Single-job reads only;
   * absent from older servers.
   */
  artifacts?: RemoteArtifact[];
  /**
   * What the run changed, recorded by its runner as it ended; null when it
   * recorded nothing (an older runner). Single-job reads only.
   */
  changes?: RunChanges | null;
  /** How its starter rated the ended run; null or absent until they do. */
  rating?: RunRating | null;
}

/** A 👍 or 👎 on an ended run, with what was wrong. */
export interface RunRating {
  value: 'up' | 'down';
  note: string | null;
  /** Epoch seconds. */
  at: number;
}

/**
 * An instruction sent to a running job. Its runner takes it on its next
 * step, and the server writes it into the transcript then.
 */
export interface RemoteSteer {
  id: string;
  text: string;
  createdAt: number;
  /** When the runner took it; null while it waits. */
  deliveredAt: number | null;
}

/**
 * A row of a run's decision log (mcp__run__log_decision): what it picked,
 * why, what that rests on and what came of it.
 */
export interface RemoteDecision {
  id: string;
  decision: string;
  why: string;
  evidence: string | null;
  result: string | null;
  /** Epoch seconds. */
  at: number;
}

/** A workspace's agent spend this month, against its budget if it has one. */
export interface AgentBudget {
  /** Unset when there is no budget. */
  monthlyUsd: number | null;
  spentUsd: number;
  /** 'YYYY-MM' */
  month: string;
}

/** What one ended device or cloud run used; null parts went unreported. */
export interface SpentRun {
  docId: string | null;
  status: string;
  /** ISO time the run was queued. */
  createdAt: string;
  durationMs: number | null;
  costUsd: number | null;
  tokens: number | null;
}

export const openQuestions = (job: RemoteJob): RemoteQuestion[] =>
  (job.questions ?? []).filter(q => !q.answeredAt);

/** Messages sent to the job that its runner hasn't taken yet. */
export const waitingSteers = (job: RemoteJob): RemoteSteer[] =>
  (job.steers ?? []).filter(s => !s.deliveredAt);

/** One step of {@link RemoteAgentRunnerService.watch}. */
export interface RemoteJobUpdate {
  job: RemoteJob;
  /** Transcript text that is new since the previous update. */
  logDelta: string;
  /**
   * Queued, not held for a session limit, and not picked up for longer than
   * a free device takes to claim a job: every job slot there is taken.
   */
  waitingForSlot?: boolean;
}

/**
 * What the server's running build was deployed from (`deploy-info.json`,
 * written by scripts/prod/redeploy.sh). Null where a build has no record.
 */
/**
 * A repo's branches as the Deployments screen ships it: set per repo on the
 * screen, never guessed, since they differ (stage and main for a repo that
 * releases from stage).
 */
export interface DeployRepo {
  /** owner/name, as in its pull request URLs. */
  repo: string;
  /** Where its pull requests merge. */
  baseBranch: string;
  /** What prod deploys from. */
  deployBranch: string;
}

export interface DeployInfo {
  /** owner/name, as in its pull request URLs. */
  repo: string;
  commit: string;
  branch: string;
  subject: string;
  /** The synced tree had uncommitted changes on top of `commit`. */
  dirty: boolean;
  deployedAt: string;
  /** Pull requests merged into `commit`, newest first (bounded). */
  pullRequests: number[];
  /**
   * The app's feature flags in the build, by the commit that added each.
   * Missing on records from before flags were stamped.
   */
  featureFlags?: Record<string, string>;
}

/** The repo the Deployments screen releases, and how (one per workspace). */
export interface ReleaseSettings {
  /** owner/name */
  repo: string;
  /** Where pull requests merge (stage). */
  baseBranch: string;
  /** What prod deploys from (main). */
  deployBranch: string;
  /** The GitHub Actions workflow that deploys, e.g. deploy-prod.yml. */
  workflowFile: string;
}

/** Where the server's GitHub token comes from; null when it has none. */
export interface ReleaseToken {
  source: 'secret' | 'env' | null;
}

/** An open or merged pull request, as the server read it from GitHub. */
export interface ReleasePull {
  number: number;
  title: string;
  url: string;
  branch: string;
  author: string;
  draft: boolean;
  /** GitHub's mergeable_state: clean, dirty, unstable, blocked, unknown… */
  mergeableState: string;
  headSha: string;
  checks: ChecksState;
  readiness: MergeReadiness;
  mergedAt: string | null;
}

/** One run of the deploy workflow. */
export interface ReleaseRun {
  id: number;
  url: string;
  /** The commit it deployed (the deploy branch's head when it started). */
  sha: string;
  /** GitHub's status: queued, in_progress, waiting, completed… */
  status: string;
  /** success, failure, cancelled…; null until it ends. */
  conclusion: string | null;
  startedAt: string;
  durationMs: number | null;
  /** The image it rolled prod back to, for a rollback run. */
  rollbackTo: string | null;
  /** Pull requests this release took out (since the previous good one). */
  prs: number[];
}

export type ReleaseStepName = 'Build image' | 'Roll the box' | 'Verify';
export type ReleaseStepStatus =
  | 'pending'
  | 'running'
  | 'done'
  | 'failed'
  | 'skipped';
export type ProductionStatus =
  | 'live'
  | 'deploying'
  | 'failed'
  | 'rolled-back'
  | 'unknown';

/** A task block a pull request is linked to (its URL or ticket key). */
export interface ReleaseTask {
  docId: string;
  blockId: string;
  title: string;
  status: string | null;
}

/** Everything the Deployments screen shows (GET /releases). */
export interface ReleaseState {
  settings: ReleaseSettings | null;
  token: ReleaseToken;
  production: {
    deployInfo: DeployInfo | null;
    run: ReleaseRun | null;
    status: ProductionStatus;
    steps: { name: ReleaseStepName; status: ReleaseStepStatus }[];
    mainSha: string | null;
    stageSha: string | null;
    /** The deploy branch has commits the base branch lacks (a hotfix). */
    diverged: boolean;
  };
  next: { sha: string | null; commits: number; prs: ReleasePull[] };
  open: ReleasePull[];
  history: ReleaseRun[];
  /** Linked tasks by pull request number. */
  tasks: Record<number, ReleaseTask[]>;
  /** The Android APK's builds; absent or null from older servers. */
  android?: AndroidApkState | null;
  fetchedAt: string;
  error: string | null;
}

/** One run of build-apk.yml. */
export interface ApkRun {
  id: number;
  url: string;
  /** The branch or commit it was asked to build; null if untitled. */
  ref: string | null;
  forced: boolean;
  status: string;
  conclusion: string | null;
  startedAt: string;
  durationMs: number | null;
  /** It ended without building: no app changes since the published APK. */
  skipped: boolean;
}

/** The APK the download page serves. */
export interface ApkPublished {
  /** The commit it was built from. */
  sha: string;
  ref: string | null;
  builtAt: string | null;
  runUrl: string | null;
  source: 'manifest' | 'release';
}

/** The Android APK on the Deployments screen (state.android). */
export interface AndroidApkState {
  workflowFile: string;
  run: ApkRun | null;
  building: boolean;
  published: ApkPublished | null;
  /** App-affecting files the deploy branch changed since the published APK. */
  pendingChanges: number | null;
  error: string | null;
}

export interface EnqueueRemoteJob {
  deviceKey: string;
  /** The ended job on this device whose session this one carries on. */
  continues?: string;
  /**
   * The run this job is a side conversation about. The server gives it that
   * run's permissions (level, Allow all, skills) in place of any sent here.
   */
  forkOf?: string;
  agentId: string;
  agentName: string;
  instructions: string;
  context: string;
  model?: string;
  tools?: string[];
  /** Skills the run gets, by name; unset for the model's default set. */
  skills?: string[];
  maxSteps?: number;
  /** The most the run may spend, in USD; unset is no cap. */
  maxCostUsd?: number;
  /** What the run may do without asking; unset is `write`. */
  access?: AgentAccess;
  /** What the run starts out called; the agent may rename it. */
  title?: string;
  targetKind?: string;
  docId?: string;
  blockId?: string;
  /**
   * Task blocks in `docId` the run is on. The server marks them queued, in
   * progress once a device claims the job, and hands them back when it ends.
   */
  taskIds?: string[];
}

/** How often to ask the server whether a remote run has moved on. */
const POLL_MS = 1500;
/**
 * How long a device with a free slot can take to claim a job: `wf agent
 * serve` asks for work every 5 seconds, so a job still queued after several
 * of those is waiting for a slot rather than for the next ask.
 */
export const SLOT_WAIT_AFTER_MS = 20_000;
/**
 * How long following a run rides out the server being unreachable before
 * giving up on it. A deploy restarts the server for about half a minute; the
 * run carries on on its device meanwhile and must not be recorded as failed.
 */
const WATCH_OUTAGE_MS = 3 * 60_000;
/** Most earlier jobs of a moved run whose transcripts are shown with it. */
const MAX_MOVES_SHOWN = 5;

/**
 * Whether a failed read is the server being briefly away (a restart's 502,
 * no network) rather than an answer: a 4xx says the job is gone or not ours,
 * and asking again won't change that.
 */
/**
 * Whether a failed request is worth trying again. A request that gives up
 * after its 15 seconds comes back as 499 (REQUEST_ABORTED), not as a network
 * error: it is an outage like any other. (watch() checks its own signal
 * first, so a 499 there is never the run being stopped.) Before this, one
 * slow poll failed the run with "Network error: timeout after 15000ms"
 * while its device carried on and finished it.
 */
export const isTransient = (err: unknown) =>
  !(err instanceof UserFriendlyError) ||
  err.status === 429 ||
  err.status === 499 ||
  err.status < 400 ||
  err.status >= 500;

export class RemoteAgentRunnerService extends Service {
  constructor(private readonly workspaceServerService: WorkspaceServerService) {
    super();
  }

  /**
   * FetchService lives in the server scope, not the workspace scope this
   * service is registered in, so it has to be reached through the
   * workspace's server rather than injected. Taking it as a constructor
   * dependency compiles fine and then throws
   * "Missing dependency [FetchService]" the first time anything resolves
   * this service - which is at render, so the settings pane crashes.
   *
   * Null for a local workspace: there is no server to run anything on.
   */
  private get fetchService(): FetchService | undefined {
    return this.workspaceServerService.server?.scope.get(FetchService);
  }

  /** False for a local workspace, which has no server to run jobs on. */
  get hasServer(): boolean {
    return !!this.fetchService;
  }

  private base(workspaceId: string) {
    return `/api/registry/workspaces/${encodeURIComponent(workspaceId)}`;
  }

  /**
   * Where a workspace blob (a question attachment, an artifact) is served,
   * as an absolute URL on the workspace's server: a relative one would
   * resolve against the app's own origin in Electron and on the phone.
   * Null for a local workspace.
   */
  blobUrl(workspaceId: string, key: string): string | null {
    const server = this.workspaceServerService.server;
    if (!server) return null;
    const path = `/api/workspaces/${encodeURIComponent(workspaceId)}/blobs/${encodeURIComponent(key)}`;
    return new URL(path, server.baseUrl).toString();
  }

  /** What a text artifact (a cut list) holds. */
  async blobText(
    workspaceId: string,
    key: string,
    signal?: AbortSignal
  ): Promise<string> {
    const fetchService = this.fetchService;
    if (!fetchService) {
      throw new Error('This workspace is local, so it has no server to ask.');
    }
    // A store with signed URLs is asked for the URL rather than redirected to:
    // the redirect would carry this request's headers, which it may refuse.
    let response = await fetchService.fetch(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/blobs/${encodeURIComponent(key)}?redirect=manual`,
      { signal }
    );
    // The server sends a JSON file as text/json, so this is only ever the URL.
    if (response.headers.get('content-type')?.startsWith('application/json')) {
      const { url } = (await response.json()) as { url: string };
      response = await fetch(url, { signal });
    }
    if (!response.ok) {
      throw new Error(`the server answered ${response.status}.`);
    }
    return response.text();
  }

  private async json<T>(url: string, init?: RequestInit): Promise<T> {
    const fetchService = this.fetchService;
    if (!fetchService) {
      throw new Error(
        'This workspace is local, so there is no server to run an agent on.'
      );
    }
    const response = await fetchService.fetch(url, {
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
    });
    if (!response.ok) {
      // The server's message is the useful part -- "not an agent target",
      // "no such device" -- so surface it rather than a bare status code.
      let detail = `${response.status}`;
      try {
        const body = (await response.json()) as { message?: string };
        if (body?.message) detail = body.message;
      } catch {
        // non-JSON error body; the status is all we have
      }
      throw new Error(detail);
    }
    // An API path the server doesn't have falls through to the SPA, which
    // answers 200 with index.html. Catch that here so it reads as "not
    // deployed" rather than as a JSON parse error.
    const text = await response.text();
    if (text.trimStart().startsWith('<')) {
      throw new Error(
        'The agent jobs API is not available on this server yet.'
      );
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Unexpected response from ${url}`);
    }
  }

  /** The run's public link, if it has one. */
  async getShare(workspaceId: string, jobId: string): Promise<RunShare | null> {
    const data = await this.json<{ share: RunShare | null }>(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/share`
    );
    return data.share;
  }

  /** Make the run's public link, or refresh what it shows. */
  async share(workspaceId: string, jobId: string): Promise<RunShare> {
    const data = await this.json<{ share: RunShare }>(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/share`,
      { method: 'POST' }
    );
    return data.share;
  }

  async unshare(workspaceId: string, jobId: string): Promise<void> {
    await this.json(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/share`,
      { method: 'DELETE' }
    );
  }

  /** Each repo's branches, as the Deployments screen ships it. */
  async deployRepos(workspaceId: string): Promise<DeployRepo[]> {
    const data = await this.json<{ repos: DeployRepo[] }>(
      `${this.base(workspaceId)}/deploy-repos`
    );
    return data.repos;
  }

  async setDeployRepo(
    workspaceId: string,
    repo: DeployRepo
  ): Promise<DeployRepo[]> {
    const data = await this.json<{ repos: DeployRepo[] }>(
      `${this.base(workspaceId)}/deploy-repos`,
      { method: 'POST', body: JSON.stringify(repo) }
    );
    return data.repos;
  }

  async removeDeployRepo(
    workspaceId: string,
    repo: string
  ): Promise<DeployRepo[]> {
    const data = await this.json<{ repos: DeployRepo[] }>(
      `${this.base(workspaceId)}/deploy-repos/remove`,
      { method: 'POST', body: JSON.stringify({ repo }) }
    );
    return data.repos;
  }

  /**
   * What the Deployments screen shows, read from GitHub by the server
   * (plugins/registry/releases). `fresh` skips the server's cache.
   */
  async releaseState(
    workspaceId: string,
    fresh = false
  ): Promise<ReleaseState> {
    const data = await this.json<{ state: ReleaseState }>(
      `${this.base(workspaceId)}/releases${fresh ? '?fresh=1' : ''}`
    );
    return data.state;
  }

  /** The repo the screen releases, and where its GitHub token comes from. */
  async releaseSettings(
    workspaceId: string
  ): Promise<{ settings: ReleaseSettings | null; token: ReleaseToken }> {
    return this.json(`${this.base(workspaceId)}/releases/settings`);
  }

  async setReleaseSettings(
    workspaceId: string,
    settings: ReleaseSettings
  ): Promise<{ settings: ReleaseSettings | null; token: ReleaseToken }> {
    return this.json(`${this.base(workspaceId)}/releases/settings`, {
      method: 'POST',
      body: JSON.stringify(settings),
    });
  }

  /** Whether the token reaches the repo with the rights releases need. */
  async testReleaseToken(
    workspaceId: string
  ): Promise<{ ok: boolean; error: string | null }> {
    return this.json(`${this.base(workspaceId)}/releases/settings/test`, {
      method: 'POST',
    });
  }

  /**
   * Merge a pull request into the base branch with a merge commit, and
   * delete its branch. Refused when its head moved past `headSha`.
   */
  async mergePull(
    workspaceId: string,
    input: { number: number; headSha: string }
  ): Promise<{ merged: boolean; sha: string; state: ReleaseState }> {
    return this.json(`${this.base(workspaceId)}/releases/merge`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** Close a pull request without merging it; its branch is kept. */
  async closePull(
    workspaceId: string,
    input: { number: number }
  ): Promise<{ closed: boolean; state: ReleaseState }> {
    return this.json(`${this.base(workspaceId)}/releases/close`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** Merge each ready one, oldest first; drafts and conflicts are skipped. */
  async mergeAllPulls(
    workspaceId: string,
    input: { numbers: number[] }
  ): Promise<{
    merged: number[];
    skipped: { number: number; why: string }[];
    state: ReleaseState;
  }> {
    return this.json(`${this.base(workspaceId)}/releases/merge-all`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** Fast-forward the deploy branch to `sha` and start the deploy workflow. */
  async release(
    workspaceId: string,
    input: { sha: string }
  ): Promise<{ run: ReleaseRun | null; state: ReleaseState }> {
    return this.json(`${this.base(workspaceId)}/releases/release`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** Deploy the deploy branch again as it is. */
  async redeploy(workspaceId: string): Promise<{ state: ReleaseState }> {
    return this.json(`${this.base(workspaceId)}/releases/redeploy`, {
      method: 'POST',
    });
  }

  /** Put prod back on the image of an earlier successful release. */
  async rollback(
    workspaceId: string,
    input: { imageSha: string }
  ): Promise<{ state: ReleaseState }> {
    return this.json(`${this.base(workspaceId)}/releases/rollback`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** Build the Android APK from `ref` (build-apk.yml), forced or if changed. */
  async buildApk(
    workspaceId: string,
    input: { ref: string; force: boolean }
  ): Promise<{ run: ApkRun | null; state: ReleaseState }> {
    return this.json(`${this.base(workspaceId)}/releases/apk`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** Re-run a failed deploy run. */
  async retryRun(
    workspaceId: string,
    input: { runId: number }
  ): Promise<{ state: ReleaseState }> {
    return this.json(`${this.base(workspaceId)}/releases/retry`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  /** What the server is running, for checking pull requests against. */
  async deployInfo(): Promise<DeployInfo | null> {
    const data = await this.json<{ deployInfo?: DeployInfo | null }>(
      '/api/server/deploy-info'
    );
    return data.deployInfo ?? null;
  }

  async agentTargets(workspaceId: string) {
    const data = await this.json<{
      devices: {
        key: string;
        name: string;
        state: string;
        kind: string;
        /** The folder the device works in, when it was registered with one. */
        path?: string | null;
      }[];
    }>(`${this.base(workspaceId)}/devices?agentTarget=true`);
    return data.devices;
  }

  /** This month's agent spend in the workspace, and its budget if one is set. */
  async budget(workspaceId: string): Promise<AgentBudget> {
    const data = await this.json<{ budget: AgentBudget }>(
      `${this.base(workspaceId)}/agent-budget`
    );
    return data.budget;
  }

  /** Set the monthly budget in USD, or clear it with null. */
  async setBudget(
    workspaceId: string,
    monthlyUsd: number | null
  ): Promise<AgentBudget> {
    const data = await this.json<{ budget: AgentBudget }>(
      `${this.base(workspaceId)}/agent-budget`,
      { method: 'POST', body: JSON.stringify({ monthlyUsd }) }
    );
    return data.budget;
  }

  /** Device and cloud runs that ended in the last `days` days, newest first. */
  async spend(workspaceId: string, days: number): Promise<SpentRun[]> {
    const data = await this.json<{ runs: SpentRun[] }>(
      `${this.base(workspaceId)}/agent-spend?days=${days}`
    );
    return data.runs;
  }

  /**
   * The workspace's skill notes ("Skill: <name>"), which an agent can be
   * given beside the catalog's skills by their `ref`. Empty on a server
   * that predates them.
   */
  async skillNotes(workspaceId: string): Promise<SkillNote[]> {
    try {
      const data = await this.json<{ skills?: SkillNote[] }>(
        `${this.base(workspaceId)}/skills`
      );
      return data.skills ?? [];
    } catch {
      return [];
    }
  }

  /**
   * The text of an agent's skills (catalog names, `note:` and `library:`
   * refs), for a run in the tab to put in its prompt. Throws when the
   * server can't give them, so the run can say why it went without.
   */
  async skillTexts(workspaceId: string, refs: string[]): Promise<SkillText[]> {
    const data = await this.json<{ skills?: SkillText[] }>(
      `${this.base(workspaceId)}/skills/text`,
      { method: 'POST', body: JSON.stringify({ refs }) }
    );
    return data.skills ?? [];
  }

  /** The workspace's skill library; none for a local workspace. */
  async library(workspaceId: string): Promise<LibraryItem[]> {
    if (!this.fetchService) return [];
    const data = await this.json<{ items: LibraryItem[] }>(
      `${this.base(workspaceId)}/library`
    );
    return data.items ?? [];
  }

  /** What a GitHub link offers, without importing it. */
  async libraryPreview(
    workspaceId: string,
    url: string
  ): Promise<LibraryPreview> {
    return this.json(`${this.base(workspaceId)}/library/preview`, {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  }

  /** Import the chosen paths of a link, at the commit its preview showed. */
  async libraryImport(
    workspaceId: string,
    body: { url: string; sha?: string; paths?: string[] }
  ): Promise<LibraryItem[]> {
    const data = await this.json<{ items: LibraryItem[] }>(
      `${this.base(workspaceId)}/library/import`,
      { method: 'POST', body: JSON.stringify(body) }
    );
    return data.items;
  }

  async libraryAnalyze(workspaceId: string, id: string): Promise<LibraryItem> {
    const data = await this.json<{ item: LibraryItem }>(
      `${this.base(workspaceId)}/library/${encodeURIComponent(id)}/analyze`,
      { method: 'POST', body: '{}' }
    );
    return data.item;
  }

  /** Approve permissions for every run given the item. */
  async libraryApprove(
    workspaceId: string,
    id: string,
    permissions: string[]
  ): Promise<LibraryItem> {
    const data = await this.json<{ item: LibraryItem }>(
      `${this.base(workspaceId)}/library/${encodeURIComponent(id)}/permissions`,
      { method: 'POST', body: JSON.stringify({ permissions }) }
    );
    return data.item;
  }

  /** Install the item's dependencies on a device; returns the run's job id. */
  async libraryPrepare(
    workspaceId: string,
    id: string,
    deviceKey: string
  ): Promise<string> {
    const data = await this.json<{ jobId: string }>(
      `${this.base(workspaceId)}/library/${encodeURIComponent(id)}/prepare`,
      { method: 'POST', body: JSON.stringify({ deviceKey }) }
    );
    return data.jobId;
  }

  async libraryRemove(workspaceId: string, id: string): Promise<void> {
    await this.json(
      `${this.base(workspaceId)}/library/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
  }

  /** A skill note rendered as a Claude Code SKILL.md, as a runner gets it. */
  async skillNoteMd(workspaceId: string, docId: string): Promise<string> {
    const fetchService = this.fetchService;
    if (!fetchService) {
      throw new Error('This workspace is local, so there is no server to ask.');
    }
    const response = await fetchService.fetch(
      `${this.base(workspaceId)}/skills/${encodeURIComponent(docId)}/SKILL.md`
    );
    const text = await response.text();
    if (!response.ok || text.trimStart().startsWith('<')) {
      throw new Error(
        response.status === 404
          ? 'Only a note titled “Skill: <name>” can be exported as a skill.'
          : `Could not export the skill (${response.status}).`
      );
    }
    return text;
  }

  async enqueue(
    workspaceId: string,
    input: EnqueueRemoteJob
  ): Promise<RemoteJob> {
    const { deviceKey, ...body } = input;
    const data = await this.json<{ job: RemoteJob }>(
      `${this.base(workspaceId)}/devices/${encodeURIComponent(deviceKey)}/jobs`,
      { method: 'POST', body: JSON.stringify(body) }
    );
    return data.job;
  }

  async get(
    workspaceId: string,
    jobId: string,
    logFrom = 0
  ): Promise<RemoteJob> {
    const data = await this.json<{ job: RemoteJob }>(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}?logFrom=${logFrom}`
    );
    return data.job;
  }

  /**
   * The workspace's newest agent runs, any device, ended or not, without
   * their transcripts: what the Agents page adopts runs it didn't start from.
   */
  async listJobs(workspaceId: string, limit = 100): Promise<RemoteJob[]> {
    const data = await this.json<{ jobs: RemoteJob[] }>(
      `${this.base(workspaceId)}/jobs?kind=agent&limit=${limit}`
    );
    return data.jobs;
  }

  /** Answer a question a job asked; only its starter is allowed to. */
  async answer(
    workspaceId: string,
    jobId: string,
    questionId: string,
    /** `allowAll` (with `allowed: true`): allow every later tool in the run. */
    answer: { answer?: string; allowed?: boolean; allowAll?: boolean }
  ): Promise<RemoteQuestion> {
    const data = await this.json<{ question: RemoteQuestion }>(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/questions/${encodeURIComponent(questionId)}/answer`,
      { method: 'POST', body: JSON.stringify(answer) }
    );
    return data.question;
  }

  /**
   * "Allow all" before the run has asked anything — even while it is still
   * queued; only its starter is allowed to.
   */
  async allowAll(workspaceId: string, jobId: string): Promise<RemoteJob> {
    const data = await this.json<{ job: RemoteJob }>(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/allow-all`,
      { method: 'POST' }
    );
    return data.job;
  }

  /**
   * Send a running job a new instruction; its runner takes it on its next
   * step. Only its starter is allowed to, and only before it ends.
   */
  async steer(
    workspaceId: string,
    jobId: string,
    text: string
  ): Promise<RemoteSteer> {
    const data = await this.json<{ steer: RemoteSteer }>(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/steer`,
      { method: 'POST', body: JSON.stringify({ text }) }
    );
    return data.steer;
  }

  /**
   * Move a run to another device (the server's runner unless one is named),
   * to go on there from its last checkpoint. Returns the job that carries
   * the run now: its continuation, or this job while its device hands it
   * over (`moveTo` set). Only its starter is allowed to.
   */
  async move(
    workspaceId: string,
    jobId: string,
    deviceKey: string = CLOUD_DEVICE_KEY
  ): Promise<RemoteJob> {
    const data = await this.json<{ job: RemoteJob }>(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/move`,
      { method: 'POST', body: JSON.stringify({ deviceKey }) }
    );
    return data.job;
  }

  /** Rate an ended run, or take the rating back with null; only its starter may. */
  async rate(
    workspaceId: string,
    jobId: string,
    rating: 'up' | 'down' | null,
    note?: string
  ): Promise<RemoteJob> {
    const data = await this.json<{ job: RemoteJob }>(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/rating`,
      { method: 'POST', body: JSON.stringify({ rating, note }) }
    );
    return data.job;
  }

  /**
   * The transcripts of the jobs a moved run went on from, oldest first, so a
   * log opened on its continuation still shows what it did before it moved.
   * Empty for a run that never moved; a job that can't be read ends it.
   */
  async movedFromLog(workspaceId: string, job: RemoteJob): Promise<string> {
    const parts: string[] = [];
    let from = job.movedFrom;
    for (let hop = 0; from && hop < MAX_MOVES_SHOWN; hop++) {
      let earlier: RemoteJob;
      try {
        earlier = await this.get(workspaceId, from, 0);
      } catch {
        break;
      }
      parts.unshift(earlier.log ?? '');
      from = earlier.movedFrom;
    }
    return parts.join('');
  }

  async cancel(workspaceId: string, jobId: string): Promise<void> {
    await this.json(
      `${this.base(workspaceId)}/jobs/${encodeURIComponent(jobId)}/cancel`,
      {
        method: 'POST',
      }
    );
  }

  /**
   * Poll a job to completion, yielding whenever its status or title changes,
   * its transcript grows, it sends a file, or what it is waiting to be
   * answered changes. Only the new part of the transcript is fetched each
   * time.
   *
   * With `cancelOnAbort` (the default — the tab that started the run), an
   * abort cancels the job server-side before returning: leaving a device
   * working on a run whose tab has closed is the one failure mode that costs
   * someone else's hardware. Someone merely viewing a run's log passes
   * false, so closing the log does not stop the run.
   *
   * A job that moves to another device goes on as its continuation: the
   * moved job is yielded once, then the continuation is followed from the
   * start of its transcript, so the updates come from a job with another id.
   */
  async *watch(
    workspaceId: string,
    startJobId: string,
    signal: AbortSignal,
    { cancelOnAbort = true }: { cancelOnAbort?: boolean } = {}
  ): AsyncIterable<RemoteJobUpdate> {
    let jobId = startJobId;
    let lastStatus = '';
    let lastState: string | undefined;
    let lastOpen = '';
    let lastWaiting = '';
    let lastFiles = '';
    let lastTitle: string | null | undefined;
    let lastAllowAll: boolean | undefined;
    let lastMoveTo: string | null | undefined;
    let lastWaitingForSlot = false;
    let queuedSince: number | null = null;
    let logFrom = 0;
    try {
      let failingSince: number | null = null;
      while (!signal.aborted) {
        let job: RemoteJob;
        try {
          job = await this.get(workspaceId, jobId, logFrom);
          failingSince = null;
        } catch (err) {
          if (signal.aborted) return;
          if (!isTransient(err)) throw err;
          failingSince ??= Date.now();
          if (Date.now() - failingSince > WATCH_OUTAGE_MS) {
            const detail =
              err instanceof Error && err.message ? err.message : 'no answer';
            throw new Error(
              `Lost touch with the server while following this run (${detail}). ` +
                'It may still be going on its device; reopen its log to check.'
            );
          }
          await new Promise(resolve => setTimeout(resolve, POLL_MS * 2));
          continue;
        }
        const logDelta = job.log ?? '';
        logFrom = job.logEnd ?? logFrom;
        const open = openQuestions(job)
          .map(q => q.id)
          .join(',');
        const waiting = waitingSteers(job)
          .map(s => s.id)
          .join(',');
        const files = (job.artifacts ?? []).map(a => a.id).join(',');
        const now = Date.now();
        // Counted from when this watch saw it queued and free to run (not
        // held for a session limit), so a hold's wait is not counted.
        const free = job.status === 'queued' && !job.runAfter;
        queuedSince = free ? (queuedSince ?? now) : null;
        const waitingForSlot =
          queuedSince !== null && now - queuedSince >= SLOT_WAIT_AFTER_MS;
        if (
          job.status !== lastStatus ||
          job.state !== lastState ||
          logDelta ||
          open !== lastOpen ||
          waiting !== lastWaiting ||
          files !== lastFiles ||
          job.title !== lastTitle ||
          job.allowAllTools !== lastAllowAll ||
          job.moveTo !== lastMoveTo ||
          waitingForSlot !== lastWaitingForSlot
        ) {
          lastStatus = job.status;
          lastState = job.state;
          lastOpen = open;
          lastWaiting = waiting;
          lastFiles = files;
          lastTitle = job.title;
          lastAllowAll = job.allowAllTools;
          lastMoveTo = job.moveTo;
          lastWaitingForSlot = waitingForSlot;
          yield { job, logDelta, waitingForSlot };
        }
        if (job.status === 'moved' && job.movedTo) {
          jobId = job.movedTo;
          logFrom = 0;
          lastStatus = '';
          continue;
        }
        if (['done', 'error', 'cancelled', 'moved'].includes(job.status)) {
          return;
        }
        await new Promise(resolve => setTimeout(resolve, POLL_MS));
      }
    } finally {
      if (signal.aborted && cancelOnAbort) {
        await this.cancel(workspaceId, jobId).catch(() => {
          // Best effort: the lease expires on its own if this never lands.
        });
      }
    }
  }
}
