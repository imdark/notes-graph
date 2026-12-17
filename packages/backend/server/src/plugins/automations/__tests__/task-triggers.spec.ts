import test from 'ava';
import * as Y from 'yjs';

import { noteTasks } from '../task-triggers';
import { TextTriggerWatcher } from '../text-triggers';
import { parseTriggers, type TaskTrigger, TriggerError } from '../triggers';

/** A task added to a note starts a run. */

type Block = {
  text: string;
  /** A checkbox item; ticked when `checked`. */
  checkbox?: boolean;
  checked?: boolean;
  /** A status chip in front of the text. */
  chip?: string;
};

/** A note of list blocks, as the editor stores them. */
function note(blocks: Record<string, Block>): Uint8Array {
  const doc = new Y.Doc();
  const map = doc.getMap<Y.Map<unknown>>('blocks');
  for (const [id, spec] of Object.entries(blocks)) {
    const block = new Y.Map<unknown>();
    const text = new Y.Text();
    map.set(id, block);
    block.set('sys:id', id);
    block.set('sys:flavour', 'notesgraph:list');
    block.set('prop:type', spec.checkbox ? 'todo' : 'bulleted');
    block.set('prop:checked', !!spec.checked);
    block.set('prop:text', text);
    text.insert(0, spec.text);
    if (spec.chip) {
      text.insert(0, ' ');
      text.insert(0, ' ', { orgStatus: spec.chip });
    }
  }
  return Y.encodeStateAsUpdate(doc);
}

test('the open tasks of a note are its unticked checkboxes and to-dos that say something', t => {
  const tasks = noteTasks(
    note({
      box: { text: 'cache the weather', checkbox: true },
      chip: { text: 'gate the tests', chip: '[ ]' },
      typed: { text: 'TODO write the script' },
      ticked: { text: 'done already', checkbox: true, checked: true },
      going: { text: 'someone has it', chip: '[-]' },
      blank: { text: '  ', checkbox: true },
      prose: { text: 'just a line' },
    })
  );
  t.deepEqual(
    Object.fromEntries(tasks.map(task => [task.blockId, task.text])),
    {
      box: 'cache the weather',
      chip: 'gate the tests',
      typed: 'write the script',
    }
  );
});

test('a task trigger names its note, and may name its wait', t => {
  t.deepEqual(
    parseTriggers([
      { type: 'task', docId: ' d1 ' },
      { type: 'task', docId: 'd1', settleSeconds: '120', extra: 1 },
    ]),
    [
      { type: 'task', docId: 'd1' },
      { type: 'task', docId: 'd1', settleSeconds: 120 },
    ]
  );
  const refused = (trigger: object) =>
    t.throws(() => parseTriggers([{ type: 'task', ...trigger }]), {
      instanceOf: TriggerError,
    })?.message;
  // Every checkbox in the workspace would start a run.
  t.regex(refused({})!, /needs the docId/);
  t.regex(refused({ docId: 'd1', settleSeconds: 0 })!, /the wait is from/);
});

/** A watcher over the note `doc`, whose waits the test ends by hand. */
function watching(
  trigger: TaskTrigger = { type: 'task', docId: 'doc' },
  { history = null as Uint8Array | null } = {}
) {
  const automation = {
    id: 'auto',
    workspaceId: 'ws',
    enabled: true,
    triggers: [trigger],
  };
  const state = { current: note({}), history, ran: new Set<string>() };
  const started: { trigger: any; input: any }[] = [];
  const models = {
    automation: {
      listWithNoteTriggers: async () => [automation],
      get: async () => automation,
      hasTaskRun: async (_id: string, docId: string, blockId: string) =>
        state.ran.has(`${docId}\n${blockId}`),
    },
    history: {
      getLatest: async () => (state.history ? { timestamp: 1 } : null),
      get: async () => (state.history ? { blob: state.history } : null),
    },
  };
  const storage = { getDoc: async () => ({ bin: state.current }) };
  const automations = {
    start: async (_automation: unknown, trigger: any, input: unknown) => {
      started.push({ trigger, input });
      state.ran.add(`${trigger.docId}\n${trigger.blockId}`);
    },
  };
  let waits: { ms: number; end: () => void; cancelled: boolean }[] = [];
  class Watcher extends TextTriggerWatcher {
    protected override historyWaitMs = 0;
    protected override later(ms: number, fn: () => void) {
      const wait = { ms, end: fn, cancelled: false };
      waits.push(wait);
      return () => {
        wait.cancelled = true;
      };
    }
  }
  const watcher = new Watcher(
    models as any,
    storage as any,
    automations as any
  );
  /** The note changes to these blocks; `saved` false when the change is not yet looked at. */
  const change = async (
    blocks: Record<string, Block>,
    { docId = 'doc', looked = true } = {}
  ) => {
    state.current = note(blocks);
    if (!looked) return;
    await watcher.onSnapshot({
      workspaceId: 'ws',
      docId,
      blob: Buffer.from(state.current),
    });
  };
  const going = () => waits.filter(wait => !wait.cancelled);
  /** End every wait going, and let what follows finish. */
  const settle = async () => {
    const ending = going();
    waits = [];
    for (const wait of ending) wait.end();
    await new Promise(resolve => setTimeout(resolve, 10));
  };
  return { automation, state, started, going, change, settle };
}

