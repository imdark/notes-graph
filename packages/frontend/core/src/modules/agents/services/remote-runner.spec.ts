/**
 * @vitest-environment happy-dom
 */
import { FetchService } from '@notesgraph/core/modules/cloud/services/fetch';
import { WorkspaceServerService } from '@notesgraph/core/modules/cloud/services/workspace-server';
import { UserFriendlyError } from '@notesgraph/error';
import { Framework } from '@notesgraph/infra';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  attachmentKind,
  attachmentName,
  CLOUD_DEVICE_KEY,
  defaultSkillsFor,
  deviceHarnessName,
  editorHarness,
  isDeviceClaudeModel,
  openQuestions,
  RemoteAgentRunnerService,
  type RemoteJob,
  RESEARCH_MODEL,
  savedPlacement,
  VIDEO_EDITOR_MODEL,
  waitingSteers,
} from './remote-runner';

describe('device harnesses', () => {
  test('research runs Claude Code on the device, named as such', () => {
    expect(isDeviceClaudeModel(RESEARCH_MODEL)).toBe(true);
    expect(deviceHarnessName(RESEARCH_MODEL)).toBe('Research');
    expect(deviceHarnessName('claude-code')).toBe('Claude Code');
    expect(deviceHarnessName('workflow')).toBe('Workflow');
    expect(deviceHarnessName('Llama-3.2-1B-Instruct-q4f16_1-MLC')).toBeNull();
  });

  test('the video editor is Claude Code on the device with its own skill', () => {
    expect(isDeviceClaudeModel(VIDEO_EDITOR_MODEL)).toBe(true);
    expect(deviceHarnessName(VIDEO_EDITOR_MODEL)).toBe('Video editor');
    expect(defaultSkillsFor(VIDEO_EDITOR_MODEL)).toEqual(['video-use']);
    // Picked under Cloud it would be saved as the server's runner, like the others.
    expect(savedPlacement('cloud', VIDEO_EDITOR_MODEL, undefined)).toEqual({
      harness: 'remote',
      model: VIDEO_EDITOR_MODEL,
      deviceKey: CLOUD_DEVICE_KEY,
    });
  });
});

describe('question attachments', () => {
  test('media kind follows the file extension', () => {
    expect(attachmentKind('agent-artifacts/abc/preview.mp4')).toBe('video');
    expect(attachmentKind('cut-3.PNG')).toBe('image');
    expect(attachmentKind('edl.json')).toBe('file');
    expect(attachmentKind('noext')).toBe('file');
    expect(attachmentName('agent-artifacts/abc/preview%20v2.mp4')).toBe(
      'preview v2.mp4'
    );
  });
});

describe('Claude Code under Cloud', () => {
  test("is saved as the server's runner and reads back as Cloud", () => {
    const saved = savedPlacement('cloud', 'claude-code', undefined);
    expect(saved).toEqual({
      harness: 'remote',
      model: 'claude-code',
      deviceKey: CLOUD_DEVICE_KEY,
    });
    expect(editorHarness(saved.harness, saved.model, saved.deviceKey)).toBe(
      'cloud'
    );
  });

  test('a copilot model on Cloud stays a copilot run', () => {
    expect(savedPlacement('cloud', 'gpt-5', 'laptop')).toEqual({
      harness: 'cloud',
      model: 'gpt-5',
      deviceKey: undefined,
    });
  });

  test('device-only models are dropped off the browser runtime', () => {
    expect(savedPlacement('on-device', 'workflow', undefined)).toEqual({
      harness: 'on-device',
      model: undefined,
      deviceKey: undefined,
    });
  });

  test('a real device keeps its key and reads back as Remote', () => {
    const saved = savedPlacement('remote', 'claude-code', 'laptop');
    expect(saved).toEqual({
      harness: 'remote',
      model: 'claude-code',
      deviceKey: 'laptop',
    });
    expect(editorHarness(saved.harness, saved.model, saved.deviceKey)).toBe(
      'remote'
    );
  });

  test('the cloud runner with no harness picked stays Remote, so it warns', () => {
    expect(editorHarness('remote', undefined, CLOUD_DEVICE_KEY)).toBe('remote');
  });
});

const job = (overrides: Partial<RemoteJob>): RemoteJob => ({
  id: 'job-1',
  deviceKey: 'laptop',
  agentId: 'agent-1',
  agentName: 'Claude',
  model: null,
  status: 'running',
  result: null,
  error: null,
  steps: 0,
  tmuxSession: 'wf-job-job-1',
  startedAt: null,
  finishedAt: null,
  ...overrides,
});

/**
 * A runner whose server answers `GET …/jobs/:id` from a script of replies,
 * one per poll, and records every request it saw.
 */
