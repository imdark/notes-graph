import { type LiveData, useLiveData } from '@notesgraph/infra';
import { useLayoutEffect } from 'react';

/**
 * The /journals route opens the day's journal when it has one, and shows the
 * "No Journal" placeholder when it hasn't. Returns whether to show the
 * placeholder. `active` is false once the route has moved on.
 *
 * Subscribes rather than reading the day once: after a reload the doc list is
 * still loading when the page first renders, so the day looks empty and its
 * journal shows up a moment later (PERSONAL-522).
 */
export function useOpenDayJournal<T extends { id: string }>(
  journals$: LiveData<T[]>,
  active: boolean,
  open: (docId: string) => void
): boolean {
  const journalId = useLiveData(journals$)[0]?.id;

  useLayoutEffect(() => {
    if (active && journalId) open(journalId);
  }, [active, journalId, open]);

  return active && !journalId;
}
