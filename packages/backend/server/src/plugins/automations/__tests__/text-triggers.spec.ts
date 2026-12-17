import test from 'ava';
import * as Y from 'yjs';

import { findMatches, noteTexts, TextTriggerWatcher } from '../text-triggers';
import type { TextTrigger } from '../triggers';

/** Text added to a note that matches an expression starts a run. */

const YOUTUBE: TextTrigger = {
  type: 'text',
  pattern:
    'https?://(?:www\\.)?youtu(?:\\.be/|be\\.com/watch\\?v=)([\\w-]{6,})',
};

type Block = { text?: string; link?: string; url?: string };

/** A note of blocks, as the editor stores them. */
function note(blocks: Record<string, Block>): Uint8Array {
  const doc = new Y.Doc();
  const map = doc.getMap<Y.Map<unknown>>('blocks');
  for (const [id, spec] of Object.entries(blocks)) {
    const block = new Y.Map<unknown>();
    map.set(id, block);
    block.set('sys:id', id);
    if (spec.text !== undefined) {
      const text = new Y.Text();
      block.set('prop:text', text);
      text.insert(0, spec.text, spec.link ? { link: spec.link } : undefined);
    }
    if (spec.url) block.set('prop:url', spec.url);
  }
  return Y.encodeStateAsUpdate(doc);
}

test('a note is searched by its text, its links and its link blocks', t => {
  const texts = noteTexts(
    note({
      plain: { text: 'watch https://youtu.be/abcdef1 later' },
      titled: { text: 'A talk', link: 'https://youtu.be/abcdef2' },
      card: { url: 'https://www.youtube.com/watch?v=abcdef3' },
      empty: { text: '  ' },
    })
  );
  t.deepEqual(
    Object.fromEntries(texts.map(found => [found.blockId, found.text])),
    {
      plain: 'watch https://youtu.be/abcdef1 later',
      titled: 'A talk\nhttps://youtu.be/abcdef2',
      card: 'https://www.youtube.com/watch?v=abcdef3',
    }
  );
});

test('every match comes with its block and its groups', t => {
  const found = findMatches(
    [
      {
        blockId: 'a',
        text: 'https://youtu.be/abcdef1 and https://youtu.be/abcdef2',
      },
      { blockId: 'b', text: 'nothing here' },
    ],
    YOUTUBE
  );
  t.deepEqual(
    found.map(({ blockId, match, groups }) => ({ blockId, match, groups })),
    [
      { blockId: 'a', match: 'https://youtu.be/abcdef1', groups: ['abcdef1'] },
      { blockId: 'a', match: 'https://youtu.be/abcdef2', groups: ['abcdef2'] },
    ]
  );
  t.deepEqual(
    findMatches([{ blockId: 'a', text: 'TODO call' }], {
      pattern: 'todo',
      flags: 'i',
    }).map(found => found.match),
    ['TODO']
  );
});

test('an expression that never finishes is cut off', t => {
  t.throws(() =>
    findMatches([{ blockId: 'a', text: `${'a'.repeat(40)}!` }], {
      pattern: '^(a+)+$',
    })
  );
});

/** A watcher over one note, whose waits the test ends by hand. */
function watching(
  trigger: TextTrigger,
  { history = null as Uint8Array | null, enabled = true } = {}
) {
  const automation = {
    id: 'auto',
    workspaceId: 'ws',
    enabled,
    triggers: [trigger],
  };
  const state = { current: note({}), history, ran: new Set<string>() };
  const started: { trigger: any; input: any }[] = [];
  const models = {
    automation: {
      listWithTextTriggers: async () =>
        automation.enabled ? [automation] : [],
      get: async () => automation,
      hasTextRun: async (_id: string, docId: string, match: string) =>
        state.ran.has(`${docId}\n${match}`),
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
      state.ran.add(`${trigger.docId}\n${trigger.match}`);
    },
  };
  const waits: { ms: number; end: () => void }[] = [];
  class Watcher extends TextTriggerWatcher {
    protected override historyWaitMs = 0;
    protected override later(ms: number, fn: () => void) {
      waits.push({ ms, end: fn });
      return () => {};
    }
  }
  const watcher = new Watcher(
    models as any,
    storage as any,
    automations as any
  );
  /** The note changes to these blocks, as a saved snapshot. */
  const change = async (blocks: Record<string, Block>) => {
    state.current = note(blocks);
    await watcher.onSnapshot({
      workspaceId: 'ws',
      docId: 'doc',
      blob: Buffer.from(state.current),
    });
  };
  /** End every wait going, and let what follows finish. */
  const settle = async () => {
    for (const wait of waits.splice(0)) wait.end();
    await new Promise(resolve => setTimeout(resolve, 10));
  };
  return { automation, state, started, waits, change, settle };
}