function createRunner(replies: ((logFrom: number) => RemoteJob)[]) {
  const requests: { url: string; method: string }[] = [];
  const fetchService = {
    fetch: async (url: string, init?: RequestInit) => {
      requests.push({ url, method: init?.method ?? 'GET' });
      if (init?.method === 'POST') {
        return new Response('{}', { status: 200 });
      }
      const logFrom = Number(
        new URL(url, 'http://x').searchParams.get('logFrom')
      );
      const reply =
        replies[
          Math.min(
            requests.filter(r => r.method === 'GET').length - 1,
            replies.length - 1
          )
        ];
      return new Response(JSON.stringify({ job: reply(logFrom) }), {
        status: 200,
      });
    },
  };
  const workspaceServerService = {
    server: {
      scope: {
        get: (token: unknown) => {
          expect(token).toBe(FetchService);
          return fetchService;
        },
      },
    },
  };
  const framework = new Framework();
  framework.service(WorkspaceServerService, workspaceServerService as any);
  framework.service(RemoteAgentRunnerService, [WorkspaceServerService]);
  return {
    runner: framework.provider().get(RemoteAgentRunnerService),
    requests,
  };
}

describe('RemoteAgentRunnerService.watch', () => {
  test('asks only for new transcript text and yields it as a delta', async () => {
    const { runner, requests } = createRunner([
      () => job({ log: '→ Read\n', logFrom: 0, logEnd: 7 }),
      () =>
        job({
          status: 'done',
          result: 'ok',
          log: '✓ done\n',
          logFrom: 7,
          logEnd: 14,
        }),
    ]);

    const updates = [];
    for await (const update of runner.watch(
      'ws-1',
      'job-1',
      new AbortController().signal
    )) {
      updates.push(update);
    }

    expect(updates.map(u => u.logDelta)).toEqual(['→ Read\n', '✓ done\n']);
    expect(updates.at(-1)?.job.status).toBe('done');
    expect(updates[0].job.tmuxSession).toBe('wf-job-job-1');
    expect(requests.map(r => r.url)).toEqual([
      '/api/registry/workspaces/ws-1/jobs/job-1?logFrom=0',
      '/api/registry/workspaces/ws-1/jobs/job-1?logFrom=7',
    ]);
  });

  test('a file sent while the run is otherwise quiet is an update', async () => {
    const quiet = { log: '', logFrom: 0, logEnd: 0 };
    const file = (id: string, name: string) => ({
      id,
      key: `key-${id}`,
      name,
      mime: 'application/octet-stream',
      size: 1,
      url: `/blobs/key-${id}`,
      createdAt: 1,
    });
    const edl = file('a1', 'edl.json');
    const preview = file('a2', 'preview.mp4');
    const { runner } = createRunner([
      () => job({ ...quiet, artifacts: [edl] }),
      () => job({ ...quiet, artifacts: [edl] }),
      () => job({ ...quiet, artifacts: [edl, preview] }),
      () => job({ ...quiet, artifacts: [edl, preview], status: 'done' }),
    ]);

    const names = [];
    for await (const update of runner.watch(
      'ws-1',
      'job-1',
      new AbortController().signal
    )) {
      names.push([update.job.status, update.job.artifacts?.map(a => a.name)]);
    }

    expect(names).toEqual([
      ['running', ['edl.json']],
      ['running', ['edl.json', 'preview.mp4']],
      ['done', ['edl.json', 'preview.mp4']],
    ]);
  }, 10_000);

  test('a new lifecycle record alone is an update', async () => {
    const quiet = { log: '', logFrom: 0, logEnd: 0 };
    const { runner } = createRunner([
      () => job({ ...quiet, state: 'running' }),
      () => job({ ...quiet, state: 'waiting' }),
      () => job({ ...quiet, state: 'waiting' }),
      () => job({ ...quiet, state: 'done', status: 'done' }),
    ]);

    const states = [];
    for await (const update of runner.watch(
      'ws-1',
      'job-1',
      new AbortController().signal
    )) {
      states.push(update.job.state);
    }

    expect(states).toEqual(['running', 'waiting', 'done']);
  });

  test('a viewer closing the log does not cancel the run', async () => {
    const { runner, requests } = createRunner([
      () => job({ log: 'working\n', logFrom: 0, logEnd: 8 }),
    ]);
    const controller = new AbortController();

    for await (const _ of runner.watch('ws-1', 'job-1', controller.signal, {
      cancelOnAbort: false,
    })) {
      controller.abort();
    }

    expect(requests.some(r => r.url.endsWith('/cancel'))).toBe(false);
  });

  test('the tab that started a run cancels it on abort', async () => {
    const { runner, requests } = createRunner([
      () => job({ log: 'working\n', logFrom: 0, logEnd: 8 }),
    ]);
    const controller = new AbortController();

    for await (const _ of runner.watch('ws-1', 'job-1', controller.signal)) {
      controller.abort();
    }

    expect(requests.at(-1)).toEqual({
      url: '/api/registry/workspaces/ws-1/jobs/job-1/cancel',
      method: 'POST',
    });
  });
});

