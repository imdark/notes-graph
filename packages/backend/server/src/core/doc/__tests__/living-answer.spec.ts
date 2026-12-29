import test from 'ava';
import * as Y from 'yjs';

import { createDocWithMarkdown, parseYDocToMarkdown } from '../../../native';
import { appendLinkedDocReference } from '../blocksuite-headless';
import {
  type ClaimEdit,
  dropDeadCitations,
  editClaims,
  livingAnswerState,
  livingAnswerStateUpdate,
  readLivingAnswer,
} from '../living-answer';

const QUESTION = 'What do I owe Flora? #living-answer';

const note = (markdown: string) =>
  new Uint8Array(createDocWithMarkdown('Flora', markdown, 'd1'));

const apply = (binary: Uint8Array, update: Uint8Array | null) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  if (update) Y.applyUpdate(doc, update);
  return Y.encodeStateAsUpdate(doc);
};

const edit = (binary: Uint8Array, edits: ClaimEdit[]) =>
  apply(binary, editClaims(binary, edits).update);

const append = (text: string, ...cites: string[]): ClaimEdit => ({
  op: 'append',
  text,
  cites,
});

const claims = (binary: Uint8Array) => readLivingAnswer(binary)!.claims;

/** Each top-level block's text, in order. */
const lines = (binary: Uint8Array) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  const found = [...blocks.values()].find(
    b => b.get('sys:flavour') === 'notesgraph:note'
  )!;
  return (found.get('sys:children') as Y.Array<string>)
    .toArray()
    .map(id => String(blocks.get(id)!.get('prop:text') ?? '').trim());
};

test('only a note whose first line is a tagged question is a living answer', t => {
  t.is(readLivingAnswer(note(QUESTION))?.question, 'What do I owe Flora?');
  t.is(readLivingAnswer(note('What do I owe Flora?')), null);
  t.is(readLivingAnswer(note('Owed to Flora #living-answer')), null);
  t.is(readLivingAnswer(note('Why? #living-answers')), null);
  t.is(readLivingAnswer(note(`Some notes\n\n${QUESTION}`)), null);
});

test('the first claims go under an Answer heading, with real links to their notes', t => {
  const bin = edit(note(`${QUESTION}\n\n## My notes\n\nKeep this`), [
    append('Send the contract.', 'n1'),
    append('Return the drill.', 'n2', 'n3'),
  ]);
  t.deepEqual(lines(bin), [
    QUESTION,
    'Answer',
    'Send the contract.',
    'Return the drill.',
    'My notes',
    'Keep this',
  ]);
  t.deepEqual(
    claims(bin).map(({ text, cites }) => ({ text, cites })),
    [
      { text: 'Send the contract.', cites: ['n1'] },
      { text: 'Return the drill.', cites: ['n2', 'n3'] },
    ]
  );
  const { markdown } = parseYDocToMarkdown(Buffer.from(bin), 'd1', false, '/w');
  t.regex(markdown, /Send the contract\..*\/w\/n1/);
});

test('an edit touches its own claim and no other block', t => {
  const bin = edit(note(QUESTION), [append('A.', 'n1'), append('B.', 'n2')]);
  const [a, b] = claims(bin);
  const next = edit(bin, [
    {
      op: 'replace',
      blockId: a.blockId,
      was: 'A.',
      text: 'A2.',
      cites: ['n3'],
    },
    append('C.', 'n1'),
  ]);
  t.deepEqual(claims(next)[0], { ...a, text: 'A2.', cites: ['n3'] });
  t.deepEqual(claims(next)[1], b);
  t.is(claims(next)[2].text, 'C.');
});

test('a claim someone changed since it was read is left as they wrote it', t => {
  const bin = edit(note(QUESTION), [append('Mine.', 'n1')]);
  const { blockId } = claims(bin)[0];
  const { update, applied } = editClaims(bin, [
    { op: 'remove', blockId, was: 'As it was read.' },
  ]);
  t.is(update, null);
  t.is(applied.remove, 0);
});

test('a claim the answer already has is not added again', t => {
  const bin = edit(note(QUESTION), [append('A.', 'n1')]);
  t.is(editClaims(bin, [append('a.', 'n1')]).update, null);
});

test("a person's own lines under Answer are not claims and stay", t => {
  const bin = edit(note(`${QUESTION}\n\n## Answer\n\n- my own bullet`), [
    append('A.', 'n1'),
  ]);
  t.deepEqual(
    claims(bin).map(c => c.text),
    ['A.']
  );
  const gone = apply(bin, dropDeadCitations(bin, () => false).update);
  t.deepEqual(lines(gone), [QUESTION, 'Answer', 'my own bullet']);
});

test('a claim goes when every note it cites is deleted', t => {
  const bin = edit(note(QUESTION), [
    append('Only n1.', 'n1'),
    append('Both.', 'n1', 'n2'),
    append('Only n2.', 'n2'),
  ]);
  const { update, removed } = dropDeadCitations(bin, id => id !== 'n1');
  t.is(removed, 1);
  t.deepEqual(
    claims(apply(bin, update)).map(({ text, cites }) => ({ text, cites })),
    [
      { text: 'Both.', cites: ['n2'] },
      { text: 'Only n2.', cites: ['n2'] },
    ]
  );
});

test('nothing changes while every cited note is there', t => {
  const bin = edit(note(QUESTION), [append('A.', 'n1')]);
  t.is(dropDeadCitations(bin, () => true).update, null);
});

test('a link outside the Answer section is not a citation', t => {
  const bin = note(QUESTION);
  const linked = apply(bin, appendLinkedDocReference(bin, 'd1', 'n1'));
  t.deepEqual(claims(linked), []);
  t.is(dropDeadCitations(linked, () => false).update, null);
});

test('the refresh state is kept on the doc, beside its other properties', t => {
  const table = new Y.Doc();
  table.getMap('d1').set('journal', '2026-12-28');
  const props = Y.encodeStateAsUpdate(table);
  t.is(livingAnswerState(props, 'd1'), null);
  const state = { inputHash: 'h', failures: 1 };
  const next = apply(props, livingAnswerStateUpdate(props, 'd1', state));
  t.deepEqual(livingAnswerState(next, 'd1'), state);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, next);
  t.is(doc.getMap('d1').get('journal'), '2026-12-28');
});
