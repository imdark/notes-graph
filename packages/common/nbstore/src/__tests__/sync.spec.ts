import 'fake-indexeddb/auto';

import * as reader from '@notesgraph/reader';
import { NEVER } from 'rxjs';
import { afterEach, expect, test, vi } from 'vitest';
import { Doc as YDoc, encodeStateAsUpdate } from 'yjs';

import { DummyConnection } from '../connection';
import {
  IndexedDBBlobStorage,
  IndexedDBBlobSyncStorage,
  IndexedDBDocStorage,
  IndexedDBDocSyncStorage,
} from '../impls/idb';
import {
  type AggregateOptions,
  type AggregateResult,
  type CrawlResult,
  type DocClock,
  type DocClocks,
  type DocDiff,
  type DocIndexedClock,
  type DocRecord,
  type DocStorage,
  type DocUpdate,
  IndexerDocument,
  type IndexerSchema,
  IndexerStorageBase,
  IndexerSyncStorageBase,
  type Query,
  type SearchOptions,
  type SearchResult,
  SpaceStorage,
} from '../storage';
import { DummyDocStorage } from '../storage/dummy/doc';
import { Sync } from '../sync';
import { DocSyncPeer } from '../sync/doc/peer';
import { IndexerSyncImpl } from '../sync/indexer';
import { expectYjsEqual } from './utils';

