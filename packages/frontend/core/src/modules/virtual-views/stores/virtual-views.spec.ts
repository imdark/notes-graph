/**
 * @vitest-environment happy-dom
 */
import { createORMClient, Framework, YjsDBAdapter } from '@notesgraph/infra';
import { beforeEach, describe, expect, test } from 'vitest';
import { Doc as YDoc } from 'yjs';

import { WorkspaceDBService } from '../../db';
import { NotesGraph_WORKSPACE_DB_SCHEMA } from '../../db/schema';
import { VirtualViewsStore } from './virtual-views';

// The app's own tables, not a stand-in: they refuse writes a mock accepts.
const DBClient = createORMClient(NotesGraph_WORKSPACE_DB_SCHEMA);

function setup() {
  const docs = new Map<string, YDoc>();
  const db = new DBClient(
    new YjsDBAdapter(NotesGraph_WORKSPACE_DB_SCHEMA, {
      getDoc: guid => {
        const doc = docs.get(guid) ?? new YDoc({ guid });
        docs.set(guid, doc);
        return doc;
      },
    })
  );
  const framework = new Framework();
  framework
    .service(WorkspaceDBService, { db } as unknown as WorkspaceDBService)
    .store(VirtualViewsStore, [WorkspaceDBService]);
  return framework.provider().get(VirtualViewsStore);
}

const chat = (externalId: string, snippet: string, publishedAt: number) => ({
  externalId,
  title: `Chat ${externalId}`,
  url: `https://example.com/${externalId}`,
  snippet,
  publishedAt,
});

describe('VirtualViewsStore.replaceItems', () => {
  let store: VirtualViewsStore;

  beforeEach(() => {
    store = setup();
  });

  test('a second read with a changed item updates that item', () => {
    store.replaceItems('v', [chat('a', 'hello', 1), chat('b', 'hi', 1)]);
    store.replaceItems('v', [chat('a', 'a newer line', 2), chat('b', 'hi', 1)]);

    const items = store.listItems('v');
    expect(items).toHaveLength(2);
    expect(items.find(item => item.id === 'v:a')).toMatchObject({
      viewId: 'v',
      externalId: 'a',
      snippet: 'a newer line',
      publishedAt: 2,
    });
    expect(items.find(item => item.id === 'v:b')?.snippet).toBe('hi');
  });

  test('an item missing from the next read is removed, a new one added', () => {
    store.replaceItems('v', [chat('a', 'hello', 1), chat('b', 'hi', 1)]);
    store.replaceItems('w', [chat('b', 'another view', 1)]);
    store.replaceItems('v', [chat('a', 'hello', 1), chat('c', 'hey', 1)]);

    expect(
      store
        .listItems('v')
        .map(item => item.id)
        .sort()
    ).toEqual(['v:a', 'v:c']);
    expect(store.listItems('w')).toHaveLength(1);
  });
});
