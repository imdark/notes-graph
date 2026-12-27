import {
  findOrgTimestampIn,
  taskTimeline,
} from '@blocksuite/notesgraph/shared/utils';
import type { BlockModel, Store } from '@blocksuite/notesgraph/store';
import { TestWorkspace } from '@blocksuite/notesgraph/store/test';
import { getStoreManager } from '@notesgraph/core/blocksuite/manager/store';
import { describe, expect, test } from 'vitest';

import { DEMO_IDS, type DemoSeedTarget, seedDemoContent } from '../seed';

const extensions = getStoreManager().config.init().value.get('store');
const TODAY = '2026-12-25';
const NOW = Date.parse('2026-12-25T15:00:00Z');

/** An in-memory stand-in for one of the workspace's DB tables. */
const table = () => {
  const rows = new Map<string, Record<string, unknown>>();
  return {
    rows,
    get: (id: string) => rows.get(id),
    create: (row: { id: string }) => {
      rows.set(row.id, { ...row });
      return row;
    },
  };
};

const setup = () => {
  const docCollection = new TestWorkspace({ id: 'demo' });
  docCollection.meta.initialize();
  const docProperties = table();
  const projects = table();
  const agents = table();
  const agentRuns = table();
  const logs = new Map<string, string>();
  const target: DemoSeedTarget = {
    docCollection,
    extensions,
    docProperties,
    projects,
    agents,
    agentRuns,
    saveRunLog: async (runId, text) => {
      logs.set(runId, text);
    },
  };
  return {
    target,
    docCollection,
    docProperties,
    projects,
    agents,
    agentRuns,
    logs,
  };
};

const seed = (target: DemoSeedTarget) =>
  seedDemoContent(target, { today: TODAY, now: NOW });

const storeOf = (docCollection: TestWorkspace, docId: string): Store => {
  const store = docCollection.getDoc(docId)!.getStore({ extensions });
  store.load();
  return store;
};

const descendants = (model: BlockModel): BlockModel[] =>
  model.children.flatMap(child => [child, ...descendants(child)]);

const allBlocks = (store: Store) => descendants(store.root!);

const todos = (store: Store) =>
  allBlocks(store)
    .filter(
      block =>
        block.flavour === 'notesgraph:list' &&
        (block.props as { type?: string }).type === 'todo' &&
        block.text?.toString()
    )
    .map(block => [
      block.text!.toString(),
      !!(block.props as { checked?: boolean }).checked,
    ]);

/** Every inline link in a doc: external URLs and links to other docs. */
const links = (store: Store) =>
  allBlocks(store).flatMap(block =>
    (block.text?.toDelta() ?? []).flatMap(op => {
      const attributes = op.attributes as
        | { link?: string; reference?: { pageId: string } }
        | undefined;
      if (attributes?.link) return [attributes.link];
      if (attributes?.reference) return [`doc:${attributes.reference.pageId}`];
      return [];
    })
  );