test('a task added to the note starts a run once it has settled', async t => {
  const { started, going, change, settle } = watching();

  await change({ a: { text: 'cache the weather', checkbox: true } });
  t.deepEqual(
    going().map(wait => wait.ms),
    [30_000]
  );
  t.is(started.length, 0);

  await settle();
  t.deepEqual(started, [
    {
      trigger: { type: 'task', docId: 'doc', blockId: 'a' },
      input: {
        trigger: 'task',
        docId: 'doc',
        blockId: 'a',
        blockIds: ['a'],
        text: 'cache the weather',
      },
    },
  ]);
});

test('a task still being written waits until its words stop changing', async t => {
  const { started, going, change, settle } = watching({
    type: 'task',
    docId: 'doc',
    settleSeconds: 5,
  });

  await change({ a: { text: 'cache', checkbox: true } });
  await change({ a: { text: 'cache the weather', checkbox: true } });
  // The first wait was called off; one is going, for the new words.
  t.deepEqual(
    going().map(wait => wait.ms),
    [5000]
  );
  await settle();

  t.deepEqual(
    started.map(run => run.input.text),
    ['cache the weather']
  );
});

test('words changed by an edit not yet looked at make the task wait again', async t => {
  const { started, going, change, settle } = watching();

  await change({ a: { text: 'cache', checkbox: true } });
  await change(
    { a: { text: 'cache the weather', checkbox: true } },
    { looked: false }
  );
  await settle();
  t.is(started.length, 0);
  t.is(going().length, 1);

  await settle();
  t.deepEqual(
    started.map(run => run.input.text),
    ['cache the weather']
  );
});

test('a task ticked, deleted or taken while it waits starts nothing', async t => {
  for (const after of [
    { a: { text: 'cache the weather', checkbox: true, checked: true } },
    {},
    { a: { text: 'cache the weather', chip: '[-]' } },
  ] as Record<string, Block>[]) {
    const { started, change, settle } = watching();
    await change({ a: { text: 'cache the weather', checkbox: true } });
    await change(after);
    await settle();
    t.is(started.length, 0);
  }
});

test('a task starts one run, whatever happens to the note after', async t => {
  const { started, change, settle } = watching();

  await change({ a: { text: 'cache the weather', checkbox: true } });
  await settle();
  // Reworded, and the rest of the note edited.
  await change({
    a: { text: 'cache the weather for a day', checkbox: true },
    b: { text: 'a line' },
  });
  await settle();

  t.is(started.length, 1);
});

test('the tasks an old note already had are not new', async t => {
  const { started, change, settle } = watching(undefined, {
    history: note({ old: { text: 'from last week', checkbox: true } }),
  });

  await change({
    old: { text: 'from last week', checkbox: true },
    fresh: { text: 'from the retro', checkbox: true },
  });
  await settle();

  t.deepEqual(
    started.map(run => run.trigger.blockId),
    ['fresh']
  );
});

test('a task that had its run is not run again after a restart', async t => {
  const { state, started, change, settle } = watching();
  state.ran.add('doc\na');

  await change({ a: { text: 'cache the weather', checkbox: true } });
  await settle();

  t.is(started.length, 0);
});

test('tasks in other notes are left alone', async t => {
  const { started, going, change, settle } = watching();

  await change(
    { a: { text: 'cache the weather', checkbox: true } },
    { docId: 'elsewhere' }
  );
  await settle();

  t.is(going().length, 0);
  t.is(started.length, 0);
});
