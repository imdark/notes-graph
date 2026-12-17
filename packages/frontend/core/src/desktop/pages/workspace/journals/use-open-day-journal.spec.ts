/**
 * @vitest-environment happy-dom
 */

import { LiveData } from '@notesgraph/infra';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { useOpenDayJournal } from './use-open-day-journal';

afterEach(cleanup);

describe('useOpenDayJournal', () => {
  test('opens the journal when the day has one', () => {
    const journals$ = new LiveData([{ id: 'today' }]);
    const open = vi.fn();
    const { result } = renderHook(() =>
      useOpenDayJournal(journals$, true, open)
    );
    expect(open).toHaveBeenCalledWith('today');
    expect(result.current).toBe(false);
  });

  test('shows the placeholder when the day has no journal', () => {
    const journals$ = new LiveData<{ id: string }[]>([]);
    const open = vi.fn();
    const { result } = renderHook(() =>
      useOpenDayJournal(journals$, true, open)
    );
    expect(open).not.toHaveBeenCalled();
    expect(result.current).toBe(true);
  });

  // After a reload the doc list is still loading from storage when the page
  // first renders, so the day looks empty; its journal shows up a moment
  // later. PERSONAL-522: the page kept showing "No Journal".
  test('opens the journal when it shows up after the first render', () => {
    const journals$ = new LiveData<{ id: string }[]>([]);
    const open = vi.fn();
    renderHook(() => useOpenDayJournal(journals$, true, open));
    expect(open).not.toHaveBeenCalled();

    act(() => journals$.next([{ id: 'today' }]));
    expect(open).toHaveBeenCalledWith('today');
  });

  test('does nothing once the route has moved on', () => {
    const journals$ = new LiveData([{ id: 'today' }]);
    const open = vi.fn();
    renderHook(() => useOpenDayJournal(journals$, false, open));
    expect(open).not.toHaveBeenCalled();
  });
});
