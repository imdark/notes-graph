import { beforeEach, expect, test, vi } from 'vitest';

const { native, listeners } = vi.hoisted(() => {
  const listeners = new Map<string, Set<(event: object) => void>>();
  return {
    listeners,
    native: {
      play: vi.fn(async () => ({ session: 2 })),
      downloadVoice: vi.fn(async () => {}),
      addListener: vi.fn(async (name: string, on: (event: object) => void) => {
        const all = listeners.get(name) ?? new Set();
        listeners.set(name, all.add(on));
        return { remove: async () => void all.delete(on) };
      }),
    },
  };
});

vi.mock('./plugins/read-aloud', () => ({ ReadAloud: native }));

import { nativeReadAloud } from './read-aloud-glue';

const emit = (name: string, event: object) =>
  listeners.get(name)?.forEach(on => on(event));
const request = { title: 'Note', sentences: ['One.'], start: 0, speed: 1 };

beforeEach(() => {
  listeners.clear();
  vi.clearAllMocks();
});

test('hears only its own session, and lets go of the listener at the end', async () => {
  const onState = vi.fn();
  await nativeReadAloud.play(request, onState);

  emit('state', { session: 1, index: 0, status: 'ended' });
  expect(onState).not.toHaveBeenCalled();
  emit('state', { session: 2, index: 0, status: 'playing' });
  expect(onState).toHaveBeenLastCalledWith({ index: 0, status: 'playing' });
  emit('state', { session: 2, index: 0, status: 'ended' });
  expect(onState).toHaveBeenLastCalledWith({ index: 0, status: 'ended' });
  expect(listeners.get('state')?.size).toBe(0);
});

test('a refused play is passed on, and its listener let go of', async () => {
  native.play.mockRejectedValueOnce(new Error('unavailable'));
  await expect(nativeReadAloud.play(request, vi.fn())).rejects.toThrow(
    'unavailable'
  );
  expect(listeners.get('state')?.size).toBe(0);
});

test('reports the download until it is over', async () => {
  const onProgress = vi.fn();
  native.downloadVoice.mockImplementationOnce(async () => {
    emit('progress', { downloaded: 1, total: 2 });
  });
  await nativeReadAloud.downloadVoice(onProgress);
  expect(onProgress).toHaveBeenCalledWith({ downloaded: 1, total: 2 });
  expect(listeners.get('progress')?.size).toBe(0);
});
