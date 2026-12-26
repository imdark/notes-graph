import { Service } from '@notesgraph/infra';

import { DEFAULT_LOCAL_MODEL, type LocalLLMService } from '../../ai-local';
import type { WorkspaceService } from '../../workspace';
import type { AgentRunLogsStore } from '../stores/agent-run-logs';
import {
  type AgentRun,
  type AgentRunsStore,
  isLinkedRun,
} from '../stores/agent-runs';
import {
  type Agent,
  type AgentHarness,
  DEFAULT_MAX_STEPS,
} from '../stores/agents';
import { planAdoptions } from './adopt-runs';
import {
  agentRulesSection,
  type AgentRulesService,
  inlineTags,
} from './agent-rules';
import type { ChatModel, CloudAgentRunnerService } from './cloud-runner';
import type { AgentContext, AgentContextService } from './context';
import {
  type AgentFileToolsService,
  type AgentToolSpec,
  FILE_TOOL_NAMES,
  FILE_TOOLS,
} from './file-tools';
import { stampLines } from './log-lines';
import {
  CLAUDE_CODE_MODEL,
  CLOUD_DEVICE_KEY,
  openQuestions,
  type RemoteAgentRunnerService,
  type RemoteJob,
  type RemoteQuestion,
  RESEARCH_MODEL,
  taskHeldBy,
  WORKFLOW_MODEL,
} from './remote-runner';
import {
  RESEARCH_TOOL_RULES,
  type ResearchToolsService,
} from './research-tools';
import { SKILL_BUDGET, skillsSection, type SkillText } from './skills-prompt';
import {
  type AgentTarget,
  agentTargetBlockIds,
  agentTargetKey,
} from './target';
import {
  buildToolPrompt,
  FILE_TOOL_RULES,
  type ParsedToolCall,
  parseToolCalls,
  stripToolBlocks,
} from './tool-protocol';

/** Runs one tool call for the loop; returns the text the model reads. */
type ToolDispatch = (
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal
) => Promise<string>;

export type AgentEvent =
  /** First event of every run: the record its log is kept under. */
  | { type: 'started'; runId: string }
  | { type: 'step'; index: number }
  /** Transcript text — what a person watching the run would want to see. */
  | { type: 'log'; text: string }
  /**
   * What a remote run is waiting for the reader to answer, sent whenever it
   * changes; an empty list means it is no longer waiting.
   */
  | { type: 'waiting'; jobId: string; questions: RemoteQuestion[] }
  /** The agent named its run; run lists show this rather than the block's text. */
  | { type: 'title'; title: string }
  | { type: 'tool'; name: string; args: unknown }
  | { type: 'text'; delta: string }
  /**
   * Where a device run is before its device has it ("Queued on laptop…"),
   * shown in place of an answer. Replaces the previous status; empty once
   * the device is running it.
   */
  | { type: 'status'; text: string }
  | { type: 'done'; output: string }
  | {
      type: 'error';
      message: string;
      /** The run that holds this run's task, when that is why it was refused. */
      heldBy?: string;
    };

export interface AgentRunOptions {
  /** Start a device run even though another run holds its task. */
  force?: boolean;
}

export interface AgentExecutor {
  run(
    agent: Agent,
    target: AgentTarget,
    signal: AbortSignal
  ): AsyncIterable<AgentEvent>;
}

/** A run that never answers must still end. */
const WALL_CLOCK_MS = 120_000;
/**
 * Each cloud step is a server round trip, and a tool loop takes several, so
 * the on-device limit would cut off a run that is working.
 */
const CLOUD_WALL_CLOCK_MS = 10 * 60_000;
/**
 * A research run sweeps many sources, then reads the best of them in full;
 * each of those is a fan-out on the server, so it gets longer again.
 */
const RESEARCH_WALL_CLOCK_MS = 20 * 60_000;
/**
 * A run with no device job that still says running after this long was
 * orphaned: every in-tab run is cut off by its wall clock well before, so the
 * tab driving it must have closed before it could record the end.
 */
const ORPHANED_AFTER_MS = RESEARCH_WALL_CLOCK_MS + 60_000;

/** Most moves followed from one job in a pass; past it, the next pass goes on. */
const MAX_MOVES_FOLLOWED = 5;
/** What an orphaned in-tab run is recorded as having ended with. */
const ORPHANED_ERROR =
  'Interrupted: the tab running it closed before it finished.';
/** How much of a tool result goes into the transcript. */
const LOG_TOOL_RESULT_CHARS = 400;

/**
 * Appended straight to the saved transcript rather than yielded: after a
 * cancel the consumer may already have stopped listening.
 */
const cancelledLine = () => stampLines('■ cancelled\n', Date.now());

const logLine = (text: string): AgentEvent => ({
  type: 'log',
  text: stampLines(text.endsWith('\n') ? text : `${text}\n`, Date.now()),
});

/**
 * The agent's model, if WebLLM can load it. An agent saved while the default
 * harness meant cloud may carry a server model id; on-device that would fail
 * to load, so it falls back to the default local model instead. Every WebLLM
 * prebuilt id ends in `-MLC`.
 */
const onDeviceModel = (agent: Agent) =>
  agent.model?.endsWith('-MLC') ? agent.model : undefined;

/**
 * The model a run asks, for its details. A cloud run takes whatever the
 * server's copilot is set to, which this tab doesn't know.
 */
const modelLabel = (
  agent: Agent,
  harness: AgentHarness,
  researchOnDevice: boolean
) =>
  harness === 'on-device'
    ? (onDeviceModel(agent) ?? DEFAULT_LOCAL_MODEL)
    : harness === 'cloud'
      ? 'server default'
      : harness === 'research'
        ? `${researchOnDevice ? (onDeviceModel(agent) ?? DEFAULT_LOCAL_MODEL) : 'server default'} + OmniSeek`
        : agent.model || 'device default';

