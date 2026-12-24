import { File } from 'node:buffer';

import { z } from 'zod';

import { CopilotContextFileNotSupported } from '../../../base';
import type { PageDocContent } from '../../../core/utils/blocksuite';
import {
  ChunkSimilarity,
  Embedding,
  EMBEDDING_DIMENSIONS,
} from '../../../models';
import { parseDoc } from '../../../native';
import type { ByokFeatureKind } from '../byok/types';

declare global {
  interface Events {
    'workspace.embedding': {
      workspaceId: string;
      enableDocEmbedding?: boolean;
    };

    'workspace.blob.embed.finished': {
      contextId: string;
      blobId: string;
      chunkSize: number;
    };

    'workspace.blob.embed.failed': {
      contextId: string;
      blobId: string;
      error: string;
    };

    'workspace.doc.embedding': Array<{
      workspaceId: string;
      docId: string;
    }>;

    'workspace.doc.embed.failed': {
      contextId: string;
      docId: string;
    };

    'workspace.doc.embed.finished': {
      contextId: string;
      docId: string;
    };

    'workspace.file.embed.finished': {
      contextId?: string;
      workspaceId: string;
      fileId: string;
      chunkSize: number;
    };

    'workspace.file.embed.failed': {
      contextId?: string;
      workspaceId: string;
      fileId: string;
      error: string;
    };
  }
  interface Jobs {
    'copilot.embedding.docs': {
      contextId?: string;
      workspaceId: string;
      docId: string;
    };

    'copilot.embedding.updateDoc': {
      workspaceId: string;
      docId: string;
    };

    'copilot.embedding.deleteDoc': {
      workspaceId: string;
      docId: string;
    };

    'copilot.embedding.files': {
      contextId?: string;
      userId: string;
      workspaceId: string;
      blobId: string;
      fileId: string;
      fileName: string;
    };

    'copilot.embedding.blobs': {
      contextId?: string;
      workspaceId: string;
      blobId: string;
    };

    'copilot.embedding.cleanupTrashedDocEmbeddings': {
      workspaceId: string;
    };
  }
}

export type DocFragment = PageDocContent & {
  createdAt: string;
  createdBy?: string;
  updatedAt: string;
  updatedBy?: string;
};

export type Chunk = {
  index: number;
  content: string;
};

/**
 * Most characters of text in one chunk. Embedding models read a bounded
 * number of tokens (mxbai-embed-large: 512) and silently drop the rest, and a
 * doc chunk also carries a title/date header; 1,000 characters stays inside
 * that even for URL-heavy text, which runs at ~3 characters a token.
 */
export const MAX_CHUNK_CHARS = 1_000;

/**
 * Split text into pieces of at most `max` characters, at line breaks where it
 * can, else at sentence ends, else at spaces, else anywhere.
 */
export function splitChunkText(text: string, max = MAX_CHUNK_CHARS): string[] {
  if (text.length <= max) return [text];
  const pieces: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) pieces.push(current.trim());
    current = '';
  };
  const add = (part: string, separator: string) => {
    if (current && current.length + separator.length + part.length > max) {
      flush();
    }
    current = current ? current + separator + part : part;
  };
  for (const line of text.split('\n')) {
    if (line.length <= max) {
      add(line, '\n');
      continue;
    }
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      if (sentence.length <= max) {
        add(sentence, ' ');
        continue;
      }
      for (const word of sentence.split(/\s+/)) {
        for (let i = 0; i < word.length; i += max) {
          add(word.slice(i, i + max), ' ');
        }
      }
    }
  }
  flush();
  return pieces;
}

/**
 * Relevance cutoff for vector-distance ranking (no rerank model): a chunk is
 * kept only when its cosine distance is within this margin of the best hit…
 */
export const RELEVANCE_DISTANCE_MARGIN = 0.15;
/** …and no farther than this from the query at all. */
export const RELEVANCE_MAX_DISTANCE = 0.75;

/** The doc, file or blob a chunk belongs to. */
export function chunkTargetId(chunk: ChunkSimilarity): string {
  for (const key of ['docId', 'fileId', 'blobId'] as const) {
    const value = (chunk as Partial<Record<typeof key, unknown>>)[key];
    if (typeof value === 'string') return `${key}:${value}`;
  }
  return '';
}

