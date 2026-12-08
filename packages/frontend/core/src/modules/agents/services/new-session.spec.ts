/**
 * @vitest-environment happy-dom
 */
import { Framework, LiveData } from '@notesgraph/infra';
import { describe, expect, test, vi } from 'vitest';
import { Doc as YDoc } from 'yjs';

import { DocsService } from '../../doc';
import type { AgentRun } from '../stores/agent-runs';
import type { Agent } from '../stores/agents';
import { AgentsService } from './agents';
import {
  currentSessions,
  NewSessionService,
  SESSION_AGENT_NAME,
  sessionAgents,
  sessionBlocker,
  sessionDeviceKey,
  sessionMachines,
  sessionProjects,
  SESSIONS_DOC_TITLE,
} from './new-session';
import { AgentRunSessionService } from './run-session';
import type { TerminalSessionInfo } from './terminal';

const device = (
  key: string,
  extra: Partial<Parameters<typeof sessionMachines>[0][number]> = {}
) => ({
  key,
  name: key,
  kind: 'machine',
  parentKey: null,
  path: null,
  agentTarget: true,
  repo: null,
  ...extra,
});

const folder = (
  key: string,
  parentKey: string,
  extra: Partial<Parameters<typeof sessionMachines>[0][number]> = {}
) => device(key, { kind: 'folder', parentKey, path: `/src/${key}`, ...extra });

const devices = [
  device('mac'),
  device('cloud'),
  folder('mac-notes', 'mac', { repo: 'git@github.com:me/Notes.git' }),
  folder('cloud-notes', 'cloud', { repo: 'https://github.com/me/notes' }),
  folder('mac-wf', 'mac', { name: 'workflow', agentTarget: false }),
  folder('orphan', 'gone'),
];