export const CHAT_ON_DEVICE_INSTRUCTIONS = [
  'You are answering questions about an earlier agent run. The conversation',
  'below opens with that run: what it was given, its transcript and how it',
  'ended. Reply to the last user message only.',
  '',
  'When the user asks you to create a task, create it. Use the wf tools',
  "(mcp__wf-tools__create_task) when you have them: that is the user's task",
  'list. Without them, add it as an unticked to-do in the note the run was',
  'started from, with the NotesGraph tools (mcp__notesgraph__*), the details',
  'as lines under it. When they ask for a note (a write-up, a plan), create a',
  'new one with the NotesGraph tools. Write what was asked from the run and',
  'this chat, not a generic template, and reply with its key or title.',
  '',
  'Otherwise only answer. Do not edit existing notes or files, run commands',
  'that change anything, or redo the work: Continue the run does that.',
].join('\n');

/**
 * For a fork of a run that is still going: the conversation opens with its
 * own system message saying what the fork is for.
 */
const FORK_ON_DEVICE_INSTRUCTIONS = [
  'You are a side conversation forked from an agent run that is still going.',
  'The conversation below opens with what the fork is for and the run so far.',
  'Follow its system message and reply to the last user message only.',
  '',
  'You have the permissions the run has. Use them only to look things up when',
  'that makes a better answer: read a file or a note, or run a command that',
  'changes nothing. Do not edit notes or files, run commands that change',
  'anything, or carry on the run — it is waiting and the user replies to it.',
].join('\n');

/**
 * For the chat panel beside a page, answered on a device: unlike the chats
 * about a run, this one is there to do things, with the device's shell and
 * NotesGraph's tools.
 */
const PAGE_CHAT_ON_DEVICE_INSTRUCTIONS = [
  'You are the chat beside the page the user has open in NotesGraph. The',
  'conversation below is the chat so far; reply to the last user message.',
  '',
  'Do what they ask, not only answer. Find, read, create, edit and move notes',
  'with the NotesGraph tools (mcp__notesgraph__*). Notes are grouped into',
  'folders by linking: a folder is a note, and link_document(parentDocId,',
  'childDocId) puts a note under it; make the folder note first if it does',
  'not exist. Run shell commands with Bash when they ask for one or it is the',
  'easiest way.',
  '',
  'End with a short reply for the chat: what you found or changed, naming the',
  'notes. Ask before deleting anything.',
].join('\n');

/** A page chat turn may find, then change, many notes. */
const PAGE_CHAT_ON_DEVICE_STEPS = 40;

/** Who a page chat's device jobs run as (after the chat prefix). */
const PAGE_CHAT_AGENT_ID = 'page-chat';

/** Marks a device job that is a turn of a side chat, not a run (see push.ts). */
export const CHAT_AGENT_PREFIX = 'chat:';

/** A turn of the chat is an answer, not a run: keep it short on the device. */
const CHAT_ON_DEVICE_STEPS = 8;

/**
 * A turn of the chat about an ended run may find the run's note and add a
 * task or a note to it, a few tool calls more than an answer.
 */
const RUN_CHAT_ON_DEVICE_STEPS = 20;

const clip = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

/** NotesGraph's tools that find notes, bare or as an MCP tool name. */
const NOTE_SEARCH_TOOLS = new Set([
  'semantic_search',
  'keyword_search',
  'search_blocks',
  'list_blocks',
]);
const isNoteSearch = (name: string) =>
  NOTE_SEARCH_TOOLS.has(name.replace(/^mcp__notesgraph__/, ''));

/** A tool that looks something up, whose repeat with the same args is skipped. */
const isSearch = (name: string) =>
  isNoteSearch(name) || /search|gather/i.test(name);

const normalizeArg = (value: unknown): unknown =>
  typeof value === 'string'
    ? value.trim().toLowerCase().replace(/\s+/g, ' ')
    : Array.isArray(value)
      ? value.map(normalizeArg)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, item]) => [key, normalizeArg(item)])
          )
        : value;

/** The same search, however it is cased or spaced; null for any other tool. */
const searchKey = (call: ParsedToolCall) =>
  isSearch(call.name)
    ? `${call.name}:${JSON.stringify(normalizeArg(call.args))}`
    : null;

const searchLabel = (call: ParsedToolCall) => {
  const query = call.args.query ?? call.args.q;
  return typeof query === 'string' && query.trim()
    ? `"${clip(query.trim(), 80)}"`
    : clip(JSON.stringify(call.args), 80);
};

function collectDocIds(value: unknown, into: Set<string>) {
  if (Array.isArray(value)) {
    for (const item of value) collectDocIds(item, into);
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'docId' && typeof item === 'string' && item) into.add(item);
      else collectDocIds(item, into);
    }
  }
}

/**
 * How many notes a NotesGraph search found and in how many docs, from its
 * result text: a JSON listing (`{blocks}`, `{tasks}`), JSON lines of
 * `{docId, title}`, or plain passages, one hit each. A passage names no doc.
 */
export function countFound(text: string): { notes: number; docs: number } {
  const trimmed = text.trim();
  if (!trimmed || /^No matching/i.test(trimmed)) return { notes: 0, docs: 0 };
  const docIds = new Set<string>();
  const parts = (() => {
    try {
      return [JSON.parse(trimmed) as unknown];
    } catch {
      return trimmed.split('\n').filter(line => line.trim());
    }
  })();
  let notes = 0;
  for (const part of parts) {
    let parsed = part;
    if (typeof part === 'string') {
      try {
        parsed = JSON.parse(part);
      } catch {
        notes += 1;
        continue;
      }
    }
    collectDocIds(parsed, docIds);
    const list =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.values(parsed).find(Array.isArray)
        : parsed;
    notes += Array.isArray(list) ? list.length : 1;
  }
  return { notes, docs: docIds.size };
}

export const foundLine = ({ notes, docs }: { notes: number; docs: number }) => {
  const n = `${notes} ${notes === 1 ? 'note' : 'notes'}`;
  return docs
    ? `Found ${n} across ${docs} ${docs === 1 ? 'doc' : 'docs'}`
    : `Found ${n}`;
};

/**
 * Offered alongside an agent's own tools in the tool loop. It changes no
 * file, so it is handled here rather than by the file tools.
 */
const SET_TITLE_TOOL: AgentToolSpec = {
  name: 'set_title',
  desc: 'Name this run in a few words once you know what it is doing; shown in the run list',
  args: { title: 'short title, e.g. "Draft reply to Sam about the lease"' },
  mutates: false,
};

export class AgentAlreadyRunningError extends Error {
  constructor() {
    super('That agent is already running here.');
  }
}

