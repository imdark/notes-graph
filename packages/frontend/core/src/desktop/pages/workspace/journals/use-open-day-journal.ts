import type { LiveData } from '@notesgraph/infra';
import { useLayoutEffect, useState } from 'react';

/**
 * The /journals route opens the day's journal when it has one, and shows the
 * "No Journal" placeholder when it hasn't. Returns whether to show the
 * placeholder. `active` is false once the route has moved on.
 */
export function useOpenDayJournal<T extends { id: string }>(
  journals$: LiveData<T[]>,
  active: boolean,
  open: (docId: string) => void
): boolean {
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    if (!active) return;
    const docs = journals$.value;
    if (docs.length === 0) {
      setReady(true);
      return;
    }
    open(docs[0].id);
  }, [active, journals$, open]);

  return ready;
}
