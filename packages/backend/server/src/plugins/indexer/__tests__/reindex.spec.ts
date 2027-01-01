import test from 'ava';

import { ReindexLinkContext1798800000000 } from '../../../data/migrations/1798800000000-reindex-link-context';
import { IndexerService } from '../service';

test('the link context migration queues every workspace once, for later, and drops no table', async t => {
  const workspaces = Array.from({ length: 150 }, (_, i) => ({
    id: `ws-${i + 1}`,
    sid: i + 1,
    indexed: true,
  }));
  const models = {
    workspace: {
      list: async ({ sid }: any, _select: unknown, limit: number) =>
        workspaces.filter(w => w.sid > sid.gt).slice(0, limit),
      update: async (id: string, data: { indexed: boolean }) => {
        Object.assign(workspaces.find(w => w.id === id)!, data);
      },
    },
  };
  const factory = {
    get: () => {
      throw new Error('the search engine must not be touched');
    },
  };
  const jobs: any[][] = [];
  const queue = { add: async (...job: any[]) => jobs.push(job) };
  const service = new IndexerService(
    models as any,
    factory as any,
    queue as any
  );

  await ReindexLinkContext1798800000000.up(
    {} as any,
    { get: () => service } as any
  );

  t.true(workspaces.every(w => !w.indexed));
  t.deepEqual(
    jobs.map(([name, { workspaceId }]) => [name, workspaceId]),
    workspaces.map(w => ['indexer.indexWorkspace', w.id])
  );
  t.deepEqual(jobs[149][2], {
    jobId: 'indexWorkspace/ws-150',
    priority: 100,
    delay: 600_000,
  });
});
