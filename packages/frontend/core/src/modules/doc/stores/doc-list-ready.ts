import {
  distinctUntilChanged,
  map,
  merge,
  type Observable,
  scan,
  startWith,
  timer,
} from 'rxjs';

/**
 * How long a note list that hasn't reached the server is trusted anyway: a
 * connection that neither connects nor fails would otherwise keep a missing
 * note on its loading screen for good.
 */
export const DOC_LIST_READY_FALLBACK_MS = 10_000;

interface RootDocSyncState {
  synced: boolean;
  syncing: boolean;
  syncRetrying: boolean;
  syncErrorMessage: string | null;
}

/**
 * Whether the workspace's list of notes can be believed when a note is missing
 * from it, from the sync state of the root doc that holds the list.
 *
 * `synced` alone is no answer: before the root doc first reaches the server
 * it has no sync work queued, so it reads as synced while the list is still
 * what this device last saw. A note made elsewhere since (a clip from the
 * extension, an agent's note) then shows as not found until the server's
 * copy arrives. So the list is ready once the root doc is synced with the
 * server, or the server can't be reached (retrying, an error), or after
 * DOC_LIST_READY_FALLBACK_MS. Once ready it stays ready: a note added later
 * shows up in the list as it arrives.
 */
export function docListReady(
  rootState$: Observable<RootDocSyncState>,
  fallbackMs = DOC_LIST_READY_FALLBACK_MS
): Observable<boolean> {
  return merge(
    rootState$.pipe(
      map(
        s =>
          s.synced &&
          (!s.syncing || s.syncRetrying || s.syncErrorMessage !== null)
      )
    ),
    timer(fallbackMs).pipe(map(() => true))
  ).pipe(
    scan((ready, now) => ready || now, false),
    startWith(false),
    distinctUntilChanged()
  );
}
