/**
 * @vitest-environment happy-dom
 */
import 'fake-indexeddb/auto';

import { describe, expect, test } from 'vitest';

import { dot, VectorStore } from './vector-store';

let workspaces = 0;
const newStore = () => new VectorStore(`vector-store-spec-${++workspaces}`);

describe('VectorStore', () => {
  test('refuses to compare vectors of different lengths', () => {
    expect(() => dot([1, 0], [1, 0, 0])).toThrow(/2 and 3/);
    expect(dot([0.6, 0.8], [0.6, 0.8])).toBeCloseTo(1, 5);
  });

  test('search leaves out chunks whose vectors are another length', async () => {
    const store = newStore();
    await store.upsertDoc('current', 1, 'model-a', [
      { text: 'current', embedding: [0.6, 0.8] },
    ]);
    // Left by a model with longer vectors; its first two numbers alone
    // would score higher than the real match.
    await store.upsertDoc('stale', 1, 'model-b', [
      { text: 'stale', embedding: [1, 0, 0] },
    ]);

    const results = await store.search([1, 0], 5);

    expect(results.map(r => r.docId)).toEqual(['current']);
  });

  test('a doc is up to date only for the version and model it was embedded with', async () => {
    const store = newStore();
    await store.upsertDoc('doc', 7, 'model-a', [
      { text: 'text', embedding: [1, 0] },
    ]);

    expect(await store.isUpToDate('doc', 7, 'model-a')).toBe(true);
    expect(await store.isUpToDate('doc', 8, 'model-a')).toBe(false);
    expect(await store.isUpToDate('doc', 7, 'model-b')).toBe(false);
    expect(await store.isUpToDate('missing', 7, 'model-a')).toBe(false);
  });
});
