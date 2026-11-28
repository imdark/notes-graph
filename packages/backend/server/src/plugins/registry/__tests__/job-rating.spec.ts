import test from 'ava';

import { RegistryJobService, toJobDto } from '../jobs';

/** A job store holding one job, recording the rating it is given. */
function setup(status = 'done', createdBy: string | null = 'u1') {
  const job: any = {
    id: 'job-1',
    workspaceId: 'ws',
    kind: 'agent',
    status,
    createdBy,
    createdAt: new Date('2026-11-28T10:00:00Z'),
    startedAt: null,
    finishedAt: null,
    rating: null,
    ratingNote: null,
    ratedAt: null,
  };
  const models = {
    registryJob: {
      get: async (_ws: string, id: string) => (id === job.id ? job : null),
      setRating: async (_id: string, rating: any) => {
        job.rating = rating?.value ?? null;
        job.ratingNote = rating?.note ?? null;
        job.ratedAt = rating?.at ?? null;
        return job;
      },
    },
  };
  return { service: new RegistryJobService(models as any), job };
}

test('the starter rates an ended run down, with a note', async t => {
  const { service } = setup();
  const dto = await service.rate('ws', 'job-1', 'u1', {
    rating: 'down',
    note: '  It opened the PR against main, not stage.  ',
  });
  t.is(dto.rating?.value, 'down');
  t.is(dto.rating?.note, 'It opened the PR against main, not stage.');
  t.true(typeof dto.rating?.at === 'number');
});

test('a rating can be taken back', async t => {
  const { service } = setup();
  await service.rate('ws', 'job-1', 'u1', { rating: 'up' });
  const dto = await service.rate('ws', 'job-1', 'u1', { rating: null });
  t.is(dto.rating, null);
});

test('only the starter rates, only an ended run, only up or down', async t => {
  await t.throwsAsync(
    setup().service.rate('ws', 'job-1', 'someone-else', { rating: 'up' }),
    { message: /Only the person who started this run/ }
  );
  await t.throwsAsync(
    setup('running').service.rate('ws', 'job-1', 'u1', { rating: 'up' }),
    { message: /once it has ended/ }
  );
  await t.throwsAsync(
    setup().service.rate('ws', 'job-1', 'u1', { rating: 'meh' }),
    { message: /rating must be/ }
  );
  await t.throwsAsync(
    setup().service.rate('ws', 'nope', 'u1', { rating: 'up' }),
    { message: /No job/ }
  );
});

test('a job without a rating, or with a stray value, carries none', t => {
  const { job } = setup();
  t.is(toJobDto(job).rating, null);
  t.is(toJobDto({ ...job, rating: 'meh', ratedAt: new Date() }).rating, null);
});