test('a link added to a note starts a run once it has settled', async t => {
  const { started, waits, change, settle } = watching(YOUTUBE);

  await change({ a: { text: 'see https://youtu.be/abcdef1' } });
  t.deepEqual(
    waits.map(wait => wait.ms),
    [3000]
  );
  t.is(started.length, 0);

  await settle();
  t.deepEqual(started, [
    {
      trigger: {
        type: 'text',
        docId: 'doc',
        blockId: 'a',
        match: 'https://youtu.be/abcdef1',
      },
      input: {
        trigger: 'text',
        pattern: YOUTUBE.pattern,
        docId: 'doc',
        blockId: 'a',
        blockIds: ['a'],
        text: 'see https://youtu.be/abcdef1',
        match: 'https://youtu.be/abcdef1',
        groups: ['abcdef1'],
      },
    },
  ]);
});

test("the wait is the trigger's own, and a match taken out again starts nothing", async t => {
  const { started, waits, change, settle } = watching({
    ...YOUTUBE,
    settleSeconds: 180,
  });

  await change({ a: { text: 'https://youtu.be/abcdef1' } });
  t.deepEqual(
    waits.map(wait => wait.ms),
    [180_000]
  );
  await change({ a: { text: 'changed my mind' } });
  await settle();

  t.is(started.length, 0);
});

test('what is typed on the way to a match starts nothing', async t => {
  const { started, change, settle } = watching({
    type: 'text',
    pattern: '#\\w+',
  });

  await change({ a: { text: '#ur' } });
  await change({ a: { text: '#urgent' } });
  await settle();

  // "#ur" was typed over before its wait ended.
  t.deepEqual(
    started.map(run => run.trigger.match),
    ['#urgent']
  );
});

test('other edits to the note do not start the match again', async t => {
  const { started, waits, change, settle } = watching(YOUTUBE);

  await change({ a: { text: 'https://youtu.be/abcdef1' } });
  // Still waiting: another change does not start a second wait.
  await change({
    a: { text: 'https://youtu.be/abcdef1' },
    b: { text: 'more' },
  });
  t.is(waits.length, 1);
  await settle();
  await change({
    a: { text: 'https://youtu.be/abcdef1' },
    b: { text: 'more and more' },
  });
  await settle();

  t.is(started.length, 1);
});

test('what an old note already held is not new', async t => {
  const { started, change, settle } = watching(YOUTUBE, {
    history: note({ a: { text: 'https://youtu.be/oldold1' } }),
  });

  await change({
    a: { text: 'https://youtu.be/oldold1' },
    b: { text: 'https://youtu.be/newnew1' },
  });
  await settle();

  t.deepEqual(
    started.map(run => run.trigger.match),
    ['https://youtu.be/newnew1']
  );
});

test('a match that had its run is not run again after a restart', async t => {
  const { state, started, change, settle } = watching(YOUTUBE);
  // Nothing is remembered and the note has no kept version, as after a
  // restart; the run on record is what says it was done.
  state.ran.add('doc\nhttps://youtu.be/abcdef1');

  await change({ a: { text: 'https://youtu.be/abcdef1' } });
  await settle();

  t.is(started.length, 0);
});

test('a trigger for one note leaves the others alone', async t => {
  const { started, waits, change, settle } = watching({
    ...YOUTUBE,
    docId: 'another',
  });

  await change({ a: { text: 'https://youtu.be/abcdef1' } });
  await settle();

  t.is(waits.length, 0);
  t.is(started.length, 0);
});

test('an automation turned off while a match waits starts nothing', async t => {
  const { automation, started, change, settle } = watching(YOUTUBE);

  await change({ a: { text: 'https://youtu.be/abcdef1' } });
  automation.enabled = false;
  await settle();

  t.is(started.length, 0);
});
