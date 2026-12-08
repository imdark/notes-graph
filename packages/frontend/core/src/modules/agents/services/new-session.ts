import { Text } from '@blocksuite/notesgraph/store';
import { Service } from '@notesgraph/infra';
import { filter, firstValueFrom, map, race, timer } from 'rxjs';

import type { DocsService } from '../../doc';
import type { AgentRun } from '../stores/agent-runs';
import type { Agent } from '../stores/agents';
import type { AgentTemplate } from './agent-templates';
import type { AgentsService } from './agents';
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

/** One line of the Sessions section. */
export type SessionRow =
  | {
      kind: 'run';
      id: string;
      title: string;
      detail: string;
      startedAt: number;
      run: AgentRun;
    }
  | {
      kind: 'terminal';
      id: string;
      title: string;
      detail: string;
      startedAt: number;
      session: TerminalSessionInfo;
    };

const harnessName = (id: string) =>
  TERMINAL_HARNESSES.find(harness => harness.id === id)?.name ?? id;

/**
 * What a terminal session is on, as its harness names its window once it
 * has a task. Null before that: an idle harness calls the window by its
 * own name ("Claude Code"), which says nothing the row doesn't already.
 */
export function terminalTitle(
  session: Pick<TerminalSessionInfo, 'title' | 'harness'>
): string | null {
  const title = session.title?.trim();
  if (!title) return null;
  const own = [session.harness, harnessName(session.harness)].map(name =>
    name.toLowerCase()
  );
  return own.includes(title.toLowerCase()) ? null : title;
}

/**
 * What is going now, newest first: agent runs still running (waiting on an
 * answer included) and terminal sessions that haven't ended.
 */
export function currentSessions(
  runs: AgentRun[],
  terminals: TerminalSessionInfo[]
): SessionRow[] {
  const rows: SessionRow[] = [];
  for (const run of runs) {
    if (run.status !== 'running') continue;
    rows.push({
      kind: 'run',
      id: `run:${run.id}`,
      title: run.title?.trim() || run.agentName,
      detail: [run.title?.trim() ? run.agentName : '', run.deviceKey ?? '']
        .filter(Boolean)
        .join(' · '),
      startedAt: run.startedAt,
      run,
    });
  }
  for (const session of terminals) {
    if (session.status === 'exited') continue;
    rows.push({
      kind: 'terminal',
      id: `terminal:${session.id}`,
      title: terminalTitle(session) ?? harnessName(session.harness),
      detail: [
        terminalTitle(session) ? harnessName(session.harness) : '',
        session.folderKey ?? session.deviceKey,
      ]
        .filter(Boolean)
        .join(' · '),
      startedAt: session.createdAt,
      session,
    });
  }
  return rows.sort((a, b) => b.startedAt - a.startedAt);
}

/** How long to wait for a started run to get its record. */
const RUN_RECORD_WAIT_MS = 15_000;

export class NewSessionService extends Service {
  constructor(
    private readonly docsService: DocsService,
    private readonly agentsService: AgentsService,
    private readonly sessions: AgentRunSessionService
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
  }): Promise<{ docId: string; blockId: string; runId: string | null }> {
    const request = input.request.replace(/\s+/g, ' ').trim();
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
    const running = this.sessions.start(
      { ...agent, harness: 'remote', deviceKey: input.deviceKey },
      { kind: 'block', docId, blockId }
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