describe('where a session can run', () => {
  test('machines carry their folders and whether a terminal is connected', () => {
    const machines = sessionMachines(devices, ['mac', 'pi']);
    expect(
      machines.map(m => [m.key, m.terminal, m.folders.map(f => f.key)])
    ).toEqual([
      ['mac', true, ['mac-notes', 'mac-wf']],
      ['cloud', false, ['cloud-notes']],
      // Connected for terminals, never registered.
      ['pi', true, []],
    ]);
    expect(machines[2].agentTarget).toBe(false);
  });

  test('folders of one repo are one project, across machines', () => {
    const projects = sessionProjects(sessionMachines(devices, []));
    expect(
      projects.map(p => [
        p.name,
        p.places.map(place => `${place.machine.key}:${place.folder.key}`),
      ])
    ).toEqual([
      ['notes', ['mac:mac-notes', 'cloud:cloud-notes']],
      // No repo on record: it goes by the folder's name.
      ['workflow', ['mac:mac-wf']],
    ]);
  });

  test('a terminal needs wf terminal connected; a run needs an agent target', () => {
    const [mac, cloud] = sessionMachines(devices, ['mac']);
    const [notes, wf] = mac.folders;
    expect(sessionBlocker('terminal', mac, notes)).toBeNull();
    expect(sessionBlocker('terminal', cloud, undefined)).toMatch(
      /No terminal is connected on cloud/
    );
    expect(sessionBlocker('terminal', mac, { ...notes, path: null })).toMatch(
      /without a folder path/
    );
    expect(sessionBlocker('agent', cloud, cloud.folders[0])).toBeNull();
    // The folder is what the run is queued on.
    expect(sessionBlocker('agent', mac, wf)).toMatch(/workflow isn't set up/);
    expect(sessionBlocker('agent', undefined, undefined)).toMatch(/Pick where/);
    expect(sessionDeviceKey(mac, notes)).toBe('mac-notes');
    expect(sessionDeviceKey(mac, undefined)).toBe('mac');
  });

  test('a session runs as an agent that runs on a machine', () => {
    const agents = [
      { id: 'a', harness: 'remote' },
      { id: 'b', harness: 'cloud' },
      { id: 'c', harness: 'remote', enabled: false },
    ] as Agent[];
    expect(sessionAgents(agents).map(a => a.id)).toEqual(['a']);
  });
});

describe('what the Sessions section lists', () => {
  const run = (id: string, extra: Partial<AgentRun>) =>
    ({
      id,
      agentName: 'Fix it',
      status: 'running',
      startedAt: 1,
      ...extra,
    }) as AgentRun;
  const terminal = (id: string, extra: Partial<TerminalSessionInfo>) =>
    ({
      id,
      deviceKey: 'mac',
      harness: 'claude',
      status: 'running',
      createdAt: 1,
      ...extra,
    }) as TerminalSessionInfo;

  test('runs still going and terminals not ended, newest first', () => {
    const rows = currentSessions(
      [
        run('r1', { title: 'Fix the build', deviceKey: 'mac', startedAt: 10 }),
        run('r2', { status: 'done', startedAt: 50 }),
        run('r3', { startedAt: 30 }),
      ],
      [
        terminal('t1', {
          folderKey: 'mac-notes',
          title: 'Fix the flaky test',
          createdAt: 20,
        }),
        terminal('t2', { status: 'exited', createdAt: 60 }),
        // Idle, a harness names its window after itself: not a title.
        terminal('t3', {
          harness: 'shell',
          title: 'Shell',
          status: 'starting',
          createdAt: 40,
        }),
      ]
    );
    expect(rows.map(row => [row.id, row.title, row.detail])).toEqual([
      ['terminal:t3', 'Shell', 'mac'],
      ['run:r3', 'Fix it', ''],
      // Titled by its harness once it is on a task.
      ['terminal:t1', 'Fix the flaky test', 'Claude Code · mac-notes'],
      ['run:r1', 'Fix the build', 'Fix it · mac'],
    ]);
  });
});

describe('starting an agent run from the sidebar', () => {
  const setup = (agents: Agent[] = []) => {
    const blocks: { flavour: string; props: any; parent: string }[] = [];
    const store = {
      getBlocksByFlavour: () => [{ id: 'note' }],
      addBlock: (flavour: string, props: any, parent: string) => {
        blocks.push({ flavour, props, parent });
        return `b${blocks.length}`;
      },
    };
    const createDoc = vi.fn(() => ({ id: 'new-doc' }));
    const docsService = {
      list: { docs$: new LiveData([]) },
      createDoc,
      open: () => ({
        doc: { waitForSyncReady: async () => {}, blockSuiteDoc: store },
        release: () => {},
      }),
    };
    const create = vi.fn(
      (_scope: string, draft: object) => ({ id: 'made', ...draft }) as Agent
    );
    const agentsService = { agents$: new LiveData(agents), create };
    // A run that gets its record at once and then keeps going.
    const sessions$ = new LiveData<any[]>([]);
    const start = vi.fn(
      (agent: Agent, target: any) =>
        new Promise<void>(() => {
          sessions$.setValue([{ agentId: agent.id, target, runId: 'run-1' }]);
        })
    );
    const framework = new Framework();
    framework
      .service(DocsService, docsService as any)
      .service(AgentsService, agentsService as any)
      .service(AgentRunSessionService, { start, sessions$ } as any)
      .service(NewSessionService, [
        DocsService,
        AgentsService,
        AgentRunSessionService,
      ]);
    return {
      service: framework.provider().get(NewSessionService),
      blocks,
      createDoc,
      create,
      start,
    };
  };

  test('the request is a to-do in the sessions note and the run is on the picked device', async () => {
    const { service, blocks, createDoc, create, start } = setup();
    const started = await service.startAgentRun({
      deviceKey: 'mac-notes',
      request: '  Fix the\nflaky test ',
    });
    expect(createDoc).toHaveBeenCalledWith({ title: SESSIONS_DOC_TITLE });
    expect(blocks).toHaveLength(1);
    expect(blocks[0].props.type).toBe('todo');
    // A Text reads back only once it is in a doc.
    const text = blocks[0].props.text;
    new YDoc().getMap('m').set('t', text.yText);
    expect(text.toString()).toBe('Fix the flaky test');
    // No agent picked: the built-in one is made.
    expect(create).toHaveBeenCalledTimes(1);
    const [agent, target] = start.mock.calls[0];
    expect(agent).toMatchObject({
      name: SESSION_AGENT_NAME,
      harness: 'remote',
      deviceKey: 'mac-notes',
    });
    expect(target).toEqual({ kind: 'block', docId: 'new-doc', blockId: 'b1' });
    expect(started).toEqual({
      docId: 'new-doc',
      blockId: 'b1',
      runId: 'run-1',
    });
  });

  test('a picked agent runs on the picked device, not its own', async () => {
    const mine = { id: 'mine', name: 'Mine', deviceKey: 'cloud' } as Agent;
    const { service, create, start } = setup([mine]);
    await service.startAgentRun({
      agent: mine,
      deviceKey: 'mac',
      request: 'Go',
    });
    expect(create).not.toHaveBeenCalled();
    expect(start.mock.calls[0][0]).toMatchObject({
      id: 'mine',
      deviceKey: 'mac',
    });
  });

  test('an empty request starts nothing', async () => {
    const { service, start, blocks } = setup();
    await expect(
      service.startAgentRun({ deviceKey: 'mac', request: '  ' })
    ).rejects.toThrow(/what the session should do/);
    expect(start).not.toHaveBeenCalled();
    expect(blocks).toHaveLength(0);
  });
});
