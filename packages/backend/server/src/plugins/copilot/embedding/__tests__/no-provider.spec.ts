import test from 'ava';

import { NoCopilotProviderAvailable } from '../../../../base';
import { EMBEDDING_DIMENSIONS } from '../../../../models';
import { CopilotEmbeddingJob } from '../job';
import { EMBEDDING_PAUSE_KEY, EmbeddingClient } from '../types';

/**
 * With pgvector available but no provider for the embedding model, every doc
 * fails the same way. The job should say so once and stop, not log an error
 * per doc for ever.
 */

/** Passes the start-up check; the provider goes away after it. */
class Client extends EmbeddingClient {
  get modelId() {
    return 'gemini-embedding-001';
  }
  async getEmbeddings(input: string[]) {
    return input.map((content, index) => ({
      index,
      content,
      embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.1),
    }));
  }
}

function setup() {
  let calls = 0;
  const models: any = {
    doc: {
      exists: async () => {
        calls += 1;
        throw new NoCopilotProviderAvailable({
          modelId: 'gemini-embedding-001',
        } as any);
      },
    },
    copilotWorkspace: { checkDocNeedEmbedded: async () => true },
  };
  const event: any = { emit: () => {} };
  const cache = new Map<string, unknown>();
  const job = new CopilotEmbeddingJob(
    {} as any,
    {} as any,
    event,
    models,
    {} as any,
    {} as any,
    {} as any,
    {
      set: async (key: string, value: unknown) => cache.set(key, value),
      delete: async (key: string) => cache.delete(key),
    } as any
  );
  // As setup() leaves it when the database supports embeddings.
  (job as any).supportEmbedding = true;
  (job as any).client = new Client();
  return { job, cache, calls: () => calls };
}

test('a missing embedding provider pauses embedding after the first doc', async t => {
  const { job, cache, calls } = setup();
  await job.embedPendingDocs({ workspaceId: 'ws', docId: 'doc-1' } as any);
  await job.embedPendingDocs({ workspaceId: 'ws', docId: 'doc-2' } as any);
  await job.embedPendingDocs({ workspaceId: 'ws', docId: 'doc-3' } as any);
  t.is(calls(), 1, 'only the first doc tried; the rest were skipped');
  t.regex(
    String(cache.get(EMBEDDING_PAUSE_KEY)),
    /No copilot provider available/
  );
});
