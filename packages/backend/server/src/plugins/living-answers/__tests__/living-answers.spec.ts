import test from 'ava';
import * as Y from 'yjs';

import { NoCopilotProviderAvailable } from '../../../base';
import {
  editClaims,
  type LivingAnswerState,
  readLivingAnswer,
} from '../../../core/doc/living-answer';
import { createDocWithMarkdown } from '../../../native';
import {
  answerContent,
  answerInput,
  excerpt,
  parseAnswerReply,
  questionTerms,
} from '../answer';
import { LivingAnswerService } from '../service';

const QUESTION = 'What are my open commitments to Flora? #living-answer';

const apply = (binary: Uint8Array, update: Uint8Array) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  Y.applyUpdate(doc, update);
  return Y.encodeStateAsUpdate(doc);
};

const source = (docId: string, markdown: string, title = docId) => ({
  docId,
  title,
  markdown,
});

const claim = (blockId: string, text: string, ...cites: string[]) => ({
  blockId,
  text,
  cites,
});

const reply = (...edits: unknown[]) => ({ edits });
const op = (
  kind: string,
  target: string,
  text: string,
  note: string,
  quote: string
) => ({ op: kind, target, text, sources: [{ note, quote }] });

test('the words worth searching for leave out the question around them', t => {
  t.deepEqual(questionTerms("What are Flora's open commitments to me?"), [
    'flora',
    'open',
    'commitments',
  ]);
});

test('a long note is read around the lines that name the question', t => {
  const filler = Array.from({ length: 300 }, (_, i) => `line ${i} of the day`);
  filler[200] = 'Promised Flora the contract';
  const text = excerpt(filler.join('\n'), ['flora'], 600);
  t.true(text.length <= 620);
  t.regex(text, /line 199.*\nPromised Flora the contract\nline 201/);
  t.is(excerpt('short\nnote', ['flora'], 600), 'short\nnote');
});

test('the hash changes with the question and what is read, not the order', t => {
  const a = source('a', 'one');
  const b = source('b', 'two');
  const hash = answerInput('Q?', [], [a, b]).hash;
  t.is(answerInput('Q?', [], [b, a]).hash, hash);
  t.not(answerInput('Q2?', [], [a, b]).hash, hash);
  t.not(answerInput('Q?', [], [a, source('b', 'three')]).hash, hash);
});

test('claims and notes are listed by id, and secrets are blanked', t => {
  const token = 'ghp' + '_' + 'aB1cD2eF3g'.repeat(4).slice(0, 36);
  const claims = [claim('x', 'Send the contract.', 'b')];
  const input = answerInput('Q?', claims, [
    source('a', `token ${token}`),
    source('b', 'Promised the contract'),
  ]);
  const content = answerContent(input, claims, '2026-12-28');
  // The cited note is read first.
  t.regex(content, /\[C1\] Send the contract\. \(from N1\)/);
  t.regex(content, /Note \[N1\]: b\nPromised the contract/);
  t.false(content.includes(token));
});

const CLAIMS = [
  claim('c1', 'Send Flora the contract.', 'n1'),
  claim('c2', 'Lunch with Flora on Friday.', 'n1'),
];
const INPUT = answerInput('Q?', CLAIMS, [
  source('n1', '- [x] Send Flora the contract\n- lunch moved to Monday'),
  source('n2', 'I owe Flora 40 dollars'),
]);

test('an edit is kept when its quote is in the note it names', t => {
  const parsed = parseAnswerReply(
    reply(
      op('remove', 'C1', '', 'N1', '- [x] Send Flora the contract'),
      op('replace', 'C2', 'Lunch on Monday.', 'N1', 'lunch moved to Monday'),
      op('append', '', 'Pay Flora 40 dollars. [N2]', 'N2', 'I owe Flora 40')
    ),
    CLAIMS,
    INPUT
  );
  t.deepEqual(parsed, {
    unproven: 0,
    edits: [
      { op: 'remove', blockId: 'c1', was: CLAIMS[0].text },
      {
        op: 'replace',
        blockId: 'c2',
        was: CLAIMS[1].text,
        text: 'Lunch on Monday.',
        cites: ['n1'],
      },
      { op: 'append', text: 'Pay Flora 40 dollars.', cites: ['n2'] },
    ],
  });
});

