/**
 * @vitest-environment happy-dom
 */
import { WorkspaceServerService } from '@notesgraph/core/modules/cloud/services/workspace-server';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { Framework } from '@notesgraph/infra';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { type NoteEditBatch, NoteEditsService } from './note-edits';

const batch = (over: Partial<NoteEditBatch> = {}): NoteEditBatch => ({
  id: 'b1',
  title: 'Title 2 notes',
  reason: null,
  key: null,
  agent: null,
  runId: null,
  status: 'proposed',
  stalled: false,
  createdAt: 100,
  answeredAt: null,
  edits: [],
  ...over,
});

type Reply = { status?: number; body: unknown };

const setup = (answer: (path: string) => Reply | Promise<Reply>) => {
  const calls: { path: string; body?: unknown }[] = [];
  const fetchService = {
    fetchRaw: async (path: string, init: { body?: string }) => {
      calls.push({ path, body: init.body && JSON.parse(init.body) });
      const { status = 200, body } = await answer(path);
      return new Response(
        typeof body === 'string' ? body : JSON.stringify(body),
        { status }
      );
    },
  };
  const framework = new Framework();
  framework
    .service(WorkspaceServerService, {
      server: { scope: { get: () => fetchService } },
    } as any)
    .service(WorkspaceService, { workspace: { id: 'ws' } } as any)
    .service(NoteEditsService, [WorkspaceServerService, WorkspaceService]);
  return { service: framework.provider().get(NoteEditsService), calls };
};

const BASE = '/api/note-edits/workspaces/ws/batches';

afterEach(() => vi.useRealTimers());

describe('NoteEditsService', () => {
  test('approves the picked edits, and the answer shows at once', async () => {
    const { service, calls } = setup(path =>
      path === BASE
        ? { body: { batches: [batch(), batch({ id: 'b2' })] } }
        : { body: { batch: batch({ status: 'applied' }) } }
    );
    await service.revalidate();
    await service.approve('b1', ['e1']);
    expect(calls[1]).toEqual({
      path: `${BASE}/b1/approve`,
      body: { editIds: ['e1'] },
    });
    expect(service.batches$.value.map(b => [b.id, b.status])).toEqual([
      ['b1', 'applied'],
      ['b2', 'proposed'],
    ]);
  });

  test('undoes the edits it is given, or all of them', async () => {
    const { service, calls } = setup(() => ({ body: { batch: batch() } }));
    await service.undo('b1', ['e1']);
    await service.undo('b1');
    expect(calls.map(call => call.body)).toEqual([{ editIds: ['e1'] }, {}]);
  });

  test('a list read before an answer does not bring the proposal back', async () => {
    let release = () => {};
    let lists = 0;
    const { service } = setup(async path => {
      if (path !== BASE) {
        return { body: { batch: batch({ status: 'rejected' }) } };
      }
      if (lists++ > 0) await new Promise<void>(resolve => (release = resolve));
      return { body: { batches: [batch()] } };
    });
    await service.revalidate();
    const slow = service.revalidate();
    await service.reject('b1');
    release();
    await slow;
    expect(service.batches$.value[0].status).toBe('rejected');
  });

  test('a refused answer says why, and reads what is so now', async () => {
    const { service } = setup(path =>
      path === BASE
        ? { body: { batches: [batch({ status: 'applied' })] } }
        : { status: 400, body: { message: 'It was answered already.' } }
    );
    await expect(service.reject('b1')).rejects.toThrow(
      'It was answered already.'
    );
    await vi.waitFor(() =>
      expect(service.batches$.value[0]?.status).toBe('applied')
    );
  });

  test('reads often while edits are being made, and stops when unwatched', async () => {
    vi.useFakeTimers();
    let status: NoteEditBatch['status'] = 'applying';
    const { service, calls } = setup(() => ({
      body: { batches: [batch({ status })] },
    }));
    const stop = service.watch();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.length).toBe(1);
    status = 'applied';
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls.length).toBe(2);
    // Done: back to the slow rate.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(calls.length).toBe(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls.length).toBe(3);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.length).toBe(3);
  });

  test('an older server is named as such', async () => {
    const { service } = setup(() => ({ body: '<!doctype html>' }));
    await expect(service.revalidate()).rejects.toThrow(
      'This server has no note edit proposals yet.'
    );
  });
});