/** Keep the first of chunks with the same target and chunk index. */
export function dedupeChunks<C extends ChunkSimilarity>(chunks: C[]): C[] {
  const seen = new Set<string>();
  return chunks.filter(chunk => {
    const key = `${chunkTargetId(chunk)}#${chunk.chunk}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function sortByDistance<C extends ChunkSimilarity>(chunks: C[]): C[] {
  return chunks.toSorted(
    (a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity)
  );
}

/**
 * Drop chunks much farther from the query than the best hit, or too far
 * altogether, so a RAG prompt gets fewer, better passages. Chunks without a
 * distance are kept only when no chunk has one.
 */
export function applyRelevanceCutoff<C extends ChunkSimilarity>(
  chunks: C[],
  margin = RELEVANCE_DISTANCE_MARGIN,
  maxDistance = RELEVANCE_MAX_DISTANCE
): C[] {
  const distances = chunks
    .map(chunk => chunk.distance)
    .filter((distance): distance is number => typeof distance === 'number');
  if (!distances.length) return chunks;
  const limit = Math.min(Math.min(...distances) + margin, maxDistance);
  return chunks.filter(
    chunk => typeof chunk.distance === 'number' && chunk.distance <= limit
  );
}

/**
 * Cache key holding why the embedding job is paused, while it is, for the
 * embedding settings to show. Shared by every server process.
 */
export const EMBEDDING_PAUSE_KEY = 'copilot:embedding:pause';

/** What to say when a model's vectors are the wrong size for the database. */
export function wrongDimensions(got: number | undefined) {
  return `Expected ${EMBEDDING_DIMENSIONS} dimensions, got ${got}; pick a model that outputs ${EMBEDDING_DIMENSIONS}`;
}

export type EmbeddingCallOptions = {
  signal?: AbortSignal;
  userId?: string;
  workspaceId?: string;
  byokLeaseId?: string;
  featureKind?: Extract<
    ByokFeatureKind,
    'embedding' | 'workspace_indexing' | 'rerank'
  >;
};

export type EmbeddingCallOptionsInput = AbortSignal | EmbeddingCallOptions;
export type EmbeddingRouteContext = Pick<
  EmbeddingCallOptions,
  'userId' | 'byokLeaseId'
>;

export function normalizeEmbeddingCallOptions(
  options?: EmbeddingCallOptionsInput
): EmbeddingCallOptions {
  if (!options) {
    return {};
  }
  if ('aborted' in options && 'addEventListener' in options) {
    return { signal: options };
  }
  return options;
}

export abstract class EmbeddingClient {
  /**
   * The model the embeddings come from. Saved on every vector, so vectors
   * from another model can be found and made again.
   */
  abstract get modelId(): string;

  async configured() {
    return true;
  }

  async getFileEmbeddings(
    file: File,
    chunkMapper: (chunk: Chunk[]) => Chunk[],
    options?: EmbeddingCallOptionsInput
  ): Promise<Embedding[][]> {
    const normalizedOptions = normalizeEmbeddingCallOptions(options);
    const chunks = await this.getFileChunks(file, normalizedOptions.signal);
    const chunkedEmbeddings = await Promise.all(
      chunks.map(chunk =>
        this.generateEmbeddings(chunkMapper(chunk), normalizedOptions)
      )
    );
    return chunkedEmbeddings;
  }

  async getFileChunks(file: File, signal?: AbortSignal): Promise<Chunk[][]> {
    const buffer = Buffer.from(await file.arrayBuffer());
    let doc;
    try {
      doc = await parseDoc(file.name, buffer);
    } catch (e: any) {
      throw new CopilotContextFileNotSupported({
        fileName: file.name,
        message: e?.message || e?.toString?.() || 'format not supported',
      });
    }
    if (doc && !signal?.aborted) {
      if (!doc.chunks.length) {
        throw new CopilotContextFileNotSupported({
          fileName: file.name,
          message: 'no content found',
        });
      }
      // A parsed chunk can run to tens of thousands of characters (a long
      // list of links has no paragraph breaks); split those so the model
      // reads all of it, and number the pieces in order.
      const input = doc.chunks
        .toSorted((a, b) => a.index - b.index)
        .flatMap(chunk => splitChunkText(chunk.content))
        .map((content, index) => ({ index, content }));
      // chunk input into 128 every array
      const chunks: Chunk[][] = [];
      for (let i = 0; i < input.length; i += 128) {
        chunks.push(input.slice(i, i + 128));
      }
      return chunks;
    }
    throw new CopilotContextFileNotSupported({
      fileName: file.name,
      message: 'failed to parse file',
    });
  }

  async generateEmbeddings(
    chunks: Chunk[],
    options?: EmbeddingCallOptionsInput
  ): Promise<Embedding[]> {
    const normalizedOptions = normalizeEmbeddingCallOptions(options);
    const retry = 3;

    let embeddings: Embedding[] | undefined;
    let error = null;
    for (let i = 0; i < retry && !embeddings; i++) {
      try {
        embeddings = await this.getEmbeddings(
          chunks.map(c => c.content),
          normalizedOptions
        );
      } catch (e) {
        // A retry that succeeds wins over an earlier failure.
        error = e;
      }
    }
    if (!embeddings) throw error;

    // fix the index of the embeddings
    return embeddings.map(e => ({ ...e, index: chunks[e.index].index }));
  }

  /**
   * Without a rerank model: drop duplicate chunks (context and workspace
   * searches can find the same one) and order by vector distance.
   */
  async reRank<Chunk extends ChunkSimilarity = ChunkSimilarity>(
    _query: string,
    embeddings: Chunk[],
    topK: number,
    _options?: EmbeddingCallOptionsInput
  ): Promise<Chunk[]> {
    return sortByDistance(dedupeChunks(embeddings)).slice(0, topK);
  }

  async getEmbedding(query: string, options?: EmbeddingCallOptionsInput) {
    const embedding = await this.getEmbeddings([query], options);
    return embedding?.[0]?.embedding;
  }

  abstract getEmbeddings(
    input: string[],
    options?: EmbeddingCallOptionsInput
  ): Promise<Embedding[]>;
}

const ReRankItemSchema = z.object({
  chunk: z.number().describe('The chunk index of the search result.'),
  targetId: z.string().describe('The id of the target.'),
  score: z
    .number()
    .min(0)
    .max(10)
    .describe(
      'The relevance score of the results should be 0-10, with 0 being the least relevant and 10 being the most relevant.'
    ),
});

export type ReRankResult = z.infer<typeof ReRankItemSchema>[];
