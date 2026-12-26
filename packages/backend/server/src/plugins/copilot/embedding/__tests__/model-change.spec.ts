import type { File } from 'node:buffer';

import test from 'ava';

import {
  clearEmbeddingContent,
  EMBEDDING_DIMENSIONS,
} from '../../../../models';
import { CopilotEmbeddingJob } from '../job';
import { type Chunk, EmbeddingClient } from '../types';

/**
 * Vectors from different models can't be compared, so a doc another model
 * embedded must be embedded again, even when its text hasn't changed.
 */

class FakeClient extends EmbeddingClient {
  readonly embedded: string[] = [];

  constructor(private readonly model: string) {
    super();
  }

  get modelId() {
    return this.model;
  }

  // One chunk per line; the real split needs the native addon.
  override async getFileChunks(file: File): Promise<Chunk[][]> {
    const lines = (await file.text()).split('\n');
    return [lines.map((content, index) => ({ index, content }))];
  }

  // Doc chunks only; the job's model check calls getEmbeddings directly.
  override async generateEmbeddings(chunks: Chunk[]) {
    this.embedded.push(...chunks.map(chunk => chunk.content));
    return await super.generateEmbeddings(chunks);
  }

  async getEmbeddings(input: string[]) {
    return input.map((content, index) => ({
      index,
      content,
      embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0.1),
    }));
  }
}

type Row = { content: string; model: string };

/** The embedding rows of one doc, kept the way the models keep them. */
function setup(summary: string) {
  const rows = new Map<number, Row>();
  const placeholders: string[] = [];
  const byModel = (model?: string) =>
    [...rows.entries()]
      .filter(([, row]) => model === undefined || row.model === model)
      .sort(([a], [b]) => a - b);
  const models: any = {
    doc: {
      exists: async () => false,
      getAuthors: async () => ({
        createdAt: new Date(0),
        updatedAt: new Date(0),
      }),
    },
    copilotWorkspace: {
      // The doc hasn't changed since it was embedded, so only a missing
      // chunk or one from another model makes it need embedding.
      checkDocNeedEmbedded: async (_ws: string, _doc: string, model: string) =>
        rows.size === 0 || [...rows.values()].some(row => row.model !== model),
    },
    copilotContext: {
      getWorkspaceContent: async (
        _ws: string,
        _doc: string,
        options: { model?: string } = {}
      ) =>
        byModel(options.model)
          .map(([, row]) => clearEmbeddingContent(row.content))
          .join('\n'),
      getWorkspaceChunks: async (_ws: string, _doc: string, model: string) =>
        new Map(byModel(model).map(([chunk, row]) => [chunk, row.content])),
      insertWorkspaceEmbedding: async (
        _ws: string,
        _doc: string,
        embeddings: { index: number; content: string }[],
        options: { model: string }
      ) => {
        for (const e of embeddings) {
          rows.set(e.index, { content: e.content, model: options.model });
        }
      },
      finishWorkspaceEmbedding: async (
        _ws: string,
        _doc: string,
        chunks: number[]
      ) => {
        for (const chunk of rows.keys()) {
          if (!chunks.includes(chunk)) rows.delete(chunk);
        }
      },
      fulfillEmptyEmbedding: async (
        _ws: string,
        _doc: string,
        model: string
      ) => {
        placeholders.push(model);
      },
    },
  };
  const doc: any = {
    getFullDocContent: async () => ({ title: 'Note', summary }),
  };
  const job = new CopilotEmbeddingJob(
    {} as any,
    doc,
    { emit: () => {} } as any,
    models,
    {} as any,
    {} as any,
    {} as any,
    { set: async () => true, delete: async () => true } as any
  );
  (job as any).supportEmbedding = true;
  const embedWith = async (client: FakeClient) => {
    (job as any).client = client;
    await job.embedPendingDocs({ workspaceId: 'ws', docId: 'doc' });
  };
  return { rows, placeholders, embedWith };
}

test('a model change embeds an unchanged doc again', async t => {
  const { rows, embedWith } = setup('first line\nsecond line');
  await embedWith(new FakeClient('mxbai'));
  t.deepEqual(
    [...rows.values()].map(row => row.model),
    ['mxbai', 'mxbai']
  );

  const arctic = new FakeClient('arctic');
  await embedWith(arctic);
  t.is(arctic.embedded.length, 2, 'every chunk is embedded again');
  t.deepEqual(
    [...rows.values()].map(row => row.model),
    ['arctic', 'arctic']
  );

  const again = new FakeClient('arctic');
  await embedWith(again);
  t.deepEqual(again.embedded, [], 'nothing to redo once the model matches');
});

test('a re-embed cut short redoes only the chunks the old model made', async t => {
  const { rows, embedWith } = setup('first line\nsecond line');
  await embedWith(new FakeClient('mxbai'));
  // The switch got through chunk 0 before it stopped.
  rows.set(0, { ...rows.get(0)!, model: 'arctic' });

  const arctic = new FakeClient('arctic');
  await embedWith(arctic);

  t.is(arctic.embedded.length, 1);
  t.true(arctic.embedded[0].endsWith('second line'));
});

test("an empty doc's placeholder carries the current model", async t => {
  const { placeholders, embedWith } = setup('   ');
  await embedWith(new FakeClient('arctic'));
  t.deepEqual(placeholders, ['arctic']);
});