describe('a run that moves to the cloud', () => {
  test('watch follows it onto the job it goes on as, transcript from the start', async () => {
    const { runner, requests } = createRunner([
      () => job({ log: 'working\n', logFrom: 0, logEnd: 8 }),
      () =>
        job({
          status: 'moved',
          movedTo: 'job-2',
          log: '↪ Moved\n',
          logFrom: 8,
          logEnd: 16,
        }),
      () =>
        job({
          id: 'job-2',
          deviceKey: 'cloud',
          movedFrom: 'job-1',
          log: 'restored\n',
          logFrom: 0,
          logEnd: 9,
        }),
      () =>
        job({
          id: 'job-2',
          deviceKey: 'cloud',
          status: 'done',
          result: 'ok',
          log: '',
          logFrom: 9,
          logEnd: 9,
        }),
    ]);

    const updates = [];
    for await (const update of runner.watch(
      'ws-1',
      'job-1',
      new AbortController().signal
    )) {
      updates.push(update);
    }

    expect(updates.map(u => [u.job.id, u.job.status, u.logDelta])).toEqual([
      ['job-1', 'running', 'working\n'],
      ['job-1', 'moved', '↪ Moved\n'],
      ['job-2', 'running', 'restored\n'],
      ['job-2', 'done', ''],
    ]);
    expect(requests.map(r => r.url)).toEqual([
      '/api/registry/workspaces/ws-1/jobs/job-1?logFrom=0',
      '/api/registry/workspaces/ws-1/jobs/job-1?logFrom=8',
      '/api/registry/workspaces/ws-1/jobs/job-2?logFrom=0',
      '/api/registry/workspaces/ws-1/jobs/job-2?logFrom=9',
    ]);
  });

  test('a log opened on the continuation starts with what the run did before it moved', async () => {
    const { runner, requests } = createRunner([
      () => job({ status: 'moved', log: 'on the laptop\n', movedFrom: null }),
    ]);
    const log = await runner.movedFromLog(
      'ws-1',
      job({ id: 'job-2', movedFrom: 'job-1' })
    );
    expect(log).toBe('on the laptop\n');
    expect(requests.map(r => r.url)).toEqual([
      '/api/registry/workspaces/ws-1/jobs/job-1?logFrom=0',
    ]);
    // A run that never moved reads nothing more.
    expect(await runner.movedFromLog('ws-1', job({}))).toBe('');
    expect(requests).toHaveLength(1);
  });

  test('move asks the server to move it to the cloud runner', async () => {
    const { runner, requests } = createRunner([() => job({})]);
    await runner.move('ws-1', 'job-1');
    expect(requests).toEqual([
      { url: '/api/registry/workspaces/ws-1/jobs/job-1/move', method: 'POST' },
    ]);
  });
});

describe('RemoteAgentRunnerService.watch waiting for a job slot', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Follows a job whose server answers `at(msSinceStart)` on each poll. */
  const follow = async (at: (ms: number) => RemoteJob) => {
    vi.useFakeTimers();
    const start = Date.now();
    const { runner } = createRunner([() => at(Date.now() - start)]);
    const updates: { status: string; waitingForSlot?: boolean }[] = [];
    const watching = (async () => {
      for await (const { job: update, waitingForSlot } of runner.watch(
        'ws-1',
        'job-1',
        new AbortController().signal
      )) {
        updates.push({ status: update.status, waitingForSlot });
      }
    })();
    await vi.advanceTimersByTimeAsync(60_000);
    await watching;
    return updates;
  };

  test('a job the device has yet to claim is not waiting for a slot', async () => {
    const updates = await follow(ms =>
      job({ status: ms < 6_000 ? 'queued' : ms < 9_000 ? 'running' : 'done' })
    );
    expect(updates).toEqual([
      { status: 'queued', waitingForSlot: false },
      { status: 'running', waitingForSlot: false },
      { status: 'done', waitingForSlot: false },
    ]);
  });

  test('a job still queued long after a free device would claim it is', async () => {
    const updates = await follow(ms =>
      job({ status: ms < 30_000 ? 'queued' : ms < 33_000 ? 'running' : 'done' })
    );
    expect(updates).toEqual([
      { status: 'queued', waitingForSlot: false },
      { status: 'queued', waitingForSlot: true },
      { status: 'running', waitingForSlot: false },
      { status: 'done', waitingForSlot: false },
    ]);
  });

  test('a job held for a session limit is not waiting for a slot', async () => {
    const runAfter = Date.now() / 1000 + 3600;
    const updates = await follow(ms =>
      ms < 30_000
        ? job({ status: 'queued', runAfter })
        : job({ status: 'done', runAfter })
    );
    expect(updates).toEqual([
      { status: 'queued', waitingForSlot: false },
      { status: 'done', waitingForSlot: false },
    ]);
  });
});