test('an edit whose quote is not in its note is left out', t => {
  const parsed = parseAnswerReply(
    reply(
      op('append', '', 'Pay Flora 90.', 'N2', 'I owe Flora 90 dollars'),
      // In N2, not N1.
      op('append', '', 'Pay Flora 40.', 'N1', 'I owe Flora 40 dollars'),
      // Says only what the claim says: nothing against it.
      op('remove', 'C1', '', 'N1', 'Send Flora the contract')
    ),
    CLAIMS,
    INPUT
  );
  t.deepEqual(parsed, { edits: [], unproven: 3 });
});

test('one invalid entry discards the reply', t => {
  const good = op('append', '', 'Pay.', 'N2', 'I owe Flora 40 dollars');
  for (const bad of [
    null,
    op('rewrite', 'C1', 'x', 'N1', 'lunch moved'),
    op('remove', 'C9', '', 'N1', 'lunch moved'),
    op('append', '', 'x', 'N9', 'lunch moved'),
    op('append', '', ' ', 'N1', 'lunch moved'),
    { op: 'append', target: '', text: 'x' },
  ]) {
    t.true('invalid' in parseAnswerReply(reply(good, bad), CLAIMS, INPUT));
  }
  const twice = op('remove', 'C2', '', 'N1', 'lunch moved to Monday');
  t.true('invalid' in parseAnswerReply(reply(twice, twice), CLAIMS, INPUT));
  t.true('invalid' in parseAnswerReply({}, CLAIMS, INPUT));
});

/**
 * The service over notes kept in memory: "living" is the living answer,
 * every other one is found by any search. `answers` are the model's replies,
 * in turn; asking for more fails the test.
 */
function setup(notes: Record<string, string>, answers: unknown[]) {
  const texts = new Map(Object.entries(notes));
  const titles = new Map([...texts.keys()].map(id => [id, id]));
  const trash = new Set<string>();
  const unreadable = new Set<string>();
  const tagged = ['living'];
  const semantic: { error?: Error } = {};
  let living: Uint8Array = new Uint8Array(
    createDocWithMarkdown('Flora', QUESTION, 'living')
  );
  let state: LivingAnswerState | null = null;
  const prompts: string[] = [];
  const root = () => {
    const doc = new Y.Doc();
    const pages = new Y.Array<Y.Map<unknown>>();
    doc.getMap('meta').set('pages', pages);
    for (const id of ['living', ...texts.keys()]) {
      const page = new Y.Map<unknown>();
      pages.push([page]);
      page.set('id', id);
      page.set('title', titles.get(id) ?? id);
      if (trash.has(id)) page.set('trash', true);
    }
    return Y.encodeStateAsUpdate(doc);
  };
  const writer = {
    readDocBinary: async (_ws: string, id: string) =>
      id === 'living' ? living : null,
    editDoc: async (
      _ws: string,
      _id: string,
      edit: (bin: Uint8Array) => { update: Uint8Array | null }
    ) => {
      const result = edit(living);
      if (result.update) living = apply(living, result.update);
      return result;
    },
    livingAnswerState: async () => state,
    setLivingAnswerState: async (
      _ws: string,
      _id: string,
      next: LivingAnswerState
    ) => {
      state = next;
    },
  };
  const service = new LivingAnswerService(
    {
      getDoc: async () => ({ bin: root() }),
      getDocMarkdown: async (_ws: string, id: string) => ({
        title: titles.get(id) ?? id,
        markdown: texts.get(id) ?? '',
      }),
    } as any,
    writer as any,
    {
      user: () => ({
        workspace: () => ({
          docs: async (ids: { docId: string }[]) =>
            ids.filter(({ docId }) => !unreadable.has(docId)),
        }),
      }),
    } as any,
    {
      search: async () => ({
        nodes: tagged.map(id => ({
          fields: { docId: [id], tags: ['living-answer'] },
        })),
      }),
      searchDocsByKeyword: async () =>
        [...texts.keys()].map(docId => ({ docId })),
    } as any,
    {
      get: () => ({
        matchWorkspaceDocs: async () => {
          if (semantic.error) throw semantic.error;
          return [];
        },
        runStructured: async (_name: string, params: { content: string }) => {
          prompts.push(params.content);
          if (!answers.length) throw new Error('the model was asked again');
          return { value: answers.shift() };
        },
      }),
    } as any
  );
  return {
    refresh: () => service.refresh('ws', 'living', 'u1'),
    list: () => service.list('ws', 'u1'),
    claims: () =>
      readLivingAnswer(living)!.claims.map(({ text, cites }) => ({
        text,
        cites,
      })),
    seed: (text: string, ...cites: string[]) => {
      const { update } = editClaims(living, [{ op: 'append', text, cites }]);
      living = apply(living, update!);
    },
    texts,
    titles,
    trash,
    unreadable,
    tagged,
    semantic,
    prompts,
  };
}

