import test from 'ava';
import Sinon from 'sinon';

import { EMBEDDING_DIMENSIONS } from '../../../../models';
import { OpenAICompatibleEmbeddingClient } from '../client';
import { CopilotEmbeddingJob, PROBE_RETRY_MS } from '../job';
import { EMBEDDING_PAUSE_KEY, EmbeddingClient } from '../types';

/**
 * A model that can't serve this database (wrong vector size, not answering)
 * fails every doc the same way. The job checks the model once before its
 * first use and, if the check fails, pauses with the reason stored for the
 * embedding settings, instead of trying and failing every doc.
 */

/** An embeddings endpoint answering with vectors of `dims`. */
function endpoint(dims: number) {
  let requests = 0;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    requests += 1;
    const body = JSON.parse(String(init.body));
    return Response.json({
      data: (body.input as string[]).map((_, index) => ({
        index,
        embedding: Array.from({ length: dims }, () => 0.1),
      })),
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, requests: () => requests };
}

function setup(client: EmbeddingClient) {
  let docsTried = 0;
  const cache = new Map<string, unknown>();
  const cacheSets: unknown[] = [];
  const models: any = {
    copilotContext: { checkEmbeddingAvailable: async () => true },
    doc: {
      exists: async () => {
        docsTried += 1;
        return false;
      },
    },
    // Already embedded and current: a doc that gets past the probe stops here.
    copilotWorkspace: { checkDocNeedEmbedded: async () => false },
  };
  const job = new CopilotEmbeddingJob(
    { refresh: async () => client } as any,
    {} as any,
    { emit: () => {} } as any,
    models,
    {} as any,
    {} as any,
    {} as any,
    {
      set: async (key: string, value: unknown) => {
        cacheSets.push(value);
        cache.set(key, value);
        return true;
      },
      delete: async (key: string) => cache.delete(key),
    } as any
  );
  const embedDocs = async (...docIds: string[]) => {
    for (const docId of docIds) {
      await job.embedPendingDocs({ workspaceId: 'ws', docId });
    }
  };
  return {
    job,
    cache,
    cacheSets,
    embedDocs,
    docsTried: () => docsTried,
  };
}

// Serial: the last test fakes the global clock.
test.serial(
  'a model with the wrong vector size pauses the job once, with why',
  async t => {
    const { fetchImpl, requests } = endpoint(768);
    const client = new OpenAICompatibleEmbeddingClient(
      'http://embeddings/v1',
      'snowflake-arctic-embed-m',
      fetchImpl
    );
    const { job, cache, cacheSets, embedDocs, docsTried } = setup(client);

    await job.onConfigInit();
    await embedDocs('doc-1', 'doc-2', 'doc-3');

    t.is(requests(), 1, 'one probe, no request per doc');
    t.is(docsTried(), 0, 'no doc was tried');
    t.is(cacheSets.length, 1, 'paused once');
    const reason = cache.get(EMBEDDING_PAUSE_KEY);
    t.regex(String(reason), /snowflake-arctic-embed-m/);
    t.regex(String(reason), new RegExp(`${EMBEDDING_DIMENSIONS}.*768`));
    t.false(
      String(reason).includes('http://'),
      "the endpoint's address stays out of it"
    );
  }
);

test.serial(
  'a client that returns short vectors without failing is caught too',
  async t => {
    let calls = 0;
    class ShortVectors extends EmbeddingClient {
      get modelId() {
        return 'short-model';
      }
      async getEmbeddings(input: string[]) {
        calls += 1;
        return input.map((content, index) => ({
          index,
          content,
          embedding: [0.1, 0.2],
        }));
      }
    }
    const { job, cache, embedDocs, docsTried } = setup(new ShortVectors());

    await job.onConfigInit();
    await embedDocs('doc-1', 'doc-2');

    t.is(calls, 1);
    t.is(docsTried(), 0);
    t.regex(String(cache.get(EMBEDDING_PAUSE_KEY)), /got 2/);
  }
);

test.serial(
  'a client that throws before its first await still stores why',
  async t => {
    class Broken extends EmbeddingClient {
      get modelId() {
        return 'broken-model';
      }
      getEmbeddings(): Promise<never> {
        throw new Error('not set up');
      }
    }
    const { job, cache, embedDocs, docsTried } = setup(new Broken());

    await job.onConfigInit();
    await embedDocs('doc-1');

    t.is(docsTried(), 0);
    t.regex(String(cache.get(EMBEDDING_PAUSE_KEY)), /broken-model/);
  }
);

test.serial(
  'a paused job checks again after a while and resumes when the model answers',
  async t => {
    const clock = Sinon.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    t.teardown(() => clock.restore());
    let up = false;
    let calls = 0;
    class Sidecar extends EmbeddingClient {
      get modelId() {
        return 'mxbai';
      }
      async getEmbeddings(input: string[]) {
        calls += 1;
        if (!up) throw new Error('connect ECONNREFUSED 172.18.0.3:80');
        return input.map((content, index) => ({
          index,
          content,
          embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.1),
        }));
      }
    }
    const { job, cache, embedDocs, docsTried } = setup(new Sidecar());

    await job.onConfigInit();
    await embedDocs('doc-1', 'doc-2');
    t.is(calls, 1);
    t.is(docsTried(), 0);
    const reason = String(cache.get(EMBEDDING_PAUSE_KEY));
    t.regex(reason, /mxbai/);
    t.false(
      reason.includes('172.18'),
      'network details stay in the server log'
    );

    // The sidecar finishes loading; within the wait the job stays paused.
    up = true;
    clock.tick(PROBE_RETRY_MS - 1);
    await embedDocs('doc-3');
    t.is(calls, 1);
    t.is(docsTried(), 0);

    clock.tick(1);
    await embedDocs('doc-4', 'doc-5');
    t.is(calls, 2, 'checked again once');
    t.is(docsTried(), 2, 'and the docs go through');
    t.false(cache.has(EMBEDDING_PAUSE_KEY), 'the stored reason is cleared');
  }
);