/**
 * Runs agents in the tab, against the on-device model or the server's
 * copilot model (`cloud`), or hands them to a registered device (`remote`).
 *
 * In the tab there are two paths. An agent given file tools, in a workspace
 * with a folder bound, runs a reason→tool→result loop (see `runWithTools`).
 * Anything else takes the original text-only path: read the target, answer,
 * done. Both take the model as a {@link ChatModel}, so on-device and cloud
 * differ only in where each step's reply comes from.
 *
 * Tool calls use the fenced-block protocol in `tool-protocol.ts` rather than a
 * provider's native function calling, because the on-device harness is a small
 * WebLLM model and the loop is shared with it.
 */
export class AgentExecutorService extends Service implements AgentExecutor {
  constructor(
    private readonly contextService: AgentContextService,
    private readonly runsStore: AgentRunsStore,
    private readonly runLogs: AgentRunLogsStore,
    private readonly localLLM: LocalLLMService,
    private readonly fileTools: AgentFileToolsService,
    private readonly remoteRunner: RemoteAgentRunnerService,
    private readonly cloudRunner: CloudAgentRunnerService,
    private readonly researchTools: ResearchToolsService,
    private readonly workspaceService: WorkspaceService,
    private readonly agentRules: AgentRulesService
  ) {
    super();
  }

  /**
   * The workspace's "Agent rules" note as a system-prompt section, read at
   * the start of an in-tab run; empty without one. Its "For …" sections
   * are matched against the agent (name, id), the projects the target is
   * in, and the tags on its note plus the #tags in what the agent reads.
   * A device run is given it by the server instead, with the profile it
   * claims, matched the same way (registry/agent-rules.ts).
   */
  private async agentRulesPrompt(
    agent: Agent,
    context: AgentContext
  ): Promise<string> {
    try {
      const section = agentRulesSection(await this.agentRules.read(), {
        agents: [agent.name, agent.id],
        projects: context.scope?.projects,
        tags: [...(context.scope?.tags ?? []), ...inlineTags(context.text)],
      });
      return section ? `\n${section}` : '';
    } catch {
      return '';
    }
  }

  /**
   * The agent's skills as a prompt section, for a run in the tab: no runner
   * installs a skill folder there, so the skill's text goes in the prompt,
   * cut to what the model has room for. `log` says what it was given.
   */
  private async skillsPrompt(
    agent: Agent,
    harness: Exclude<AgentHarness, 'remote'>
  ): Promise<{ text: string; log: string }> {
    const refs = agent.skills ?? [];
    if (!refs.length) return { text: '', log: '' };
    const workspaceId = this.workspaceId;
    let texts: SkillText[];
    try {
      if (!workspaceId) throw new Error('no workspace is open');
      texts = await this.remoteRunner.skillTexts(workspaceId, refs);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return { text: '', log: `Skills: none loaded (${why}).` };
    }
    const onDevice = harness === 'on-device' || this.researchOnDevice(harness);
    const section = skillsSection(
      texts,
      onDevice ? SKILL_BUDGET.onDevice : SKILL_BUDGET.server
    );
    const missing = refs.length - section.given.length;
    const parts = [
      section.given.length
        ? `Skills: ${section.given.join(', ')}`
        : 'Skills: none loaded',
      section.cut.length
        ? `${section.cut.join(', ')} cut to fit the ${onDevice ? 'on-device' : "server's"} model`
        : '',
      missing > 0 ? `${missing} not found` : '',
    ].filter(Boolean);
    return { text: section.text, log: `${parts.join('; ')}.` };
  }

  /**
   * Research reasons with the server's model. A server with none may still
   * have its own runner (tools/agent-runner, device `cloud`), which runs
   * Research as Claude Code with OmniSeek, so the run is handed to it: the
   * same agent, still in the cloud, and it carries on with this tab closed.
   */
  private async placeRun(agent: Agent): Promise<Agent> {
    const workspaceId = this.workspaceId;
    if (
      this.harnessFor(agent) !== 'research' ||
      this.cloudRunner.available ||
      !workspaceId
    ) {
      return agent;
    }
    try {
      const devices = await this.remoteRunner.agentTargets(workspaceId);
      if (!devices.some(device => device.key === CLOUD_DEVICE_KEY)) {
        return agent;
      }
    } catch {
      return agent;
    }
    // The in-tab research tools are named for this loop; the runner's
    // research profile brings OmniSeek itself.
    return {
      ...agent,
      harness: 'remote',
      deviceKey: CLOUD_DEVICE_KEY,
      model: RESEARCH_MODEL,
      tools: [],
    };
  }

  /**
   * Research's tools are OmniSeek, set up on the server apart from Copilot,
   * so a server with OmniSeek and no model still runs research: it reasons
   * with the browser's model instead of failing before it starts. Only when
   * the server has no runner to hand it to either (placeRun).
   */
  private researchOnDevice(harness: AgentHarness): boolean {
    return harness === 'research' && !this.cloudRunner.available;
  }

  /**
   * The model an in-tab run asks each step: the browser's, or the server's
   * (for cloud, and research when the server has one).
   */
  private async modelFor(
    agent: Agent,
    harness: Exclude<AgentHarness, 'remote'>
  ): Promise<ChatModel> {
    if (harness === 'on-device' || this.researchOnDevice(harness)) {
      return (messages, signal) =>
        this.localLLM.chatStream(messages, {
          signal,
          model: onDeviceModel(agent),
        });
    }
    const workspaceId = this.workspaceId;
    if (!workspaceId) {
      throw new Error('No workspace is open, so there is no server to ask.');
    }
    return this.cloudRunner.open(workspaceId);
  }

  /**
   * A chat with the agent itself, on the runtime it runs on: for asking about
   * a run in the same terms it ran in, not on whatever the server offers.
   *
   * In-tab agents answer from their own model. A device agent has no chat
   * endpoint, so each turn is a short job on its device that is told to only
   * answer: it is given the conversation so far, and its result is the reply.
   */
  async chatFor(agent: Agent): Promise<ChatModel> {
    const harness = this.harnessFor(agent);
    if (harness !== 'remote') return this.modelFor(agent, harness);

    if (!agent.deviceKey) {
      throw new Error(
        `"${agent.name}" has no device selected. Pick one in Settings → Agents.`
      );
    }
    return this.chatOnDevice({
      deviceKey: agent.deviceKey,
      agentId: agent.id,
      agentName: agent.name,
      model: agent.model,
      maxCostUsd: agent.maxCostUsd,
      instructions: CHAT_ON_DEVICE_INSTRUCTIONS,
      maxSteps: RUN_CHAT_ON_DEVICE_STEPS,
    });
  }