describe('RemoteAgentRunnerService.watch through a server outage', () => {
  const serverError = (status: number, message: string) => () => {
    throw new UserFriendlyError({
      status,
      code: 'ERROR',
      type: 'ERROR',
      name: 'ERROR',
      message,
    } as any);
  };

  test('a restart mid-run is waited out, not reported as the run failing', async () => {
    // What a deploy looks like: Caddy answers 502 with an empty body.
    const { runner } = createRunner([
      () => job({ log: 'working\n', logFrom: 0, logEnd: 8 }),
      serverError(500, ''),
      () =>
        job({ status: 'done', result: 'ok', log: '', logFrom: 8, logEnd: 8 }),
    ]);

    const statuses = [];
    for await (const { job: update } of runner.watch(
      'ws-1',
      'job-1',
      new AbortController().signal
    )) {
      statuses.push(update.status);
    }
    expect(statuses).toEqual(['running', 'done']);
  });

  test('a job that is gone is reported at once', async () => {
    const { runner } = createRunner([serverError(404, 'No job job-1')]);
    const watching = (async () => {
      for await (const _ of runner.watch(
        'ws-1',
        'job-1',
        new AbortController().signal,
        {
          cancelOnAbort: false,
        }
      )) {
        // nothing arrives
      }
    })();
    await expect(watching).rejects.toThrow('No job job-1');
  });
});

describe('RemoteAgentRunnerService questions', () => {
  const question = {
    id: 'q1',
    kind: 'question' as const,
    text: 'Who is Cosmo, and how old?',
    detail: null,
    answer: null,
    allowed: null,
    createdAt: 0,
    answeredAt: null,
  };

  test('a question opening is an update even with no new log text', async () => {
    const { runner } = createRunner([
      () => job({ log: '', logEnd: 0 }),
      () => job({ log: '', logEnd: 0, questions: [question] }),
      () =>
        job({
          log: '',
          logEnd: 0,
          questions: [{ ...question, answer: 'My son, 7', answeredAt: 1 }],
        }),
      () => job({ status: 'done', result: 'Bluey', log: '', logEnd: 0 }),
    ]);

    const open: string[][] = [];
    for await (const { job: update } of runner.watch(
      'ws-1',
      'job-1',
      new AbortController().signal
    )) {
      open.push(openQuestions(update).map(q => q.text));
    }

    // running, then waiting on Cosmo, then answered, then done.
    expect(open).toEqual([[], ['Who is Cosmo, and how old?'], [], []]);
  });

  test('answering posts to the question', async () => {
    const { runner, requests } = createRunner([() => job({})]);
    await runner.answer('ws-1', 'job-1', 'q1', { answer: 'My son, 7' });
    expect(requests).toEqual([
      {
        url: '/api/registry/workspaces/ws-1/jobs/job-1/questions/q1/answer',
        method: 'POST',
      },
    ]);
  });
});

describe('RemoteAgentRunnerService steering', () => {
  const steer = {
    id: 's1',
    text: 'Skip tests',
    createdAt: 0,
    deliveredAt: null,
  };

  test('sending a run a message posts to its steer route', async () => {
    const { runner, requests } = createRunner([() => job({})]);
    await runner.steer('ws-1', 'job-1', 'Skip tests');
    expect(requests).toEqual([
      { url: '/api/registry/workspaces/ws-1/jobs/job-1/steer', method: 'POST' },
    ]);
  });

  test('a message waiting, then taken, is an update even with no new log text', async () => {
    const { runner } = createRunner([
      () => job({ log: '', logEnd: 0 }),
      () => job({ log: '', logEnd: 0, steers: [steer] }),
      () => job({ log: '', logEnd: 0, steers: [{ ...steer, deliveredAt: 1 }] }),
      () => job({ status: 'done', result: 'ok', log: '', logEnd: 0 }),
    ]);
    const waiting: string[][] = [];
    for await (const { job: update } of runner.watch(
      'ws-1',
      'job-1',
      new AbortController().signal
    )) {
      waiting.push(waitingSteers(update).map(s => s.text));
    }
    expect(waiting).toEqual([[], ['Skip tests'], [], []]);
  });
});
