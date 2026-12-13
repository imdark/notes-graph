import { Text } from '@blocksuite/notesgraph/store';
import { Service } from '@notesgraph/infra';
import { filter, firstValueFrom, map, race, timer } from 'rxjs';

import type { DocsService } from '../../doc';
import type { AgentRun } from '../stores/agent-runs';
import type { Agent } from '../stores/agents';
import type { AgentTemplate } from './agent-templates';
import type { AgentsService } from './agents';
import type { AiSessionInfo } from './ai-sessions';
import type { AgentContextService } from './context';
import type { RegistryDevice } from './fleet';
import { CLAUDE_CODE_MODEL, CLOUD_DEVICE_KEY } from './remote-runner';
import type { AgentRunSessionService } from './run-session';
import { TERMINAL_HARNESSES, type TerminalSessionInfo } from './terminal';

/**
 * The sidebar's Sessions section: what is going on the workspace's machines
 * now (agent runs and terminal sessions), and starting another on a machine,
 * in one of the repo folders registered on it.
 */

export const SESSIONS_DOC_TITLE = 'Agent sessions';
export const SESSION_AGENT_NAME = 'Session';

export const SESSION_AGENT_INSTRUCTIONS = [
  'You are started on a to-do the user wrote as the request for this',
  'session. The folder you start in is the project they picked for it.',
  '',
  'How to work:',
  '1. Read the to-do and anything under it, and do what it asks.',
  '2. Before anything that deletes data, pushes, deploys or otherwise',
  "   can't be undone, ask with mcp__run__ask_user, naming exactly what",
  '   you will do.',
  '3. Under the to-do, write what you did and what is left, then tick it',
  '   if it is done.',
].join('\n');

export const SESSION_AGENT_TEMPLATE: AgentTemplate = {
  id: 'session',
  label: 'A session started from the sidebar',
  draft: {
    name: SESSION_AGENT_NAME,
    instructions: SESSION_AGENT_INSTRUCTIONS,
    kind: 'worker',
    // Claude Code, on whichever machine and folder the session picks.
    harness: 'remote',
    model: CLAUDE_CODE_MODEL,
    deviceKey: CLOUD_DEVICE_KEY,
    tools: [],
    targets: ['block', 'doc'],
    output: 'panel',
    maxSteps: 40,
    enabled: true,
  },
};

/** The sidebar's own agent, found by name or, renamed, by its instructions. */
export function findSessionAgent(agents: Agent[]): Agent | undefined {
  return (
    agents.find(agent => agent.name === SESSION_AGENT_NAME) ??
    agents.find(agent => agent.instructions === SESSION_AGENT_INSTRUCTIONS)
  );
}

/** The agents a session can run as: those that run on a machine. */
export function sessionAgents(agents: Agent[]): Agent[] {
  return agents.filter(
    agent => agent.harness === 'remote' && agent.enabled !== false
  );
}

export type SessionKind = 'terminal' | 'agent';

/** A repo folder registered on a machine: a session's project. */
export interface SessionFolder {
  key: string;
  name: string;
  path: string | null;
  /** The repo it is a checkout of, when it was registered with one. */
  repo: string | null;
  /** Whether it takes agent runs. */
  agentTarget: boolean;
}

/** A machine a session can run on, and the folders registered on it. */
export interface SessionMachine {
  key: string;
  name: string;
  /** Whether it takes agent runs. */
  agentTarget: boolean;
  /** Whether `wf terminal` is connected there now. */
  terminal: boolean;
  folders: SessionFolder[];
}

/**
 * A project a session can be about: a repo, with every machine that has a
 * folder of it registered. Picking the project and then one of its machines
 * picks the folder.
 */
export interface SessionProject {
  id: string;
  name: string;
  places: { machine: SessionMachine; folder: SessionFolder }[];
}