  /**
   * A chat about a run that has ended, on the runtime the run actually ran
   * on. A run that became a device or cloud job is asked on that device as
   * the model it ran as, whatever its agent's harness says: a Research run
   * the server handed to the cloud runner ran as Claude Code there, and the
   * browser's model would answer for it without its tools. Other runs are
   * asked of their agent ({@link chatFor}); a device run needs no agent.
   */
  async chatAboutRun(
    run: Pick<
      AgentRun,
      'agentId' | 'agentName' | 'remoteJobId' | 'deviceKey' | 'model'
    >,
    agent: Agent | null
  ): Promise<ChatModel> {
    if (run.remoteJobId && run.deviceKey) {
      return this.chatOnDevice({
        deviceKey: run.deviceKey,
        agentId: agent?.id ?? run.agentId,
        agentName: agent?.name ?? run.agentName,
        model: run.model ?? agent?.model,
        maxCostUsd: agent?.maxCostUsd,
        instructions: CHAT_ON_DEVICE_INSTRUCTIONS,
        maxSteps: RUN_CHAT_ON_DEVICE_STEPS,
      });
    }
    if (!agent) {
      throw new Error(
        `The agent that ran this (${run.agentName}) no longer exists, so there is no one to ask.`
      );
    }
    return this.chatFor(agent);
  }

  /**
   * The chat beside a page, answered by Claude Code on a device: each turn
   * is a job given the conversation so far, which may run commands and
   * change notes. Its permission prompts reach the user as any run's do.
   */
  pageChatOn(deviceKey: string): ChatModel {
    return this.chatOnDevice({
      deviceKey,
      agentId: PAGE_CHAT_AGENT_ID,
      agentName: 'Page chat',
      model: 'claude-code',
      maxCostUsd: undefined,
      instructions: PAGE_CHAT_ON_DEVICE_INSTRUCTIONS,
      maxSteps: PAGE_CHAT_ON_DEVICE_STEPS,
    });
  }

  /**
   * A fork of a device or cloud run that is waiting on the reader: a chat on
   * the device the run is on, as the agent it runs as, so it needs no model
   * on the server. Each turn is a short job given the conversation so far
   * (the fork's opening carries the run's task and transcript), and has the
   * run's permissions, which the server reads from the run itself.
   */
  async forkOf(
    job: RemoteJob,
    /** Told while a turn waits for a free slot on the device, then null. */
    onWaiting?: (note: string | null) => void
  ): Promise<ChatModel> {
    return this.chatOnDevice({
      forkOf: job.id,
      deviceKey: job.deviceKey,
      agentId: job.agentId,
      agentName: job.agentName,
      model: job.model ?? undefined,
      maxCostUsd: job.maxCostUsd ?? undefined,
      instructions: FORK_ON_DEVICE_INSTRUCTIONS,
      onWaiting,
    });
  }