const CONTRACT = op(
  'append',
  '',
  'Send Flora the contract.',
  'N1',
  'Promised Flora the contract'
);

test('answers with citations, then asks again only when a note changes', async t => {
  const s = setup({ journal: 'Promised Flora the contract' }, [
    reply(CONTRACT),
    reply(op('remove', 'C1', '', 'N1', 'Sent the contract, done')),
  ]);
  t.like(await s.refresh(), { status: 'answered', added: 1 });
  t.deepEqual(s.claims(), [
    { text: 'Send Flora the contract.', cites: ['journal'] },
  ]);

  t.is((await s.refresh()).status, 'unchanged');
  t.is(s.prompts.length, 1);

  s.texts.set(
    'journal',
    'Promised Flora the contract\nSent the contract, done'
  );
  t.like(await s.refresh(), { status: 'answered', removed: 1 });
  t.deepEqual(s.claims(), []);
});

test('a claim is taken out when its note is deleted, whatever the model says', async t => {
  const s = setup({ gone: 'Promised Flora the contract', other: 'Flora' }, [
    reply(),
  ]);
  s.seed('Send Flora the contract.', 'gone');
  s.seed('Call Flora.', 'other');
  s.trash.add('gone');
  t.like(await s.refresh(), { status: 'answered', retracted: 1 });
  t.deepEqual(s.claims(), [{ text: 'Call Flora.', cites: ['other'] }]);
  t.false(s.prompts[0].includes('contract'));
});

test('a claim citing a note this person may not read is left alone', async t => {
  const s = setup({ private: 'Secret plan', other: 'Flora' }, [reply()]);
  s.seed('Call Flora.', 'private');
  s.unreadable.add('private');
  t.is((await s.refresh()).retracted, 0);
  t.is(s.claims().length, 1);
  t.false(s.prompts[0].includes('Secret plan'));
});

test('a workspace list without the note itself deletes nothing', async t => {
  const s = setup({ n1: 'Flora' }, []);
  s.seed('Call Flora.', 'n1');
  s.trash.add('living');
  await t.throwsAsync(s.refresh());
  t.is(s.claims().length, 1);
});

test('an unusable reply changes nothing and is asked for three times at most', async t => {
  const bad = reply(CONTRACT, { op: 'rewrite' });
  const s = setup({ journal: 'Promised Flora the contract' }, [bad, bad, bad]);
  for (let i = 0; i < 3; i++) t.is((await s.refresh()).status, 'invalid');
  t.is((await s.refresh()).status, 'unchanged');
  t.deepEqual(s.claims(), []);
});

test('other living answers and agent conversations are not read', async t => {
  const s = setup(
    { journal: 'Flora', second: 'another answer', chat: 'agent talk' },
    [reply()]
  );
  s.tagged.push('second');
  s.titles.set('chat', '2026-12-28 PERSONAL-605 · 21041ec9');
  await s.refresh();
  t.regex(s.prompts[0], /Note \[N1\]: journal/);
  t.false(/another answer|agent talk/.test(s.prompts[0]));
});

test('a server with no embedding provider answers from keyword search', async t => {
  const s = setup({ journal: 'Promised Flora the contract' }, [
    reply(CONTRACT),
  ]);
  s.semantic.error = new NoCopilotProviderAvailable({ modelId: 'embedding' });
  t.like(await s.refresh(), { status: 'answered', added: 1 });
});

test('a semantic search that fails for now leaves the answer for later', async t => {
  const s = setup({ journal: 'Promised Flora the contract' }, []);
  s.semantic.error = new Error('timed out');
  await t.throwsAsync(s.refresh(), { message: 'timed out' });
  t.deepEqual(s.claims(), []);
});

test('two refreshes of one note at once ask the model once', async t => {
  const s = setup({ journal: 'Promised Flora the contract' }, [
    reply(CONTRACT),
  ]);
  const both = await Promise.all([s.refresh(), s.refresh()]);
  t.deepEqual(both.map(r => r.status).sort(), ['answered', 'busy']);
  t.is(s.claims().length, 1);
});

test('lists the living answers, leaving out a tagged note that is not one', async t => {
  const s = setup({ journal: 'x' }, []);
  s.tagged.push('journal');
  t.deepEqual(await s.list(), [
    {
      docId: 'living',
      title: 'living',
      question: 'What are my open commitments to Flora?',
    },
  ]);
});
