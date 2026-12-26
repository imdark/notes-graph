import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { docListReady } from '../stores/doc-list-ready';

function make(
  over: {
    synced?: boolean;
    syncing?: boolean;
    syncRetrying?: boolean;
    syncErrorMessage?: string | null;
  } = {}
) {
  return {
    synced: true,
    syncing: false,
    syncRetrying: false,
    syncErrorMessage: null,
    ...over,
  };
}

describe('docListReady', () => {
  let root$: Subject<ReturnType<typeof make>>;
  let seen: boolean[];

  beforeEach(() => {
    vi.useFakeTimers();
    root$ = new Subject();
    seen = [];
    docListReady(root$, 10_000).subscribe(v => seen.push(v));
  });
  afterEach(() => vi.useRealTimers());

  test('a root doc that has not reached the server yet is not ready', () => {
    // No sync work queued yet: synced, but still not connected.
    root$.next(make({ syncing: true }));
    expect(seen.at(-1)).toBe(false);
  });

  test('ready once the root doc has synced with the server', () => {
    root$.next(make({ syncing: true }));
    root$.next(make({ synced: false, syncing: true }));
    root$.next(make());
    expect(seen).toEqual([false, true]);
  });

  test('ready when the server cannot be reached', () => {
    root$.next(make({ syncing: true, syncRetrying: true }));
    expect(seen.at(-1)).toBe(true);
  });

  test('ready after the fallback when nothing connects or fails', () => {
    root$.next(make({ syncing: true }));
    vi.advanceTimersByTime(9_999);
    expect(seen.at(-1)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(seen.at(-1)).toBe(true);
  });

  test('stays ready while later sync work runs', () => {
    root$.next(make());
    root$.next(make({ synced: false, syncing: true }));
    expect(seen).toEqual([false, true]);
  });

  test('a workspace with no server is ready at once', () => {
    root$.next(make());
    expect(seen.at(-1)).toBe(true);
  });
});