afterEach(() => {
  vi.restoreAllMocks();
});

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class TestDocStorage implements DocStorage {
  readonly storageType = 'doc' as const;
  readonly connection = new DummyConnection();
  readonly isReadonly = false;
  private readonly subscribers = new Set<
    (update: DocRecord, origin?: string) => void
  >();

  constructor(
    readonly spaceId: string,
    private readonly timestamps: Map<string, Date>,
    private readonly crawlDocDataImpl: (
      docId: string
    ) => Promise<CrawlResult | null>
  ) {}

  async getDoc(_docId: string): Promise<DocRecord | null> {
    return null;
  }

  async getDocDiff(
    _docId: string,
    _state?: Uint8Array
  ): Promise<DocDiff | null> {
    return null;
  }

  async pushDocUpdate(update: DocUpdate, origin?: string): Promise<DocClock> {
    const timestamp = this.timestamps.get(update.docId) ?? new Date();
    const record = { ...update, timestamp };
    this.timestamps.set(update.docId, timestamp);
    for (const subscriber of this.subscribers) {
      subscriber(record, origin);
    }
    return { docId: update.docId, timestamp };
  }

  async getDocTimestamp(docId: string): Promise<DocClock | null> {
    const timestamp = this.timestamps.get(docId);
    return timestamp ? { docId, timestamp } : null;
  }

  async getDocTimestamps(): Promise<DocClocks> {
    return Object.fromEntries(this.timestamps);
  }

  async deleteDoc(docId: string): Promise<void> {
    this.timestamps.delete(docId);
  }

  subscribeDocUpdate(callback: (update: DocRecord, origin?: string) => void) {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  async crawlDocData(docId: string): Promise<CrawlResult | null> {
    return this.crawlDocDataImpl(docId);
  }
}

class PermissionDeniedRemoteDocStorage implements DocStorage {
  readonly storageType = 'doc' as const;
  readonly connection = new DummyConnection();
  readonly isReadonly = false;
  pushCount = 0;

  constructor(readonly spaceId: string) {}

  async getDoc(_docId: string): Promise<DocRecord | null> {
    return null;
  }

  async getDocDiff(
    _docId: string,
    _state?: Uint8Array
  ): Promise<DocDiff | null> {
    return null;
  }

  async pushDocUpdate(_update: DocUpdate): Promise<DocClock> {
    this.pushCount++;
    const error = new Error('No permission to update doc');
    error.name = 'DOC_ACTION_DENIED';
    throw error;
  }

  async getDocTimestamp(_docId: string): Promise<DocClock | null> {
    return null;
  }

  async getDocTimestamps(): Promise<DocClocks> {
    return {};
  }

  async deleteDoc(_docId: string): Promise<void> {
    return;
  }

  subscribeDocUpdate(_callback: (update: DocRecord, origin?: string) => void) {
    return () => {};
  }
}

class PermissionDeniedConnection extends DummyConnection {
  waitCount = 0;

  override async waitForConnected(_signal?: AbortSignal): Promise<void> {
    this.waitCount++;
    const error = new Error('No permission to access space');
    error.name = 'SPACE_ACCESS_DENIED';
    throw error;
  }
}

class PermissionDeniedConnectionDocStorage extends PermissionDeniedRemoteDocStorage {
  override readonly connection = new PermissionDeniedConnection();
}

class TrackingIndexerStorage extends IndexerStorageBase {
  override readonly connection = new DummyConnection();
  override readonly isReadonly = false;

  constructor(
    private readonly calls: string[],
    override readonly recommendRefreshInterval: number
  ) {
    super();
  }

  override async search<
    T extends keyof IndexerSchema,
    const O extends SearchOptions<T>,
  >(_table: T, _query: Query<T>, _options?: O): Promise<SearchResult<T, O>> {
    return {
      pagination: { count: 0, limit: 0, skip: 0, hasMore: false },
      nodes: [],
    } as SearchResult<T, O>;
  }

  override async aggregate<
    T extends keyof IndexerSchema,
    const O extends AggregateOptions<T>,
  >(
    _table: T,
    _query: Query<T>,
    _field: keyof IndexerSchema[T],
    _options?: O
  ): Promise<AggregateResult<T, O>> {
    return {
      pagination: { count: 0, limit: 0, skip: 0, hasMore: false },
      buckets: [],
    } as AggregateResult<T, O>;
  }

  override search$<
    T extends keyof IndexerSchema,
    const O extends SearchOptions<T>,
  >(_table: T, _query: Query<T>, _options?: O) {
    return NEVER;
  }

  override aggregate$<
    T extends keyof IndexerSchema,
    const O extends AggregateOptions<T>,
  >(_table: T, _query: Query<T>, _field: keyof IndexerSchema[T], _options?: O) {
    return NEVER;
  }

  override async deleteByQuery<T extends keyof IndexerSchema>(
    table: T,
    _query: Query<T>
  ): Promise<void> {
    this.calls.push(`deleteByQuery:${String(table)}`);
  }

  override async insert<T extends keyof IndexerSchema>(
    table: T,
    document: IndexerDocument<T>
  ): Promise<void> {
    this.calls.push(`insert:${String(table)}:${document.id}`);
  }

  override async delete<T extends keyof IndexerSchema>(
    table: T,
    id: string
  ): Promise<void> {
    this.calls.push(`delete:${String(table)}:${id}`);
  }

  override async update<T extends keyof IndexerSchema>(
    table: T,
    document: IndexerDocument<T>
  ): Promise<void> {
    this.calls.push(`update:${String(table)}:${document.id}`);
  }

  override async refresh<T extends keyof IndexerSchema>(
    _table: T
  ): Promise<void> {
    return;
  }

  override async refreshIfNeed(): Promise<void> {
    this.calls.push('refresh');
  }

  override async indexVersion(): Promise<number> {
    return 1;
  }
}

class TrackingIndexerSyncStorage extends IndexerSyncStorageBase {
  override readonly connection = new DummyConnection();
  private readonly clocks = new Map<string, DocIndexedClock>();

  constructor(private readonly calls: string[]) {
    super();
  }

  override async getDocIndexedClock(
    docId: string
  ): Promise<DocIndexedClock | null> {
    return this.clocks.get(docId) ?? null;
  }

  override async setDocIndexedClock(clock: DocIndexedClock): Promise<void> {
    this.calls.push(`setClock:${clock.docId}`);
    this.clocks.set(clock.docId, clock);
  }

  override async clearDocIndexedClock(docId: string): Promise<void> {
    this.calls.push(`clearClock:${docId}`);
    this.clocks.delete(docId);
  }
}

test('doc', async () => {
  const doc = new YDoc();
  doc.getMap('test').set('hello', 'world');
  const update = encodeStateAsUpdate(doc);

  const peerADoc = new IndexedDBDocStorage({
    id: 'ws1',
    flavour: 'a',
    type: 'workspace',
  });

  const peerASync = new IndexedDBDocSyncStorage({
    id: 'ws1',
    flavour: 'a',
    type: 'workspace',
  });

  const peerBDoc = new IndexedDBDocStorage({
    id: 'ws1',
    flavour: 'b',
    type: 'workspace',
  });
  const peerCDoc = new IndexedDBDocStorage({
    id: 'ws1',
    flavour: 'c',
    type: 'workspace',
  });

  const peerA = new SpaceStorage({
    doc: peerADoc,
    docSync: peerASync,
  });
  const peerB = new SpaceStorage({
    doc: peerBDoc,
  });
  const peerC = new SpaceStorage({
    doc: peerCDoc,
  });

  peerA.connect();
  peerB.connect();
  peerC.connect();

  await peerA.waitForConnected();
  await peerB.waitForConnected();
  await peerC.waitForConnected();

  await peerA.get('doc').pushDocUpdate({
    docId: 'doc1',
    bin: update,
  });

  const sync = new Sync({
    local: peerA,
    remotes: {
      b: peerB,
      c: peerC,
    },
  });
  sync.start();

  await new Promise(resolve => setTimeout(resolve, 1000));

  {
    const b = await peerB.get('doc').getDoc('doc1');
    expectYjsEqual(b!.bin, {
      test: {
        hello: 'world',
      },
    });

    const c = await peerC.get('doc').getDoc('doc1');
    expectYjsEqual(c!.bin, {
      test: {
        hello: 'world',
      },
    });
  }

  doc.getMap('test').set('foo', 'bar');
  const update2 = encodeStateAsUpdate(doc);
  await peerC.get('doc').pushDocUpdate({
    docId: 'doc1',
    bin: update2,
  });

  await new Promise(resolve => setTimeout(resolve, 1000));

  {
    const a = await peerA.get('doc').getDoc('doc1');
    expectYjsEqual(a!.bin, {
      test: {
        hello: 'world',
        foo: 'bar',
      },
    });

    const c = await peerC.get('doc').getDoc('doc1');
    expectYjsEqual(c!.bin, {
      test: {
        hello: 'world',
        foo: 'bar',
      },
    });
  }
});

test('blob', async () => {
  const a = new IndexedDBBlobStorage({
    id: 'ws1',
    flavour: 'a',
    type: 'workspace',
  });

  const b = new IndexedDBBlobStorage({
    id: 'ws1',
    flavour: 'b',
    type: 'workspace',
  });

  const c = new IndexedDBBlobStorage({
    id: 'ws1',
    flavour: 'c',
    type: 'workspace',
  });

  const blobSync = new IndexedDBBlobSyncStorage({
    id: 'ws1',
    flavour: 'a',
    type: 'workspace',
  });

  const peerA = new SpaceStorage({
    blob: a,
    blobSync,
  });
  const peerB = new SpaceStorage({
    blob: b,
  });
  const peerC = new SpaceStorage({
    blob: c,
  });

  peerA.connect();
  peerB.connect();
  peerC.connect();

  await peerA.waitForConnected();
  await peerB.waitForConnected();
  await peerC.waitForConnected();

  await a.set({
    key: 'test',
    data: new Uint8Array([1, 2, 3, 4]),
    mime: 'text/plain',
    createdAt: new Date(100),
  });

  await c.set({
    key: 'test2',
    data: new Uint8Array([4, 3, 2, 1]),
    mime: 'text/plain',
    createdAt: new Date(100),
  });

  const sync = new Sync({
    local: peerA,
    remotes: {
      b: peerB,
      c: peerC,
    },
  });
  sync.start();

  await new Promise(resolve => setTimeout(resolve, 1000));

  {
    const a = await peerA.get('blob').get('test');
    expect(a).not.toBeNull();
    expect(a?.data).toEqual(new Uint8Array([1, 2, 3, 4]));
  }

  {
    const b = await peerB.get('blob').get('test');
    expect(b).not.toBeNull();
    expect(b?.data).toEqual(new Uint8Array([1, 2, 3, 4]));
  }

  {
    const c = await peerC.get('blob').get('test2');
    expect(c).not.toBeNull();
    expect(c?.data).toEqual(new Uint8Array([4, 3, 2, 1]));
  }
});

test('doc sync peer stops retrying a doc when remote denies permission', async () => {
  const local = new IndexedDBDocStorage({
    id: 'ws-denied',
    flavour: 'local-denied',
    type: 'workspace',
  });
  const syncMetadata = new IndexedDBDocSyncStorage({
    id: 'ws-denied',
    flavour: 'local-denied',
    type: 'workspace',
  });
  const remote = new PermissionDeniedRemoteDocStorage('ws-denied');
  const peer = new DocSyncPeer('remote-denied', local, syncMetadata, remote);
  const abort = new AbortController();

  local.connection.connect();
  syncMetadata.connection.connect();
  await local.connection.waitForConnected();
  await syncMetadata.connection.waitForConnected();

  const doc = new YDoc();
  doc.getMap('test').set('hello', 'world');
  await local.pushDocUpdate({
    docId: 'doc-denied',
    bin: encodeStateAsUpdate(doc),
  });

  try {
    void peer.mainLoop(abort.signal);

    await vi.waitFor(() => {
      expect(remote.pushCount).toBe(1);
    });

    await vi.waitFor(() => {
      let state:
        | {
            syncing: boolean;
            synced: boolean;
            retrying: boolean;
            errorMessage: string | null;
          }
        | undefined;
      const dispose = peer.docState$('doc-denied').subscribe(next => {
        state = next;
      });
      dispose.unsubscribe();

      expect(state).toMatchObject({
        syncing: false,
        synced: false,
        retrying: false,
        errorMessage: expect.stringContaining('No permission'),
      });
    });

    await vi.waitFor(() => {
      let state:
        | {
            synced: boolean;
            errorMessage: string | null;
          }
        | undefined;
      const dispose = peer.peerState$.subscribe(next => {
        state = next;
      });
      dispose.unsubscribe();

      expect(state).toMatchObject({
        synced: false,
        errorMessage: expect.stringContaining('No permission'),
      });
    });

    await new Promise(resolve => setTimeout(resolve, 1200));
    expect(remote.pushCount).toBe(1);
  } finally {
    abort.abort();
    local.connection.disconnect();
    syncMetadata.connection.disconnect();
  }
});

test('doc sync peer stops retrying when remote connection denies permission', async () => {
  const local = new IndexedDBDocStorage({
    id: 'ws-connection-denied',
    flavour: 'local-connection-denied',
    type: 'workspace',
  });
  const syncMetadata = new IndexedDBDocSyncStorage({
    id: 'ws-connection-denied',
    flavour: 'local-connection-denied',
    type: 'workspace',
  });
  const remote = new PermissionDeniedConnectionDocStorage(
    'ws-connection-denied'
  );
  const peer = new DocSyncPeer(
    'remote-connection-denied',
    local,
    syncMetadata,
    remote
  );
  const abort = new AbortController();

  local.connection.connect();
  syncMetadata.connection.connect();
  await local.connection.waitForConnected();
  await syncMetadata.connection.waitForConnected();

  try {
    void peer.mainLoop(abort.signal);

    await vi.waitFor(() => {
      expect(remote.connection.waitCount).toBe(1);
    });

    await vi.waitFor(() => {
      let state:
        | {
            retrying: boolean;
            errorMessage: string | null;
          }
        | undefined;
      const dispose = peer.peerState$.subscribe(next => {
        state = next;
      });
      dispose.unsubscribe();

      expect(state).toMatchObject({
        retrying: false,
        errorMessage: expect.stringContaining('No permission'),
      });
    });

    await new Promise(resolve => setTimeout(resolve, 1200));
    expect(remote.connection.waitCount).toBe(1);
  } finally {
    abort.abort();
    local.connection.disconnect();
    syncMetadata.connection.disconnect();
  }
});

test('doc sync peer resolves on terminal permission error without abort signal', async () => {
  const local = new IndexedDBDocStorage({
    id: 'ws-connection-denied-no-signal',
    flavour: 'local-connection-denied-no-signal',
    type: 'workspace',
  });
  const syncMetadata = new IndexedDBDocSyncStorage({
    id: 'ws-connection-denied-no-signal',
    flavour: 'local-connection-denied-no-signal',
    type: 'workspace',
  });
  const remote = new PermissionDeniedConnectionDocStorage(
    'ws-connection-denied-no-signal'
  );
  const peer = new DocSyncPeer(
    'remote-connection-denied-no-signal',
    local,
    syncMetadata,
    remote
  );

  local.connection.connect();
  syncMetadata.connection.connect();
  await local.connection.waitForConnected();
  await syncMetadata.connection.waitForConnected();

  try {
    await expect(peer.mainLoop()).resolves.toBeUndefined();
    expect(remote.connection.waitCount).toBe(1);

    let state:
      | {
          retrying: boolean;
          errorMessage: string | null;
        }
      | undefined;
    const dispose = peer.peerState$.subscribe(next => {
      state = next;
    });
    dispose.unsubscribe();

    expect(state).toMatchObject({
      retrying: false,
      errorMessage: expect.stringContaining('No permission'),
    });
  } finally {
    local.connection.disconnect();
    syncMetadata.connection.disconnect();
  }
});

test('indexer defers indexed clock persistence until a refresh happens on delayed refresh storages', async () => {
  const calls: string[] = [];
  const docsInRootDoc = new Map([['doc1', { title: 'Doc 1' }]]);
  const docStorage = new TestDocStorage(
    'workspace-id',
    new Map([['doc1', new Date('2026-01-01T00:00:00.000Z')]]),
    async () => ({
      title: 'Doc 1',
      summary: 'summary',
      blocks: [
        { blockId: 'block-1', flavour: 'notesgraph:image', blob: ['blob-1'] },
      ],
    })
  );
  const indexer = new TrackingIndexerStorage(calls, 30_000);
  const indexerSyncStorage = new TrackingIndexerSyncStorage(calls);
  const sync = new IndexerSyncImpl(
    docStorage,
    {
      local: indexer,
      remotes: {},
    },
    indexerSyncStorage
  );

  vi.spyOn(reader, 'readAllDocsFromRootDoc').mockImplementation(
    () => new Map(docsInRootDoc)
  );

  try {
    sync.start();
    await sync.waitForCompleted();

    expect(calls).not.toContain('setClock:doc1');

    sync.stop();

    await vi.waitFor(() => {
      expect(calls).toContain('setClock:doc1');
    });

    const lastRefreshIndex = calls.lastIndexOf('refresh');
    const setClockIndex = calls.indexOf('setClock:doc1');

    expect(lastRefreshIndex).toBeGreaterThanOrEqual(0);
    expect(setClockIndex).toBeGreaterThan(lastRefreshIndex);
  } finally {
    sync.stop();
  }
});

test('indexer indexes task fields even when the storage has a native crawler', async () => {
  // The native crawler returns no task fields, so a SQLite-backed device
  // (Android/iOS/Electron) that used it had an index with no tasks in it.
  class ReadableDocStorage extends TestDocStorage {
    override async getDoc(docId: string): Promise<DocRecord | null> {
      return {
        docId,
        bin: encodeStateAsUpdate(new YDoc()),
        timestamp: new Date('2026-01-01T00:00:00.000Z'),
      };
    }
  }
  const docStorage = new ReadableDocStorage(
    'workspace-id',
    new Map([['doc1', new Date('2026-01-01T00:00:00.000Z')]]),
    async () => ({
      title: 'Doc 1',
      summary: 'summary',
      blocks: [{ blockId: 'task-1', flavour: 'notesgraph:list' }],
    })
  );
  const inserted: IndexerDocument<'block'>[] = [];
  class CapturingIndexerStorage extends TrackingIndexerStorage {
    override async insert<T extends keyof IndexerSchema>(
      table: T,
      document: IndexerDocument<T>
    ): Promise<void> {
      if (table === 'block') {
        inserted.push(document as IndexerDocument<'block'>);
      }
    }
  }
  const sync = new IndexerSyncImpl(
    docStorage,
    {
      local: new CapturingIndexerStorage([], 0),
      remotes: {},
    },
    new TrackingIndexerSyncStorage([])
  );

  vi.spyOn(reader, 'readAllDocsFromRootDoc').mockImplementation(
    () => new Map([['doc1', { title: 'Doc 1' }]])
  );
  vi.spyOn(reader, 'readAllBlocksFromDoc').mockResolvedValue({
    title: 'Doc 1',
    summary: 'summary',
    blocks: [
      {
        docId: 'doc1',
        blockId: 'task-1',
        flavour: 'notesgraph:list',
        content: 'buy milk',
        todoStatus: 'todo',
        todoTrail: 'Personal',
        yblock: new YDoc().getMap(),
      },
    ],
  });

  try {
    sync.start();
    await sync.waitForCompleted();

    expect(inserted).toHaveLength(1);
    expect(inserted[0].get('todoStatus')).toBe('todo');
    expect(inserted[0].get('todoTrail')).toBe('Personal');
  } finally {
    sync.stop();
  }
});

test('indexer completion waits for the current job to finish', async () => {
  const docsInRootDoc = new Map([['doc1', { title: 'Doc 1' }]]);
  const crawlStarted = deferred<void>();
  const releaseCrawl = deferred<void>();
  const docStorage = new TestDocStorage(
    'workspace-id',
    new Map([['doc1', new Date('2026-01-01T00:00:00.000Z')]]),
    async () => {
      crawlStarted.resolve();
      await releaseCrawl.promise;
      return {
        title: 'Doc 1',
        summary: 'summary',
        blocks: [
          { blockId: 'block-1', flavour: 'notesgraph:image', blob: ['blob-1'] },
        ],
      };
    }
  );
  const sync = new IndexerSyncImpl(
    docStorage,
    {
      local: new TrackingIndexerStorage([], 30_000),
      remotes: {},
    },
    new TrackingIndexerSyncStorage([])
  );

  vi.spyOn(reader, 'readAllDocsFromRootDoc').mockImplementation(
    () => new Map(docsInRootDoc)
  );

  try {
    sync.start();
    await crawlStarted.promise;

    let completed = false;
    let docCompleted = false;

    const waitForCompleted = sync.waitForCompleted().then(() => {
      completed = true;
    });
    const waitForDocCompleted = sync.waitForDocCompleted('doc1').then(() => {
      docCompleted = true;
    });

    await new Promise(resolve => setTimeout(resolve, 20));

    expect(completed).toBe(false);
    expect(docCompleted).toBe(false);

    releaseCrawl.resolve();

    await waitForCompleted;
    await waitForDocCompleted;
  } finally {
    sync.stop();
  }
});

test('doc sync peer reads clocks in bulk and never pulls from a remote that reported no clocks', async () => {
  const local = new IndexedDBDocStorage({
    id: 'ws-bulk',
    flavour: 'local-bulk',
    type: 'workspace',
  });
  const syncMetadata = new IndexedDBDocSyncStorage({
    id: 'ws-bulk',
    flavour: 'local-bulk',
    type: 'workspace',
  });
  // Read-only and empty, like the legacy "v1" slot resolves to on mobile.
  const remote = new DummyDocStorage();
  const peer = new DocSyncPeer('bulk-remote', local, syncMetadata, remote);
  const abort = new AbortController();

  local.connection.connect();
  syncMetadata.connection.connect();
  await local.connection.waitForConnected();
  await syncMetadata.connection.waitForConnected();

  for (const docId of ['doc-a', 'doc-b', 'doc-c']) {
    const doc = new YDoc();
    doc.getMap('test').set('id', docId);
    await local.pushDocUpdate({ docId, bin: encodeStateAsUpdate(doc) });
  }

  const getDoc = vi.spyOn(local, 'getDoc');
  const perDocPushed = vi.spyOn(syncMetadata, 'getPeerPushedClock');
  const perDocPulled = vi.spyOn(syncMetadata, 'getPeerPulledRemoteClock');
  const perDocLocal = vi.spyOn(local, 'getDocTimestamp');
  const bulkPushed = vi.spyOn(syncMetadata, 'getPeerPushedClocks');
  const bulkPulled = vi.spyOn(syncMetadata, 'getPeerPulledRemoteClocks');

  try {
    void peer.mainLoop(abort.signal);

    await vi.waitFor(() => {
      let state: { synced: boolean; total: number } | undefined;
      const dispose = peer.peerState$.subscribe(next => {
        state = next;
      });
      dispose.unsubscribe();
      expect(state).toMatchObject({ synced: true, total: 3 });
    });

    // The remote knows no docs, so there is nothing to pull: the local docs
    // must not be read (that is two native round trips each on mobile).
    expect(getDoc).not.toHaveBeenCalled();
    // Every clock the connect jobs needed came from one bulk read per table.
    expect(bulkPushed).toHaveBeenCalledTimes(1);
    expect(bulkPulled).toHaveBeenCalledTimes(1);
    expect(perDocPushed).not.toHaveBeenCalled();
    expect(perDocPulled).not.toHaveBeenCalled();
    expect(perDocLocal).not.toHaveBeenCalled();
  } finally {
    abort.abort();
    local.connection.disconnect();
    syncMetadata.connection.disconnect();
  }
});

test('doc sync skips a remote slot that has no doc storage', () => {
  const local = new SpaceStorage({
    doc: new IndexedDBDocStorage({
      id: 'ws-skip',
      flavour: 'local-skip',
      type: 'workspace',
    }),
  });
  // Only an empty slot: the legacy "v1" remote on a platform without one.
  const sync = new Sync({ local, remotes: { v1: new SpaceStorage({}) } });
  expect(sync.doc.peerCount).toBe(0);
});

/** Keeps the blocks it is given, and answers the indexer's fingerprint read. */
class StoringIndexerStorage extends TrackingIndexerStorage {
  readonly blocks = new Map<string, IndexerDocument<'block'>>();

  override async search<
    T extends keyof IndexerSchema,
    const O extends SearchOptions<T>,
  >(table: T, query: Query<T>, options?: O): Promise<SearchResult<T, O>> {
    if (table !== 'block' || query.type !== 'match') {
      return super.search(table, query, options);
    }
    // Loose, as a full-text match can be: 'doc1' also finds 'doc10'.
    const nodes = [...this.blocks.values()]
      .filter(block => String(block.get('docId')).startsWith(query.match))
      .map(block => ({
        id: block.id,
        score: 1,
        fields: {
          docId: block.get('docId'),
          fingerprint: block.get('fingerprint'),
        },
      }));
    return {
      pagination: { count: nodes.length, limit: 0, skip: 0, hasMore: false },
      nodes,
    } as unknown as SearchResult<T, O>;
  }

  override async deleteByQuery<T extends keyof IndexerSchema>(
    table: T,
    query: Query<T>
  ): Promise<void> {
    await super.deleteByQuery(table, query);
    if (table !== 'block' || query.type !== 'match') return;
    for (const [id, block] of this.blocks) {
      if (block.get('docId') === query.match) this.blocks.delete(id);
    }
  }

  override async insert<T extends keyof IndexerSchema>(
    table: T,
    document: IndexerDocument<T>
  ): Promise<void> {
    await super.insert(table, document);
    if (table === 'block') {
      this.blocks.set(document.id, document as IndexerDocument<'block'>);
    }
  }

  override async delete<T extends keyof IndexerSchema>(
    table: T,
    id: string
  ): Promise<void> {
    await super.delete(table, id);
    if (table === 'block') this.blocks.delete(id);
  }
}

/** A doc storage whose docs have a body, so the JS crawler reads them. */
class ReadableTestDocStorage extends TestDocStorage {
  override async getDoc(docId: string): Promise<DocRecord | null> {
    const clock = await this.getDocTimestamp(docId);
    return clock
      ? { docId, bin: encodeStateAsUpdate(new YDoc()), ...clock }
      : null;
  }
}

const mockBlocks = (contents: () => Record<string, string>) => {
  vi.spyOn(reader, 'readAllDocsFromRootDoc').mockImplementation(
    () => new Map([['doc1', { title: 'Doc 1' }]])
  );
  vi.spyOn(reader, 'readAllBlocksFromDoc').mockImplementation(async () => ({
    title: 'Doc 1',
    summary: 'summary',
    blocks: Object.entries(contents()).map(([blockId, content]) => ({
      docId: 'doc1',
      blockId,
      flavour: 'notesgraph:paragraph',
      content,
      yblock: new YDoc().getMap(),
    })),
  }));
};

const blockCalls = (calls: string[]) =>
  calls.filter(call => call.includes(':block'));

test('a re-crawl after a restart writes only the blocks that changed', async () => {
  const calls: string[] = [];
  const timestamps = new Map([['doc1', new Date('2026-01-01T00:00:00.000Z')]]);
  const docStorage = new ReadableTestDocStorage(
    'workspace-id',
    timestamps,
    async () => null
  );
  let contents: Record<string, string> = {
    b1: 'same',
    b2: 'before',
    b3: 'gone',
  };
  mockBlocks(() => contents);
  const indexer = new StoringIndexerStorage(calls, 0);
  const clocks = new TrackingIndexerSyncStorage([]);
  // A new IndexerSyncImpl each time: the app was closed and opened again.
  const run = async () => {
    const sync = new IndexerSyncImpl(
      docStorage,
      { local: indexer, remotes: {} },
      clocks
    );
    try {
      sync.start();
      await sync.waitForCompleted();
    } finally {
      sync.stop();
    }
  };

  await run();
  expect(blockCalls(calls)).toEqual([
    'deleteByQuery:block',
    'insert:block:doc1:b1',
    'insert:block:doc1:b2',
    'insert:block:doc1:b3',
  ]);

  calls.length = 0;
  // Another note's block, which the fingerprint read also turns up.
  indexer.blocks.set(
    'doc10:x',
    IndexerDocument.from<'block'>('doc10:x', { docId: 'doc10', blockId: 'x' })
  );
  contents = { b1: 'same', b2: 'after', b4: 'new' };
  timestamps.set('doc1', new Date('2026-01-02T00:00:00.000Z'));
  await run();
  expect(blockCalls(calls)).toEqual([
    'delete:block:doc1:b3',
    'delete:block:doc1:b2',
    'insert:block:doc1:b2',
    'delete:block:doc1:b4',
    'insert:block:doc1:b4',
  ]);
  expect(new Set(indexer.blocks.keys())).toEqual(
    new Set(['doc1:b1', 'doc1:b2', 'doc1:b4', 'doc10:x'])
  );
  expect(indexer.blocks.get('doc1:b2')?.get('content')).toBe('after');
});

test('battery-save mode indexes an unopened note once the app has been quiet, and only in view', async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  mockBlocks(() => ({ b1: 'hello' }));
  const sync = new IndexerSyncImpl(
    new ReadableTestDocStorage(
      'workspace-id',
      new Map([['doc1', new Date('2026-01-01T00:00:00.000Z')]]),
      async () => null
    ),
    { local: new TrackingIndexerStorage(calls, 0), remotes: {} },
    new TrackingIndexerSyncStorage([])
  );
  const indexed = () => calls.includes('insert:block:doc1:b1');

  try {
    sync.enableBatterySaveMode();
    sync.start();
    await vi.advanceTimersByTimeAsync(1000);
    // The workspace's note list is wanted at once; the unopened note waits.
    expect(calls).toContain('insert:doc:doc1');
    expect(indexed()).toBe(false);

    sync.setAppVisible(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(indexed()).toBe(false);

    sync.setAppVisible(true);
    await vi.advanceTimersByTimeAsync(9000);
    expect(indexed()).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(indexed()).toBe(true);
  } finally {
    sync.stop();
    vi.useRealTimers();
  }
});
