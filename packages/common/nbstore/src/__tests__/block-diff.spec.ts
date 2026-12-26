import { describe, expect, test } from 'vitest';

import { IndexerDocument } from '../storage';
import { blockFingerprint, planBlockWrites } from '../sync/indexer/block-diff';

const block = (id: string, content: string, extra = {}) =>
  IndexerDocument.from<'block'>(`doc1:${id}`, {
    docId: 'doc1',
    blockId: id,
    content,
    ...extra,
  });

describe('blockFingerprint', () => {
  test('follows every field but the fingerprint itself', () => {
    const a = block('b1', 'milk');
    expect(blockFingerprint(block('b1', 'milk'))).toBe(blockFingerprint(a));
    expect(blockFingerprint(block('b1', 'eggs'))).not.toBe(blockFingerprint(a));
    expect(
      blockFingerprint(block('b1', 'milk', { todoStatus: 'done' }))
    ).not.toBe(blockFingerprint(a));

    const stamped = block('b1', 'milk', { fingerprint: 'old' });
    expect(blockFingerprint(stamped)).toBe(blockFingerprint(a));
  });
});

describe('planBlockWrites', () => {
  test('with nothing to compare against, every block is written', () => {
    const plan = planBlockWrites(new Map(), [
      block('b1', 'a'),
      block('b2', 'b'),
    ]);
    expect(plan.write.map(b => b.id)).toEqual(['doc1:b1', 'doc1:b2']);
    expect(plan.remove).toEqual([]);
    expect(plan.all.every(b => b.get('fingerprint'))).toBe(true);
  });

  test('writes the new and changed blocks and removes the gone ones', () => {
    const first = planBlockWrites(new Map(), [
      block('b1', 'same'),
      block('b2', 'before'),
      block('b3', 'gone'),
    ]);
    const plan = planBlockWrites(first.fingerprints, [
      block('b1', 'same'),
      block('b2', 'after'),
      block('b4', 'new'),
    ]);
    expect(plan.write.map(b => b.id)).toEqual(['doc1:b2', 'doc1:b4']);
    expect(plan.remove).toEqual(['doc1:b3']);
    expect([...plan.fingerprints.keys()]).toEqual([
      'doc1:b1',
      'doc1:b2',
      'doc1:b4',
    ]);
    expect(plan.all.find(b => b.id === 'doc1:b1')?.get('fingerprint')).toBe(
      first.fingerprints.get('doc1:b1')
    );
  });

  test('a block stored before fingerprints is written again', () => {
    const plan = planBlockWrites(new Map([['doc1:b1', '']]), [
      block('b1', 'x'),
    ]);
    expect(plan.write).toHaveLength(1);
  });

  test('a repeated id keeps the later block', () => {
    const plan = planBlockWrites(new Map(), [
      block('b1', 'first'),
      block('b1', 'second'),
    ]);
    expect(plan.all).toHaveLength(1);
    expect(plan.all[0].get('content')).toBe('second');
  });
});
