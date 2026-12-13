/* eslint-disable rxjs/finnish -- a fake of the indexer, whose fields end in $ */
/**
 * @vitest-environment happy-dom
 */
import { Framework } from '@notesgraph/infra';
import { firstValueFrom, of } from 'rxjs';
import { describe, expect, test } from 'vitest';

import { DocsService } from '../../doc';
import { WorkspaceService } from '../../workspace';
import { DocsSearchService } from '../services/docs-search';

/** The service over an index that answers every search with `nodes`. */
const serviceWith = (nodes: { fields: Record<string, unknown> }[]) => {
  const indexer = {
    state$: of({ indexing: 0, errorMessage: null }),
    search$: () => of({ nodes, pagination: { count: nodes.length } }),
  };
  const framework = new Framework();
  framework
    .service(WorkspaceService, {
      workspace: { engine: { indexer } },
    } as any)
    .service(DocsService, {} as any)
    .service(DocsSearchService, [WorkspaceService, DocsService]);
  return framework.provider().get(DocsSearchService);
};

describe('watchGoals', () => {
  test("a goal with lines under it shows only the goal's own line", async () => {
    const service = serviceWith([
      {
        fields: {
          docId: 'journal',
          blockId: 'recycle',
          tags: ['goal'],
          content:
            'Fix recycle bin #goal \nMonday - Friday 8 am - 5pm\n[] 650.595.3900',
        },
      },
    ]);
    expect(await firstValueFrom(service.watchGoals())).toEqual([
      { docId: 'journal', blockId: 'recycle', text: 'Fix recycle bin' },
    ]);
  });

  test('keeps only blocks tagged exactly #goal', async () => {
    const service = serviceWith([
      { fields: { docId: 'a', blockId: '1', tags: ['goal'], content: 'Run' } },
      { fields: { docId: 'b', blockId: '2', tags: ['goals'], content: 'No' } },
    ]);
    expect(
      (await firstValueFrom(service.watchGoals())).map(goal => goal.text)
    ).toEqual(['Run']);
  });
});
