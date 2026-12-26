import test from 'ava';

import { EMBEDDING_PAUSE_KEY } from '../../embedding/types';
import { CopilotEmbeddingRealtimeProvider } from '../realtime';

/**
 * The embedding settings read their progress from
 * `workspace.embedding.progress.get`; while the embedding job is paused,
 * that answer carries why, so the settings can say so.
 */

function progressRequest(cache: Map<string, unknown>) {
  const requests = new Map<string, any>();
  const allow = {
    user: () => ({
      workspace: () => ({ allowLocal: () => ({ assert: async () => {} }) }),
    }),
  };
  const provider = new CopilotEmbeddingRealtimeProvider(
    allow as any,
    {
      copilotWorkspace: {
        getEmbeddingStatus: async () => ({ total: 5, embedded: 2 }),
      },
    } as any,
    { canEmbedding: true, embeddingClient: { modelId: 'mxbai' } } as any,
    {
      registerRequest: (request: any) => requests.set(request.name, request),
      registerTopic: () => {},
    } as any,
    {} as any,
    { get: async (key: string) => cache.get(key) } as any
  );
  provider.onModuleInit();
  const request = requests.get('workspace.embedding.progress.get');
  return (workspaceId: string) =>
    request.handle({ id: 'user' }, { workspaceId });
}

test('progress carries the pause reason while embedding is paused', async t => {
  const reason =
    'snowflake-arctic-embed-m: Expected 1024 dimensions, got 768; pick a model that outputs 1024';
  const get = progressRequest(new Map([[EMBEDDING_PAUSE_KEY, reason]]));

  t.deepEqual(await get('ws'), {
    total: 5,
    embedded: 2,
    pausedReason: reason,
  });
});

test('progress has no pause reason while embedding runs', async t => {
  const get = progressRequest(new Map());

  t.deepEqual(await get('ws'), { total: 5, embedded: 2 });
});
