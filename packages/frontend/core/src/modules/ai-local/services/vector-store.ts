import { type DBSchema, type IDBPDatabase, openDB } from 'idb';

export interface VectorChunk {
  /** `${docId}:${chunkIndex}` */
  id: string;
  docId: string;
  chunkIndex: number;
  text: string;
  /** unit-normalized embedding */
  embedding: number[];
  /** doc version this chunk was embedded from (for incremental updates) */
  version: number;
  /** model that made `embedding`; missing on chunks saved before it was kept */
  model?: string;
}

export interface VectorSearchResult {
  docId: string;
  chunkIndex: number;
  text: string;
  score: number;
}

interface VectorDB extends DBSchema {
  chunks: {
    key: string;
    value: VectorChunk;
    indexes: { 'by-doc': string };
  };
  docMeta: {
    key: string;
    value: { docId: string; version: number; chunks: number; model?: string };
  };
}

/**
 * Dot product of two unit vectors (their cosine). Vectors of different
 * lengths come from different models and can't be compared at all.
 */
export function dot(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(
      `Can't compare vectors of different lengths (${a.length} and ${b.length})`
    );
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

/**
 * Local, per-workspace vector index over doc chunks (IndexedDB via `idb`).
 * Search is brute-force cosine — fine up to tens of thousands of chunks; the
 * interface lets us swap in an ANN index later without touching callers.
 * Local-only (never synced): embeddings are large + derived.
 */
export class VectorStore {
  private dbPromise: Promise<IDBPDatabase<VectorDB>> | null = null;

  constructor(private readonly workspaceId: string) {}

  private db(): Promise<IDBPDatabase<VectorDB>> {
    this.dbPromise ??= openDB<VectorDB>(
      `notesgraph-ai-vec:${this.workspaceId}`,
      1,
      {
        upgrade(db) {
          const chunks = db.createObjectStore('chunks', { keyPath: 'id' });
          chunks.createIndex('by-doc', 'docId');
          db.createObjectStore('docMeta', { keyPath: 'docId' });
        },
      }
    );
    return this.dbPromise;
  }

  /**
   * Whether the doc's chunks were embedded from this version by this model.
   * Chunks from another model are stale even when the doc hasn't changed.
   */
  async isUpToDate(
    docId: string,
    version: number,
    model: string
  ): Promise<boolean> {
    const db = await this.db();
    const meta = await db.get('docMeta', docId);
    return meta?.version === version && meta.model === model;
  }

  /** Replace all chunks for a doc with a freshly embedded set. */
  async upsertDoc(
    docId: string,
    version: number,
    model: string,
    chunks: { text: string; embedding: number[] }[]
  ): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(['chunks', 'docMeta'], 'readwrite');
    const store = tx.objectStore('chunks');
    let cursor = await store
      .index('by-doc')
      .openCursor(IDBKeyRange.only(docId));
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    for (let i = 0; i < chunks.length; i++) {
      await store.put({
        id: `${docId}:${i}`,
        docId,
        chunkIndex: i,
        text: chunks[i].text,
        embedding: chunks[i].embedding,
        version,
        model,
      });
    }
    await tx.objectStore('docMeta').put({
      docId,
      version,
      chunks: chunks.length,
      model,
    });
    await tx.done;
  }

  async removeDoc(docId: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(['chunks', 'docMeta'], 'readwrite');
    const store = tx.objectStore('chunks');
    let cursor = await store
      .index('by-doc')
      .openCursor(IDBKeyRange.only(docId));
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.objectStore('docMeta').delete(docId);
    await tx.done;
  }

  /** Doc ids that currently have embeddings (to prune deleted docs). */
  async embeddedDocIds(): Promise<string[]> {
    const db = await this.db();
    return db.getAllKeys('docMeta') as Promise<string[]>;
  }

  /** All stored chunks for a doc (used to find related docs). */
  async getDocChunks(docId: string): Promise<VectorChunk[]> {
    const db = await this.db();
    return db.getAllFromIndex('chunks', 'by-doc', docId);
  }

  /**
   * Top-k chunks by cosine similarity to the query vector. Chunks of another
   * length (left by another model, waiting to be re-embedded) are left out.
   */
  async search(
    queryEmbedding: number[],
    topK = 5
  ): Promise<VectorSearchResult[]> {
    const db = await this.db();
    const all = await db.getAll('chunks');
    const comparable = all.filter(
      chunk => chunk.embedding.length === queryEmbedding.length
    );
    const scored = comparable.map(chunk => ({
      docId: chunk.docId,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      score: dot(queryEmbedding, chunk.embedding),
    }));
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  async stats(): Promise<{ docs: number; chunks: number }> {
    const db = await this.db();
    return {
      docs: await db.count('docMeta'),
      chunks: await db.count('chunks'),
    };
  }
}