/** "git@github.com:me/notes.git" and "https://github.com/me/notes" → "me/notes". */
const repoSlug = (repo: string) =>
  repo
    .trim()
    .replace(/\.git$/i, '')
    .replace(/^[a-z+]+:\/\/[^/]+\//i, '')
    .replace(/^[^@/]+@[^:]+:/, '')
    .toLowerCase();

/**
 * The projects across the machines, in the order their first folder is
 * listed. Folders are the same project when they are checkouts of one repo;
 * a folder registered without its repo goes by its name.
 */
export function sessionProjects(machines: SessionMachine[]): SessionProject[] {
  const projects = new Map<string, SessionProject>();
  for (const machine of machines) {
    for (const folder of machine.folders) {
      const slug = folder.repo ? repoSlug(folder.repo) : '';
      const id = slug ? `repo:${slug}` : `name:${folder.name.toLowerCase()}`;
      const project = projects.get(id) ?? {
        id,
        name: slug ? (slug.split('/').pop() ?? slug) : folder.name,
        places: [],
      };
      // One folder per machine: the first registered stands for it.
      if (!project.places.some(place => place.machine.key === machine.key)) {
        project.places.push({ machine, folder });
      }
      projects.set(id, project);
    }
  }
  return [...projects.values()];
}

type MachineDevice = Pick<
  RegistryDevice,
  'key' | 'name' | 'kind' | 'parentKey' | 'path' | 'agentTarget' | 'repo'
>;

/**
 * The machines of the registry with their folders under them, in the
 * registry's order. A device connected for terminals that was never
 * registered is listed too, since a terminal can still be opened on it.
 */
export function sessionMachines(
  devices: MachineDevice[],
  terminalDevices: string[]
): SessionMachine[] {
  const online = new Set(terminalDevices);
  const machines = new Map<string, SessionMachine>();
  for (const device of devices) {
    if (device.kind === 'folder') continue;
    machines.set(device.key, {
      key: device.key,
      name: device.name || device.key,
      agentTarget: device.agentTarget,
      terminal: online.has(device.key),
      folders: [],
    });
  }
  for (const device of devices) {
    if (device.kind !== 'folder' || !device.parentKey) continue;
    machines.get(device.parentKey)?.folders.push({
      key: device.key,
      name: device.name || device.key,
      path: device.path,
      repo: device.repo ?? null,
      agentTarget: device.agentTarget,
    });
  }
  for (const key of terminalDevices) {
    if (machines.has(key)) continue;
    machines.set(key, {
      key,
      name: key,
      agentTarget: false,
      terminal: true,
      folders: [],
    });
  }
  return [...machines.values()];
}

/**
 * Why a session of `kind` can't start on this machine and folder, in words
 * for the form; null when it can.
 */
export function sessionBlocker(
  kind: SessionKind,
  machine: SessionMachine | undefined,
  folder: SessionFolder | undefined
): string | null {
  if (!machine) return 'Pick where it runs.';
  if (kind === 'terminal') {
    if (!machine.terminal) {
      return `No terminal is connected on ${machine.name}. Run \`wf terminal install\` there.`;
    }
    if (folder && !folder.path) {
      return `${folder.name} was registered without a folder path.`;
    }
    return null;
  }
  const target = folder ?? machine;
  return target.agentTarget
    ? null
    : `${target.name} isn't set up to take agent runs.`;
}

/** The device an agent run is queued on: the folder when one is picked. */
export const sessionDeviceKey = (
  machine: SessionMachine,
  folder: SessionFolder | undefined
) => folder?.key ?? machine.key;

/** The models a session can be started on, by Claude Code's own aliases. */
export const SESSION_MODELS = [
  { id: 'fable', name: 'Fable' },
  { id: 'opus', name: 'Opus' },
  { id: 'sonnet', name: 'Sonnet' },
  { id: 'haiku', name: 'Haiku' },
] as const;
export type SessionModelId = (typeof SESSION_MODELS)[number]['id'];

/** One line of the Sessions section. */
interface SessionRowBase {
  id: string;
  title: string;
  /** What it is, when the title doesn't say; where it runs is its group. */
  detail: string;
  startedAt: number;
  /** The device it runs on, a machine or a folder; null runs in this app. */
  deviceKey: string | null;
  /** The folder device, when it is known apart from the machine. */
  folderKey?: string | null;
}

export type SessionRow =
  | (SessionRowBase & { kind: 'run'; run: AgentRun })
  | (SessionRowBase & { kind: 'terminal'; session: TerminalSessionInfo })
  /** A `wf ai` session in someone's own terminal, opened over a direct channel. */
  | (SessionRowBase & { kind: 'ai'; session: AiSessionInfo });

const harnessName = (id: string) =>
  TERMINAL_HARNESSES.find(harness => harness.id === id)?.name ?? id;

// "Claude Session", not "Claude Code Session".
const SESSION_WORDS: Record<string, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  shell: 'Shell',
};

