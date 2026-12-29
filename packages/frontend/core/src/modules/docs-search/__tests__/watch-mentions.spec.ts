/* eslint-disable rxjs/finnish -- a fake of the indexer, whose fields end in $ */
/**
 * @vitest-environment happy-dom
 */
import { Framework } from '@notesgraph/infra';
import { firstValueFrom, of } from 'rxjs';
import { expect, test } from 'vitest';

import { DocsService } from '../../doc';
import { WorkspaceService } from '../../workspace';
import { DocsSearchService } from '../services/docs-search';

type Node = { fields: Record<string, unknown> };

/** The service over an index that holds `links` and, under them, `children`. */
const serviceWith = (links: Node[], children: Node[] = [], total?: number) => {
  const indexer = {
    state$: of({ indexing: 0, errorMessage: null }),
    search$: (_table: string, query: { type: string }) => {
      const nodes = query.type === 'match' ? links : children;
      return of({ nodes, pagination: { count: total ?? nodes.length } });
    },
  };
  const framework = new Framework();
  framework
    .service(WorkspaceService, { workspace: { engine: { indexer } } } as any)
    .service(DocsService, {} as any)
    .service(DocsSearchService, [WorkspaceService, DocsService]);
  return framework.provider().get(DocsSearchService);
};

test('reads fields as the web index and the phone index give them', async () => {
  const web = {
    docId: 'day',
    blockId: 'b',
    content: '[x] Met  ',
    createdAt: '2026-01-02T10:00:00.000Z',
    additional: '{"displayMode":"edgeless","noteBlockId":"n"}',
  };
  const phone = Object.fromEntries(
    Object.entries(web).map(([key, value]) => [key, JSON.stringify([value])])
  );
  const service = serviceWith([{ fields: web }, { fields: phone }]);
  const { mentions } = await firstValueFrom(service.watchMentionsOf('cosmo'));
  expect(mentions[0]).toMatchObject({
    docId: 'day',
    content: '[x] Met  ',
    createdAt: '2026-01-02T10:00:00.000Z',
    displayMode: 'edgeless',
    noteBlockId: 'n',
  });
  expect(mentions[1]).toEqual(mentions[0]);
});

test('leaves out the note itself, and says how many there are in all', async () => {
  const service = serviceWith(
    [
      { fields: { docId: 'cosmo', blockId: '1', content: 'see  ' } },
      { fields: { docId: 'day', blockId: '2', content: 'Met  ' } },
    ],
    [],
    1200
  );
  const result = await firstValueFrom(service.watchMentionsOf('cosmo'));
  expect(result.mentions.map(m => m.blockId)).toEqual(['2']);
  expect(result.total).toBe(1200);
});

test('gives a dated fact its earlier values, not the other lines under it', async () => {
  const child = (blockId: string, content: string, docId = 'family') => ({
    fields: { docId, blockId, parentBlockId: 'age', content },
  });
  const service = serviceWith(
    [
      {
        fields: {
          docId: 'family',
          blockId: 'age',
          content: '  is 7 (as of 2026-10-02)',
        },
      },
    ],
    [
      child('six', 'earlier: he is 6 (as of 2025-09-01)'),
      child('note', 'has a bike'),
      child('copy', 'earlier: he is 5', 'a-copy-of-the-note'),
    ]
  );
  const { mentions } = await firstValueFrom(service.watchMentionsOf('cosmo'));
  expect(mentions[0].earlier).toEqual([
    { blockId: 'six', text: 'earlier: he is 6 (as of 2025-09-01)' },
  ]);
});