describe('seedDemoContent', () => {
  test('makes a project note, a journal day, a research note and a finished run', async () => {
    const { target, docCollection, docProperties, projects, agentRuns, logs } =
      setup();
    await seed(target);

    expect(docCollection.meta.docMetas.map(meta => meta.title).sort()).toEqual([
      '2026-12-25',
      'Agent lessons',
      'Agent memory',
      'App Store preview video',
      'Atlas launch',
      'Atlas launch facts',
      'Beta invite plan',
      'Crash reporting',
      'Map tile providers',
      'Maya Ortiz',
      'Offline maps',
      'Onboarding patterns research (2026-12-25)',
      'Proposed harness changes',
      'Research tasks',
      'Sam Patel',
      'Trail data sources',
      'Week in review',
      'Weekly sync: Atlas',
    ]);

    // The journal day is a journal, with to-dos under the project's heading.
    expect(docProperties.rows.get(DEMO_IDS.journalDoc)).toMatchObject({
      journal: TODAY,
    });
    const journal = storeOf(docCollection, DEMO_IDS.journalDoc);
    expect(todos(journal)).toEqual([
      ['Review the onboarding copy', true],
      ['Compare onboarding patterns in three hiking apps', false],
      ['Draft the beta invite email', false],
    ]);
    expect(
      journal
        .getBlocksByFlavour('notesgraph:database')
        .map(block => block.model.props as { queryProjectId?: string })
        .some(props => props.queryProjectId === DEMO_IDS.project)
    ).toBe(true);

    // The project groups its note and the research note.
    const projectRow = projects.rows.get(DEMO_IDS.project);
    expect(projectRow).toMatchObject({ name: 'Atlas launch' });
    expect(projectRow?.docIds).toEqual(
      expect.arrayContaining([DEMO_IDS.projectDoc, DEMO_IDS.researchDoc])
    );
    const project = storeOf(docCollection, DEMO_IDS.projectDoc);
    expect(todos(project).length).toBeGreaterThanOrEqual(3);
    expect(docCollection.meta.getDocMeta(DEMO_IDS.projectDoc)?.tags).toEqual([
      DEMO_IDS.workTag,
    ]);

    // The research note links out to its sources and back to the project.
    const research = storeOf(docCollection, DEMO_IDS.researchDoc);
    const researchLinks = links(research);
    expect(
      researchLinks.filter(link => link.startsWith('https://'))
    ).toHaveLength(3);
    expect(researchLinks).toContain(`doc:${DEMO_IDS.projectDoc}`);

    // The run is done, ran on the journal's to-do, and logged two decisions.
    const run = agentRuns.rows.get(DEMO_IDS.run);
    const runTodo = allBlocks(journal).find(
      block =>
        block.text?.toString() ===
        'Compare onboarding patterns in three hiking apps'
    );
    expect(run).toMatchObject({
      status: 'done',
      targetKind: 'block',
      docId: DEMO_IDS.journalDoc,
      blockId: runTodo?.id,
    });
    expect(run?.startedAt).toBeLessThan(NOW);
    expect(logs.get(DEMO_IDS.run)?.match(/^Decision:/gm)).toHaveLength(2);
  });

  test('links the notes into one cluster, with no note left alone', async () => {
    const { target, docCollection } = setup();
    await seed(target);
    const ids = docCollection.meta.docMetas.map(meta => meta.id);
    const edges = new Map<string, Set<string>>(ids.map(id => [id, new Set()]));
    for (const id of ids) {
      for (const link of links(storeOf(docCollection, id))) {
        if (!link.startsWith('doc:')) continue;
        const other = link.slice(4);
        expect(ids).toContain(other);
        edges.get(id)!.add(other);
        edges.get(other)!.add(id);
      }
    }
    // Every note is reachable from the project note.
    const seen = new Set([DEMO_IDS.projectDoc as string]);
    const queue = [DEMO_IDS.projectDoc as string];
    while (queue.length) {
      for (const next of edges.get(queue.pop()!)!) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect([...seen].sort()).toEqual([...ids].sort());
    const linkCount =
      [...edges.values()].reduce((n, set) => n + set.size, 0) / 2;
    expect(linkCount).toBeGreaterThanOrEqual(20);
  });

  test('saves four agents, and each run belongs to one of them', async () => {
    const { target, agents, agentRuns } = setup();
    await seed(target);
    expect([...agents.rows.values()].map(agent => agent.name)).toEqual([
      'Research',
      'Weekly review',
      'Tidy to-dos',
      'Explain this',
    ]);
    for (const run of agentRuns.rows.values()) {
      expect(agents.rows.get(run.agentId as string)?.name).toBe(run.agentName);
    }
  });

  test('plans the project: work in progress, and a date range for each planned task', async () => {
    const { target, docCollection } = setup();
    await seed(target);
    const tasks = docCollection.meta.docMetas
      .flatMap(meta => allBlocks(storeOf(docCollection, meta.id)))
      .filter(
        block =>
          block.flavour === 'notesgraph:list' &&
          (block.props as { type?: string }).type === 'todo' &&
          block.text
      )
      .map(block => {
        const yText = block.text!.yText;
        const stamp = (
          keyword: 'SCHEDULED' | 'DEADLINE' | 'STARTED' | 'CLOSED'
        ) => findOrgTimestampIn(yText, keyword)?.epochMs;
        const first = block.text!.toDelta()[0] as {
          attributes?: { orgStatus?: string };
        };
        const checked = !!(block.props as { checked?: boolean }).checked;
        return {
          title: block.text!.toString().trim(),
          statusText: first?.attributes?.orgStatus ?? (checked ? '[X]' : '[ ]'),
          scheduled: stamp('SCHEDULED'),
          deadline: stamp('DEADLINE'),
          started: stamp('STARTED'),
          closed: stamp('CLOSED'),
        };
      });

    // The board's In Progress lane has cards, and each began before today.
    const underWay = tasks.filter(task => task.statusText === '[-]');
    expect(underWay.length).toBeGreaterThanOrEqual(3);
    for (const task of underWay) {
      expect(task.started, task.title).toBeLessThan(NOW);
      expect(task.deadline, task.title).toBeGreaterThan(NOW);
    }

    // A planned task's Gantt bar spans more than a day, start before end.
    const planned = tasks.filter(task => task.scheduled !== undefined);
    expect(planned.length).toBeGreaterThanOrEqual(12);
    for (const task of planned) {
      const { start, end } = taskTimeline(task, NOW);
      expect(end! - start!, task.title).toBeGreaterThanOrEqual(
        24 * 60 * 60 * 1000
      );
      // Only finished work is closed, and it closed in the past.
      expect(task.closed !== undefined, task.title).toBe(
        task.statusText === '[X]'
      );
      if (task.closed !== undefined) expect(task.closed).toBeLessThan(NOW);
    }
  });

  test('uses invented content only', async () => {
    const { target, docCollection } = setup();
    await seed(target);
    const text = docCollection.meta.docMetas
      .map(meta => meta.id)
      .flatMap(id => allBlocks(storeOf(docCollection, id)))
      .map(block => block.text?.toString() ?? '')
      .join('\n');
    expect(text).not.toMatch(/\S+@\S+\.\S+/); // no email addresses
    expect(text).toContain('Atlas');
  });

  test('running it again adds nothing', async () => {
    const {
      target,
      docCollection,
      docProperties,
      projects,
      agents,
      agentRuns,
      logs,
    } = setup();
    const snapshot = () => ({
      docs: docCollection.meta.docMetas.map(meta => meta.id).sort(),
      blocks: Object.fromEntries(
        docCollection.meta.docMetas.map(meta => [
          meta.id,
          allBlocks(storeOf(docCollection, meta.id)).length,
        ])
      ),
      tags: docCollection.meta.properties.tags?.options.map(tag => tag.id),
      docProperties: [...docProperties.rows.keys()],
      projects: [...projects.rows.values()],
      agents: [...agents.rows.values()],
      runs: [...agentRuns.rows.values()],
      logs: [...logs.entries()],
    });

    await seed(target);
    const once = snapshot();
    await seed(target);
    expect(snapshot()).toEqual(once);
  });

  test('writes a new doc that something loaded as soon as it was made', async () => {
    // As the app does: a listener on new docs may load one before seeding
    // writes it.
    const { target, docCollection } = setup();
    const createDoc = docCollection.createDoc.bind(docCollection);
    docCollection.createDoc = (id?: string) => {
      const doc = createDoc(id);
      doc.getStore({ extensions }).load();
      return doc;
    };

    await seed(target);

    expect(todos(storeOf(docCollection, DEMO_IDS.journalDoc))).toHaveLength(3);
  });

  test('puts back a demo note that was removed and leaves the rest alone', async () => {
    const { target, docCollection } = setup();
    await seed(target);
    const project = storeOf(docCollection, DEMO_IDS.projectDoc);
    const blocksBefore = allBlocks(project).length;
    docCollection.removeDoc(DEMO_IDS.researchDoc);

    await seed(target);

    expect(docCollection.meta.getDocMeta(DEMO_IDS.researchDoc)?.title).toBe(
      'Onboarding patterns research (2026-12-25)'
    );
    expect(allBlocks(storeOf(docCollection, DEMO_IDS.projectDoc))).toHaveLength(
      blocksBefore
    );
  });
});