/**
 * What a session goes by until it has a title: "Claude Session (2)". The
 * server numbers the untitled sessions of a harness; one from an older
 * server has no number.
 */
export function sessionPlaceholder(
  harness: string,
  number?: number | null
): string {
  const word = SESSION_WORDS[harness] ?? harnessName(harness);
  return number ? `${word} Session (${number})` : `${word} Session`;
}

/**
 * What a session is on, as its harness names its window once it has a
 * task. Null before that: an idle harness calls the window by its own name
 * ("Claude Code"), which says nothing the row doesn't already.
 */
export function terminalTitle(session: {
  title?: string | null;
  harness: string;
}): string | null {
  const title = session.title?.trim();
  if (!title) return null;
  const own = [session.harness, harnessName(session.harness)].map(name =>
    name.toLowerCase()
  );
  return own.includes(title.toLowerCase()) ? null : title;
}

/**
 * What a session is called: the name it was given when it was started,
 * else what its harness is working on, else its numbered placeholder.
 */
export function sessionLabel(session: {
  name?: string | null;
  title?: string | null;
  harness: string;
  number?: number;
}): string {
  return (
    session.name?.trim() ||
    terminalTitle(session) ||
    sessionPlaceholder(session.harness, session.number)
  );
}

const folderName = (path: string) =>
  path
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() ?? '';

/**
 * What is going now, newest first: agent runs still running (waiting on an
 * answer included), terminal sessions that haven't ended, and the `wf ai`
 * sessions running in people's own terminals.
 */
export function currentSessions(
  runs: AgentRun[],
  terminals: TerminalSessionInfo[],
  ai: AiSessionInfo[] = []
): SessionRow[] {
  const rows: SessionRow[] = [];
  for (const run of runs) {
    if (run.status !== 'running') continue;
    rows.push({
      kind: 'run',
      id: `run:${run.id}`,
      title: run.title?.trim() || run.agentName,
      detail: run.title?.trim() ? run.agentName : '',
      startedAt: run.startedAt,
      deviceKey: run.deviceKey ?? null,
      run,
    });
  }
  for (const session of terminals) {
    if (session.status === 'exited') continue;
    const title = sessionLabel(session);
    rows.push({
      kind: 'terminal',
      id: `terminal:${session.id}`,
      title,
      // A placeholder already names the harness.
      detail:
        title === sessionPlaceholder(session.harness, session.number)
          ? ''
          : harnessName(session.harness),
      startedAt: session.createdAt,
      deviceKey: session.deviceKey,
      folderKey: session.folderKey ?? null,
      session,
    });
  }
  for (const session of ai) {
    rows.push({
      kind: 'ai',
      id: `ai:${session.id}`,
      title: sessionLabel(session),
      detail: [session.task ?? '', session.cwd ? folderName(session.cwd) : '']
        .filter(Boolean)
        .join(' · '),
      startedAt: session.startedAt,
      deviceKey: session.deviceKey,
      session,
    });
  }
  return rows.sort((a, b) => b.startedAt - a.startedAt);
}

/** The sessions on one machine. */
export interface SessionGroup {
  /** The machine's key; '' for what runs in this app, on no machine. */
  key: string;
  name: string;
  rows: SessionRow[];
}

/**
 * The rows by the machine each runs on, in the order given (so the machine
 * with the newest session is first). A session on a folder device goes
 * under the folder's machine, with the folder's name in its detail. A key
 * the registry doesn't know (a `wf ai` on a machine never registered) is
 * its own group, under the key.
 */
