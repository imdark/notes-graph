import test from 'ava';
import * as Y from 'yjs';

import { docRevision } from '../revision';

function textDoc(text: string) {
  const doc = new Y.Doc();
  doc.getText('t').insert(0, text);
  return doc;
}

test('the same state encoded two ways has one revision', t => {
  const doc = textDoc('hello');
  const first = Y.encodeStateAsUpdate(doc);
  const before = Y.encodeStateVector(doc);
  doc.getText('t').insert(5, ' world');
  const second = Y.encodeStateAsUpdate(doc, before);

  const merged = Y.mergeUpdates([first, second]);
  const whole = Y.encodeStateAsUpdate(doc);

  t.notDeepEqual(merged, whole);
  t.is(docRevision(merged), docRevision(whole));
});

test('an insert or a delete makes a new revision', t => {
  const doc = textDoc('hello');
  const start = docRevision(Y.encodeStateAsUpdate(doc));

  doc.getText('t').insert(5, '!');
  const inserted = docRevision(Y.encodeStateAsUpdate(doc));
  t.not(inserted, start);

  // A delete moves no clock, so the state vector alone would miss it.
  doc.getText('t').delete(0, 1);
  const deleted = docRevision(Y.encodeStateAsUpdate(doc));
  t.not(deleted, inserted);
});
