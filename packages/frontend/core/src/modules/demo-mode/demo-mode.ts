import type { AuthAccountInfo } from '../cloud/entities/session';

/**
 * Demo mode lays the app out for screen recording: a fixed frame, and no
 * account email, avatar or other workspace names on screen.
 *
 * The frame is in CSS pixels: 1920×1080 at a 125% zoom. The zoom itself is
 * the browser's (Ctrl/Cmd + twice in Chrome, or a recorder's device scale
 * factor of 1.25), not CSS `zoom`: the popovers and the editor place things
 * from getBoundingClientRect, which CSS zoom would put out of step with the
 * page.
 */
export const DEMO_FRAME = { width: 1536, height: 864, zoom: 1.25 } as const;

/** Shown in place of the account's name. */
export const DEMO_ACCOUNT_NAME = 'Demo';

const STORAGE_KEY = 'notesgraph-demo-mode';

type SessionStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * `?demo=1` turns demo mode on for the tab and `?demo=0` turns it off; a URL
 * with neither keeps what the tab had, since in-app links drop the query.
 */
export function resolveDemoMode(
  search: string,
  storage: SessionStore | null
): boolean {
  const param = new URLSearchParams(search).get('demo');
  if (param === '1') {
    storage?.setItem(STORAGE_KEY, '1');
    return true;
  }
  if (param === '0') {
    storage?.removeItem(STORAGE_KEY);
    return false;
  }
  return storage?.getItem(STORAGE_KEY) === '1';
}

export function isDemoMode(): boolean {
  if (typeof window === 'undefined') return false;
  let storage: SessionStore | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    // storage blocked: the query alone decides
  }
  return resolveDemoMode(window.location.search, storage);
}

/**
 * The account as demo mode shows it: no email or avatar, and a stand-in
 * name. For display only; anything that acts on the account (deleting it,
 * sending it mail) must use the real one.
 */
export function maskAccountForDemo<
  T extends Pick<AuthAccountInfo, 'label' | 'email' | 'avatar'>,
>(account: T | null | undefined) {
  if (!account) return account;
  return {
    ...account,
    label: DEMO_ACCOUNT_NAME,
    email: undefined,
    avatar: null,
  };
}

/** Demo mode lists only the open workspace, so no other names show. */
export function visibleWorkspaces<T extends { id: string }>(
  workspaces: T[],
  currentId: string | undefined,
  demo = isDemoMode()
) {
  return demo
    ? workspaces.filter(workspace => workspace.id === currentId)
    : workspaces;
}