export function groupSessions(
  rows: SessionRow[],
  devices: MachineDevice[]
): SessionGroup[] {
  const byKey = new Map(devices.map(device => [device.key, device]));
  const groups = new Map<string, SessionGroup>();
  for (const row of rows) {
    const device = row.deviceKey ? byKey.get(row.deviceKey) : undefined;
    const onFolder = device?.kind === 'folder' && !!device.parentKey;
    const key = (onFolder ? device?.parentKey : row.deviceKey) ?? '';
    const folder = row.folderKey
      ? (byKey.get(row.folderKey)?.name ?? row.folderKey)
      : onFolder
        ? device?.name || device?.key
        : '';
    const group = groups.get(key) ?? {
      key,
      name: !key
        ? 'This app'
        : byKey.get(key)?.name || (key === CLOUD_DEVICE_KEY ? 'Cloud' : key),
      rows: [],
    };
    group.rows.push(
      folder
        ? { ...row, detail: [row.detail, folder].filter(Boolean).join(' · ') }
        : row
    );
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** How long to wait for a started run to get its record. */
const RUN_RECORD_WAIT_MS = 15_000;

/**
 * The to-do a run is started on: the request on one line, and the model as
 * the `#model:` tag the server's router reads from a note item. A request
 * that names a model itself keeps its own.
 */
export function sessionRequest(text: string, model?: SessionModelId): string {
  const request = text.replace(/\s+/g, ' ').trim();
  if (!request || !model || /(?:^|\s)#model:\S/i.test(request)) return request;
  return `${request} #model:${model}`;
}

export class NewSessionService extends Service {
  constructor(
    private readonly docsService: DocsService,
    private readonly agentsService: AgentsService,
    private readonly sessions: AgentRunSessionService,
    private readonly contextService: AgentContextService
  ) {
    super();
  }

  private sessionsDoc(): string {
    const existing = this.docsService.list.docs$.value.find(
      record =>
        !record.trash$.value && record.title$.value === SESSIONS_DOC_TITLE
    );
    return (
      existing?.id ??
      this.docsService.createDoc({ title: SESSIONS_DOC_TITLE }).id
    );
  }

  /** The agent a session runs as when none is picked; made the first time. */
  defaultAgent(): Agent {
    return (
      findSessionAgent(this.agentsService.agents$.value) ??
      this.agentsService.create('personal', SESSION_AGENT_TEMPLATE.draft)
    );
  }

  /**
   * Write the request as a to-do in the Agent sessions note and start the
   * agent on it, on `deviceKey` whatever device the agent is set to. A run
   * is on a note, and this gives one started from the sidebar a place for
   * its request and its report. Resolves once the run has its record, with
   * its id, or null when that didn't show in time.
   */
  async startAgentRun(input: {
    agent?: Agent;
    deviceKey: string;
    request: string;
    /** What to call the run; unset, it is called by its request. */
    title?: string;
    /** The model to run on; unset leaves that to the server's router. */
    model?: SessionModelId;
  }): Promise<{ docId: string; blockId: string; runId: string | null }> {
    const request = sessionRequest(input.request, input.model);
    if (!request) throw new Error('Say what the session should do.');
    const docId = this.sessionsDoc();
    const { doc, release } = this.docsService.open(docId);
    let blockId: string;
    try {
      await doc.waitForSyncReady();
      const store = doc.blockSuiteDoc;
      const [note] = store.getBlocksByFlavour('notesgraph:note');
      if (!note) throw new Error("Couldn't write to the Agent sessions note.");
      blockId = store.addBlock(
        'notesgraph:list' as never,
        { type: 'todo', checked: false, text: new Text(request) },
        note.id
      );
    } finally {
      release();
    }

    const agent = input.agent ?? this.defaultAgent();
    const target = { kind: 'block', docId, blockId } as const;
    // A run starts out called by the gist of its to-do. Given a title, it
    // gets what it would have read anyway, under that title instead.
    const title = input.title?.replace(/\s+/g, ' ').trim();
    const brief = title
      ? { ...(await this.contextService.build(target)), title }
      : undefined;
    const running = this.sessions.start(
      { ...agent, harness: 'remote', deviceKey: input.deviceKey },
      target,
      brief
    );
    const recorded$ = this.sessions.sessions$.pipe(
      map(
        sessions =>
          sessions.find(
            session =>
              session.agentId === agent.id &&
              session.target.kind === 'block' &&
              session.target.blockId === blockId &&
              session.runId
          )?.runId ?? null
      ),
      filter((runId): runId is string => !!runId)
    );
    const runId = await firstValueFrom(
      race(
        recorded$,
        timer(RUN_RECORD_WAIT_MS).pipe(map(() => null)),
        running.then(() => null)
      )
    );
    return { docId, blockId, runId };
  }
}