  /**
   * A device has no chat endpoint, so each turn is a short job on it that is
   * told to only answer; its result is the reply.
   */
  private chatOnDevice(asker: {
    /** The run it is a fork of, whose permissions it has. */
    forkOf?: string;
    deviceKey: string;
    agentId: string;
    agentName: string;
    model: string | undefined;
    maxCostUsd: number | undefined;
    instructions: string;
    maxSteps?: number;
    onWaiting?: (note: string | null) => void;
  }): ChatModel {
    const workspaceId = this.workspaceId;
    if (!workspaceId) {
      throw new Error('No workspace is open, so there is nowhere to ask.');
    }
    const { deviceKey, onWaiting } = asker;
    const remoteRunner = this.remoteRunner;
    return async function* (messages, signal) {
      const job = await remoteRunner.enqueue(workspaceId, {
        deviceKey,
        // The server sends no "finished" push for these: the chat shows it.
        agentId: `${CHAT_AGENT_PREFIX}${asker.agentId}`,
        agentName: asker.agentName,
        instructions: asker.instructions,
        context: messages
          .map(message => `## ${message.role}\n\n${message.content}`)
          .join('\n\n'),
        title: `Question for ${asker.agentName}`,
        ...(asker.forkOf ? { forkOf: asker.forkOf } : {}),
        // A workflow job opens a ticket and a worktree for its task before it
        // starts; a question is not a task, so plain Claude Code answers it.
        model: asker.model === WORKFLOW_MODEL ? CLAUDE_CODE_MODEL : asker.model,
        tools: [],
        maxSteps: asker.maxSteps ?? CHAT_ON_DEVICE_STEPS,
        maxCostUsd: asker.maxCostUsd,
      });
      // Closed before the answer came: the turn would otherwise still run,
      // or wait for a slot and run later, for no one.
      let answered = false;
      const cancel = () => {
        if (!answered) remoteRunner.cancel(workspaceId, job.id).catch(() => {});
      };
      if (signal.aborted) cancel();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        for await (const { job: update, waitingForSlot } of remoteRunner.watch(
          workspaceId,
          job.id,
          signal
        )) {
          // Runs waiting on their starter keep their slots, so with every
          // slot waiting this waits too, until one is answered.
          onWaiting?.(
            update.status === 'held'
              ? 'Waiting for the workspace’s prestart automations to check this run…'
              : update.status === 'queued' && waitingForSlot
                ? `Waiting for a free job slot on ${deviceKey}. Runs waiting on you hold their slots: answer one, or raise "Jobs at once" for ${deviceKey} on the Monitoring page.`
                : null
          );
          if (update.status === 'done') {
            answered = true;
            yield update.result ?? '';
            return;
          }
          if (update.status === 'error') {
            answered = true;
            throw new Error(
              update.error || `The question failed on ${deviceKey}.`
            );
          }
          if (update.status === 'cancelled') {
            answered = true;
            throw new Error('The question was cancelled.');
          }
        }
      } finally {
        signal.removeEventListener('abort', cancel);
        onWaiting?.(null);
      }
    };
  }

  /** The workspace a remote job is queued against. */
  private get workspaceId(): string | undefined {
    return this.workspaceService.workspace?.id;
  }

  /**
   * Reason → call a tool → read the result → repeat, until the model answers
   * or `maxSteps` is spent.
   *
   * A tool that throws is not fatal: the error text goes back to the model as
   * the step's result, so a wrong path or a malformed block costs one step and
   * can be corrected, which is the common case with a small on-device model.
   *
   * `tools` and `rules` are what the run is offered (file tools, research
   * tools, or both) and `dispatch` runs them; set_title is always added.
   * `agentRules` is the user's rules note, already worded for the prompt.
   */
  private async *runWithTools(
    agent: Agent,
    model: ChatModel,
    contextText: string,
    tools: AgentToolSpec[],
    rules: string[],
    dispatch: ToolDispatch,
    agentRules: string,
    signal: AbortSignal
  ): AsyncIterable<AgentEvent> {
    const specs = [...tools, SET_TITLE_TOOL];
    const messages: {
      role: 'system' | 'user' | 'assistant';
      content: string;
    }[] = [
      {
        role: 'system',
        content: [
          agent.instructions.trim() ||
            'Help the reader with the content below.',
          '',
          buildToolPrompt(specs, rules),
          agentRules,
        ].join('\n'),
      },
      { role: 'user', content: contextText },
    ];

    const maxSteps = Math.max(1, agent.maxSteps || DEFAULT_MAX_STEPS);
    /** The searches this run has made, as searchKey words them. */
    const searched = new Set<string>();

    for (let step = 0; step < maxSteps; step++) {
      if (signal.aborted) return;
      yield { type: 'step', index: step };
      yield logLine(`── step ${step + 1}`);

      let reply = '';
      for await (const delta of model(messages, signal)) {
        reply += delta;
      }
      if (signal.aborted) return;

      let calls: ParsedToolCall[];
      try {
        calls = parseToolCalls(reply);
      } catch (err) {
        yield logLine(
          `✗ couldn't read the tool call: ${(err as Error).message}`
        );
        messages.push(
          { role: 'assistant', content: reply },
          { role: 'user', content: (err as Error).message }
        );
        continue;
      }

      // No tool block: this is the answer.
      if (!calls.length) {
        const answer = stripToolBlocks(reply);
        yield logLine(answer);
        yield { type: 'text', delta: answer };
        yield { type: 'done', output: answer };
        return;
      }

      const thinking = stripToolBlocks(reply).trim();
      if (thinking) yield logLine(thinking);
      for (const call of calls) {
        yield { type: 'tool', name: call.name, args: call.args };
        yield logLine(
          `→ ${call.name}  ${clip(JSON.stringify(call.args), 160)}`
        );
      }

      const runOne = async (call: ParsedToolCall): Promise<string> => {
        if (call.name === SET_TITLE_TOOL.name) {
          const title = String(
            (call.args as { title?: unknown } | null)?.title ?? ''
          ).trim();
          return title ? 'Title set.' : 'Error: title is required';
        }
        try {
          return await dispatch(call.name, call.args, signal);
        } catch (err) {
          return `Error: ${err instanceof Error ? err.message : String(err)}`;
        }
      };
      // A search already run this run is answered from memory, not re-run;
      // marked before anything runs, so a repeat within one reply counts too.
      const repeats = calls.map(call => {
        const key = searchKey(call);
        if (!key) return false;
        if (searched.has(key)) return true;
        searched.add(key);
        return false;
      });
      const pending = calls.map((call, i) => (repeats[i] ? null : call));
      // Independent reads run together; a call that changes something keeps
      // the order the model wrote, so a read after a write sees the write.
      const parallel = pending.every(
        call => !call || !specs.find(spec => spec.name === call.name)?.mutates
      );
      const results: string[] = [];
      if (parallel) {
        results.push(
          ...(await Promise.all(
            pending.map(call => (call ? runOne(call) : Promise.resolve('')))
          ))
        );
      } else {
        for (const call of pending) {
          results.push(call ? await runOne(call) : '');
        }
      }
      if (signal.aborted) return;

      const answers: string[] = [];
      for (const [i, call] of calls.entries()) {
        const result = repeats[i]
          ? `Already searched for ${searchLabel(call)} — see the earlier result.`
          : results[i];
        if (call.name === SET_TITLE_TOOL.name && result === 'Title set.') {
          const title = String(
            (call.args as { title?: unknown } | null)?.title ?? ''
          ).trim();
          yield { type: 'title', title };
        }
        yield logLine(
          `  ${result.startsWith('Error:') ? '✗' : '←'} ${clip(result.replace(/\s+/g, ' '), LOG_TOOL_RESULT_CHARS)}`
        );
        if (
          !repeats[i] &&
          isNoteSearch(call.name) &&
          !result.startsWith('Error:')
        ) {
          yield logLine(`  ${foundLine(countFound(result))}`);
        }
        answers.push(`Result of ${call.name}:\n${result}`);
      }

      messages.push(
        { role: 'assistant', content: reply },
        { role: 'user', content: answers.join('\n\n') }
      );
    }

    // Out of steps with no answer — say so rather than returning silence.
    const message = `Stopped after ${maxSteps} steps without a final answer.`;
    yield logLine(`■ ${message}`);
    yield { type: 'text', delta: message };
    yield { type: 'done', output: message };
  }

  /**
   * Agent + target pairs with a run in flight, so a double-click can't start
   * two. Different agents on the same block may run side by side.
   */
  private readonly inFlight = new Set<string>();

  /** Run records this tab is driving, which only this tab may settle. */
  private readonly liveRuns = new Set<string>();
  private reconciling = false;
  private adopting = false;

  /**
   * Record how a device job ended on its run row, if it has ended. The tab
   * that started a run writes its end, so a run whose tab closed mid-way is
   * left saying running after its job is long finished; any viewer that sees
   * the job end can put that right.
   */
  settleFromJob(runId: string, job: RemoteJob): void {
    if (this.liveRuns.has(runId)) return;
    if (job.title) this.runsStore.setTitle(runId, job.title);
    const endedAt = job.finishedAt ? job.finishedAt * 1000 : Date.now();
    const steps = job.steps ?? 0;
    // Older servers and runners report neither.
    const usage =
      job.costUsd != null || job.tokens != null
        ? { costUsd: job.costUsd, tokens: job.tokens }
        : undefined;
    switch (job.status) {
      case 'done':
        this.runsStore.finish(
          runId,
          { status: 'done', steps, output: job.result ?? '', usage },
          endedAt
        );
        return;
      case 'error':
        this.runsStore.finish(
          runId,
          {
            status: 'error',
            steps,
            error: job.error || 'The run failed on its device.',
            usage,
          },
          endedAt
        );
        return;
      case 'cancelled':
        this.runsStore.finish(
          runId,
          { status: 'cancelled', steps, usage },
          endedAt
        );
        return;
    }
  }

  /**
   * Settle run rows left saying running by a tab that closed mid-run: a
   * device run takes its device job's end; an in-tab run past any wall clock
   * is recorded as interrupted. Rows this tab is driving are left alone, and
   * so are ones that may still be going in another tab.
   */
  /**
   * Take on the device jobs this browser has no run for, and give runs whose
   * start went unanswered their jobs back: see planAdoptions. A job still
   * going is left running for reconcileRuns and the Agents page to follow.
   */
  async adoptRemoteRuns(): Promise<void> {
    const workspaceId = this.workspaceId;
    if (this.adopting || !workspaceId) return;
    this.adopting = true;
    try {
      // Another tab or device may have taken on the same jobs before this
      // one's rows reached it.
      this.runsStore.dropDuplicateJobs();
      const jobs = await this.remoteRunner.listJobs(workspaceId);
      const plan = planAdoptions(
        jobs,
        this.runsStore.runs(),
        Date.now(),
        this.runsStore.dismissedJobIds()
      );
      for (const step of plan) {
        const runId =
          step.kind === 'adopt' ? this.runsStore.adopt(step.job) : step.runId;
        if (step.kind === 'reattach' || step.kind === 'resettle') {
          // Running again until the job says otherwise: settleFromJob
          // finishes it now if the job has ended.
          this.runsStore.reattach(runId, step.job.id, step.job.deviceKey);
        }
        this.settleFromJob(runId, step.job);
        // A repaired run ended a while ago: correcting its record isn't news
        // to put under "To review".
        if (step.kind !== 'adopt') this.runsStore.settleReview(runId);
      }
    } finally {
      this.adopting = false;
    }
  }

  async reconcileRuns(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const now = Date.now();
      const workspaceId = this.workspaceId;
      // A plan's or an automation's run is settled from the server by
      // LinkedRunsService; it has no job here to go missing.
      const orphans = this.runsStore
        .runningRuns()
        .filter(run => !this.liveRuns.has(run.id) && !isLinkedRun(run));
      await Promise.all(
        orphans.map(async run => {
          if (run.remoteJobId) {
            if (!workspaceId) return;
            try {
              // Past the end of any transcript: only the status is wanted.
              let job = await this.remoteRunner.get(
                workspaceId,
                run.remoteJobId,
                Number.MAX_SAFE_INTEGER
              );
              // Moved to another device: the run is its continuation now.
              for (let hop = 0; job.status === 'moved' && job.movedTo; hop++) {
                if (hop >= MAX_MOVES_FOLLOWED) return;
                job = await this.remoteRunner.get(
                  workspaceId,
                  job.movedTo,
                  Number.MAX_SAFE_INTEGER
                );
                this.runsStore.reattach(run.id, job.id, job.deviceKey);
              }
              this.settleFromJob(run.id, job);
            } catch {
              // Unreachable for now; the next pass tries again.
            }
            return;
          }
          if (now - run.startedAt > ORPHANED_AFTER_MS) {
            this.runsStore.finish(
              run.id,
              { status: 'error', steps: run.steps ?? 0, error: ORPHANED_ERROR },
              // When it must have stopped by, not when it was noticed.
              Math.min(now, run.startedAt + ORPHANED_AFTER_MS)
            );
          }
        })
      );
    } finally {
      this.reconciling = false;
    }
  }

  /**
   * The runtime an agent will actually use: its own choice, else on-device.
   *
   * The default used to follow the workspace's AI backend, but that is `cloud`
   * unless someone switched it, and cloud needs a server with Copilot set up —
   * so agents left on the default failed before they started on servers
   * without it. Only an agent explicitly set to cloud runs there now.
   */
  harnessFor(agent: Agent): AgentHarness {
    return agent.harness ?? 'on-device';
  }

  /**
   * Whether a run of this agent is handed to the server's runner (see
   * placeRun). It is then a job there, and the server claims its tasks.
   */
  async runsOnServerRunner(agent: Agent): Promise<boolean> {
    return (await this.placeRun(agent)) !== agent;
  }

  /**
   * `brief`, when given, is what the agent reads in place of the target's
   * text: a run asked for from outside a note (the Deployments screen) about
   * tasks in several notes, whose target only says where its record sits.
   */
  async *run(
    requested: Agent,
    target: AgentTarget,
    signal: AbortSignal,
    brief?: AgentContext,
    options: AgentRunOptions = {}
  ): AsyncIterable<AgentEvent> {
    const agent = await this.placeRun(requested);
    const key = `${agent.id}:${agentTargetKey(target)}`;
    if (this.inFlight.has(key)) {
      throw new AgentAlreadyRunningError();
    }
    this.inFlight.add(key);

    const runId = this.runsStore.start(agent, target);
    this.liveRuns.add(runId);
    const harness = this.harnessFor(agent);
    const researchOnDevice = this.researchOnDevice(harness);
    this.runsStore.describe(runId, {
      harness,
      model: modelLabel(agent, harness, researchOnDevice),
    });
    // Cancellation has two sources — the caller's signal and the wall clock —
    // funnelled into one controller so the stream and the run record only ever
    // have to look at a single aborted flag.
    const controller = new AbortController();
    // A device runs a job with no time limit (`run_job` in `wf agent serve`)
    // — it may be working through a long task list — so a remote run has no
    // wall clock here either; it ends when the device finishes or on cancel.
    const limit =
      harness === 'remote'
        ? null
        : harness === 'research'
          ? RESEARCH_WALL_CLOCK_MS
          : harness === 'cloud'
            ? CLOUD_WALL_CLOCK_MS
            : WALL_CLOCK_MS;
    let deadline: ReturnType<typeof setTimeout> | null =
      limit === null ? null : setTimeout(() => controller.abort(), limit);
    // A run waiting on the reader is not stalled: the clock stops while a
    // question is open and starts afresh once it is answered. The device
    // does the same with its own limit.
    const pauseClock = (waiting: boolean) => {
      if (limit === null) return;
      if (waiting && deadline) {
        clearTimeout(deadline);
        deadline = null;
      } else if (!waiting && !deadline && !controller.signal.aborted) {
        deadline = setTimeout(() => controller.abort(), limit);
      }
    };
    const onOuterAbort = () => controller.abort();
    signal.addEventListener('abort', onOuterAbort);

    let output = '';
    let steps = 0;
    // The on-device transcript, saved when the run ends. A remote run's is
    // kept by the server, so nothing accumulates here for it.
    let log = '';
    const record = (event: AgentEvent): AgentEvent => {
      if (event.type === 'log' && harness !== 'remote') log += event.text;
      if (event.type === 'title') this.runsStore.setTitle(runId, event.title);
      return event;
    };
    yield { type: 'started', runId };
    if (agent !== requested) {
      yield record(
        logLine(
          "This server has no AI model set up, so the research runs on the server's runner (Claude Code + OmniSeek)."
        )
      );
    }
    try {
      const context = brief ?? (await this.contextService.build(target));
      this.runsStore.describe(runId, { input: context.text });
      this.runsStore.setTitle(runId, context.title);

      if (harness === 'remote') {
        for await (const event of this.runRemote(
          runId,
          agent,
          target,
          context,
          controller.signal,
          options
        )) {
          record(event);
          if (event.type === 'step') steps = event.index + 1;
          if (event.type === 'text') output += event.delta;
          if (event.type === 'done') output = event.output;
          if (event.type === 'waiting') pauseClock(event.questions.length > 0);
          yield event;
        }
        // An abort ends the watch quietly (the job is cancelled on the way
        // out), so the loop finishing doesn't by itself mean the job did.
        if (controller.signal.aborted) {
          this.runsStore.finish(runId, { status: 'cancelled', steps });
          return;
        }
        this.runsStore.finish(runId, { status: 'done', output, steps });
        return;
      }

      // Opened before anything is logged, so a server with no copilot fails
      // the run with its reason rather than after a half-written transcript.
      const model = await this.modelFor(agent, harness);
      const skills = await this.skillsPrompt(agent, harness);
      if (skills.log) yield record(logLine(skills.log));
      const agentRules =
        (await this.agentRulesPrompt(agent, context)) +
        (skills.text ? `\n\n${skills.text}` : '');

      // An agent given file tools, in a workspace with a folder bound, runs
      // the tool loop, as does every research run (its tools are the point);
      // everything else keeps the original text-only path.
      const fileTools = this.fileTools.available
        ? FILE_TOOLS.filter(spec => agent.tools.includes(spec.name))
        : [];
      const researchTools =
        harness === 'research' && this.workspaceId
          ? await this.researchTools.specs(this.workspaceId)
          : [];
      const tools = [...fileTools, ...researchTools];

      if (tools.length > 0) {
        if (fileTools.length) {
          this.runsStore.describe(runId, { folder: this.fileTools.folderName });
        }
        const rules = [
          ...(fileTools.length ? FILE_TOOL_RULES : []),
          ...(researchTools.length ? RESEARCH_TOOL_RULES : []),
        ];
        const workspaceId = this.workspaceId;
        const dispatch: ToolDispatch = (name, args, signal) =>
          FILE_TOOL_NAMES.includes(name)
            ? this.fileTools.call(name, args)
            : researchTools.some(tool => tool.name === name) && workspaceId
              ? this.researchTools.call(workspaceId, name, args, signal)
              : Promise.reject(new Error(`There is no tool called ${name}.`));
        yield record(
          logLine(
            `▶ ${agent.name} ${harness}, with ${tools.map(t => t.name).join(', ')}`
          )
        );
        if (researchOnDevice) {
          yield record(
            logLine(
              "This server has no AI model set up, so the research runs on this device's model."
            )
          );
        }
        for await (const event of this.runWithTools(
          agent,
          model,
          context.text,
          tools,
          rules,
          dispatch,
          agentRules,
          controller.signal
        )) {
          if (event.type === 'step') steps = event.index + 1;
          if (event.type === 'text') output += event.delta;
          if (event.type === 'done') output = event.output;
          yield record(event);
        }

        if (controller.signal.aborted) {
          log += cancelledLine();
          this.runsStore.finish(runId, { status: 'cancelled', steps });
          return;
        }
        this.runsStore.finish(runId, { status: 'done', steps, output });
        return;
      }

      yield { type: 'step', index: 0 };
      yield record(
        logLine(
          `▶ ${agent.name} ${harness} · reading ${context.text.length} characters`
        )
      );

      const messages = [
        {
          role: 'system' as const,
          content: [
            agent.instructions.trim() ||
              'Answer the question about the content below.',
            '',
            'You are given the content the reader selected. Answer about that',
            'content only, and say so plainly if it does not contain what is',
            'needed rather than inventing it.',
            agentRules,
          ].join('\n'),
        },
        { role: 'user' as const, content: context.text },
      ];

      for await (const delta of model(messages, controller.signal)) {
        output += delta;
        log += delta;
        yield { type: 'text', delta };
      }
      if (output && !output.endsWith('\n')) log += '\n';

      if (controller.signal.aborted) {
        log += cancelledLine();
        this.runsStore.finish(runId, { status: 'cancelled', steps: 1 });
        return;
      }

      this.runsStore.finish(runId, { status: 'done', steps: 1, output });
      yield { type: 'done', output };
    } catch (err) {
      // An abort surfaces as a throw from the stream; that's a cancel, not a
      // failure, and shouldn't be recorded as one.
      if (controller.signal.aborted) {
        if (harness !== 'remote') log += cancelledLine();
        this.runsStore.finish(runId, { status: 'cancelled', steps: 1 });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      yield record(logLine(`✗ ${message}`));
      this.runsStore.finish(runId, {
        status: 'error',
        steps: 1,
        error: message,
      });
      const heldBy = taskHeldBy(err);
      yield { type: 'error', message, ...(heldBy ? { heldBy } : {}) };
    } finally {
      if (log) {
        this.runLogs.put(runId, log).catch(() => {
          // Losing a transcript must not fail the run it describes.
        });
      }
      if (deadline) clearTimeout(deadline);
      signal.removeEventListener('abort', onOuterAbort);
      this.inFlight.delete(key);
      this.liveRuns.delete(runId);
    }
  }

  /**
   * Run on a machine from the device registry.
   *
   * The job is queued and the device claims it; this never connects to the
   * machine. Progress arrives by polling the job, which is why the event
   * stream here is coarser than the on-device one -- status changes rather
   * than token deltas.
   */
  private async *runRemote(
    runId: string,
    agent: Agent,
    target: AgentTarget,
    context: AgentContext,
    signal: AbortSignal,
    { force }: AgentRunOptions = {}
  ): AsyncIterable<AgentEvent> {
    const workspaceId = this.workspaceId;
    if (!workspaceId) {
      throw new Error(
        'No workspace is open, so there is nowhere to queue the run.'
      );
    }
    if (!agent.deviceKey) {
      throw new Error(
        `"${agent.name}" has no device selected. Pick one in Settings → Agents.`
      );
    }

    const job = await this.remoteRunner.enqueue(workspaceId, {
      deviceKey: agent.deviceKey,
      agentId: agent.id,
      agentName: agent.name,
      instructions: agent.instructions,
      context: context.text,
      title: context.title,
      model: agent.model,
      tools: agent.tools,
      skills: agent.skills,
      maxSteps: agent.maxSteps,
      maxCostUsd: agent.maxCostUsd,
      access: agent.access,
      // Where the run is, and the tasks there it is on: the server claims
      // and hands them back around the job, whatever becomes of this tab.
      targetKind: target.kind,
      docId: target.docId,
      blockId: agentTargetBlockIds(target)[0],
      taskIds: context.taskIds,
      // A follow-up in an ended run's own session (see resumeBrief).
      ...(context.continues ? { continues: context.continues } : {}),
      ...(force ? { force } : {}),
    });
    this.runsStore.attachRemote(runId, job.id, agent.deviceKey);
    // The folder the device works in, from its registry entry. Only for the
    // details tab, so it never holds the run up or fails it.
    const deviceKey = agent.deviceKey;
    this.remoteRunner
      .agentTargets(workspaceId)
      .then(devices => {
        const path = devices.find(device => device.key === deviceKey)?.path;
        if (path) this.runsStore.describe(runId, { folder: path });
      })
      .catch(() => {});

    let queued = `Queued on ${agent.deviceKey}…`;
    let status = queued;
    yield { type: 'status', text: status };
    const setStatus = (text: string): AgentEvent | null => {
      if (text === status) return null;
      status = text;
      return { type: 'status', text };
    };

    // Set while the job waits out the device's session limit, so it is said
    // once per wait rather than on every update.
    let heldUntil: number | null = null;
    // Whether "waiting for a free slot" was said, so it is said once.
    let saidWaiting = false;
    let title = job.title ?? context.title;
    // The job carrying the run, and its device: another once it moves.
    let jobId = job.id;
    let onDevice = agent.deviceKey;
    for await (const {
      job: update,
      logDelta,
      waitingForSlot = false,
    } of this.remoteRunner.watch(workspaceId, job.id, signal)) {
      if (update.id !== jobId) {
        jobId = update.id;
        onDevice = update.deviceKey;
        queued = `Queued on ${onDevice}…`;
        saidWaiting = false;
        this.runsStore.attachRemote(runId, update.id, onDevice);
        yield {
          type: 'text',
          delta: `Moved to ${onDevice}; it goes on there from its last checkpoint.\n`,
        };
      }
      if (logDelta) yield { type: 'log', text: logDelta };
      this.runsStore.setUsage(runId, {
        costUsd: update.costUsd,
        tokens: update.tokens,
      });
      if (update.title && update.title !== title) {
        title = update.title;
        yield { type: 'title', title };
      }
      yield {
        type: 'waiting',
        jobId: update.id,
        questions: openQuestions(update),
      };
      // Handed over: what follows is its continuation's.
      if (update.status === 'moved') continue;
      const runAfter =
        update.status === 'queued' && update.runAfter ? update.runAfter : null;
      const held = runAfter
        ? `Session limit reached on ${onDevice}; waiting to run again at ${new Date(runAfter * 1000).toLocaleString()}…`
        : null;
      if (held && runAfter !== heldUntil) {
        heldUntil = runAfter;
        // In the log too: a held run has nothing else to show there, and an
        // empty log reads as a stuck run.
        yield logLine(`⏸ ${held}`);
      }
      // Still queued after a free device would have claimed it: every job
      // slot there is taken. Said once in the log, and kept on the run so
      // other screens (the Deployments rows, the run cards) can show it.
      const slot = waitingForSlot
        ? `Waiting for a free job slot on ${onDevice}: every slot is taken, by other runs or runs waiting on you. Raise "Jobs at once" for ${onDevice} on the Monitoring page to run more at once.`
        : null;
      if (slot && !saidWaiting) {
        saidWaiting = true;
        yield logLine(`⏳ ${slot}`);
      }
      this.runsStore.setWaitingForSlot(runId, waitingForSlot);
      // Once the device has the job the status goes, so a running run reads
      // as working rather than as still queued.
      const changed = setStatus(
        update.status === 'queued' || update.status === 'held'
          ? (held ?? slot ?? queued)
          : ''
      );
      if (changed) yield changed;
      if (update.status === 'running') {
        yield { type: 'step', index: Math.max(0, update.steps - 1) };
        continue;
      }
      if (update.status === 'done') {
        yield { type: 'done', output: update.result ?? '' };
        return;
      }
      if (update.status === 'error') {
        throw new Error(update.error || `The run failed on ${onDevice}.`);
      }
      if (update.status === 'cancelled') {
        throw new Error('The run was cancelled.');
      }
    }
  }
}
