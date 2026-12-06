import type { Doc as YDoc, Map as YMap } from 'yjs';

import { NON_EDIT_ORIGIN } from '../doc/utils/edit-origin';
import { SITE_MAP_KEY, type SiteManifest } from './publish-site-types';

/**
 * Read/write the site descriptor on a doc's own CRDT (`yDoc`). This map is the
 * *only* channel that reaches an anonymous visitor — the public-doc endpoint
 * streams the doc binary, so whatever lives here ships with it. Doc *properties*
 * (local ORM) never do.
 *
 * Layout of the `notesgraph:site` Y.Map:
 *  - `root`     — id of the site's root doc (present on every page in the site)
 *  - `manifest` — JSON {@link SiteManifest} (present on the root doc only)
 */

const siteMap = (yDoc: YDoc): YMap<string> => yDoc.getMap<string>(SITE_MAP_KEY);

/**
 * Site data is bookkeeping, not the user's content, so every write is tagged
 * {@link NON_EDIT_ORIGIN}: it still syncs, but it doesn't stamp the doc's
 * "Updated" time. Auto-publish re-syncs the site on every workspace init and
 * the manifest lists every page's title, so renaming one page rewrites the
 * manifest on all of them; counted as edits, that moved every published note
 * to the top of "Recent" each day the app was opened.
 *
 * The writes are also skipped when the stored value already matches
 * (`Y.Map.set` of an identical value still makes a new CRDT item), so a
 * re-sync with nothing changed sends no update to the server.
 */

/** Root doc: write the full manifest + mark itself as its own site root. */
export function writeSiteManifest(yDoc: YDoc, manifest: SiteManifest): void {
  const map = siteMap(yDoc);
  const json = JSON.stringify(manifest);
  if (map.get('root') === manifest.rootId && map.get('manifest') === json) {
    return;
  }
  yDoc.transact(() => {
    map.set('root', manifest.rootId);
    map.set('manifest', json);
  }, NON_EDIT_ORIGIN);
}

/** Descendant page: point back to the site root (no manifest copy). */
export function writeSitePointer(yDoc: YDoc, rootId: string): void {
  const map = siteMap(yDoc);
  if (map.get('root') === rootId) {
    return;
  }
  yDoc.transact(() => {
    map.set('root', rootId);
  }, NON_EDIT_ORIGIN);
}

/** Remove all site data from a doc (on unpublish / removal from a site). */
export function clearSiteData(yDoc: YDoc): void {
  const map = siteMap(yDoc);
  if (!map.has('root') && !map.has('manifest')) {
    return;
  }
  yDoc.transact(() => {
    map.delete('root');
    map.delete('manifest');
  }, NON_EDIT_ORIGIN);
}

/**
 * A page's children in a fixed order: by title, then id. The link index
 * returns refs in arbitrary order, and without this each re-sync could build
 * a different manifest for the same subtree and rewrite it on every page.
 */
export function sortSiteChildren<T extends { docId: string; title: string }>(
  refs: readonly T[]
): T[] {
  return [...refs].sort(
    (a, b) =>
      a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) ||
      (a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0)
  );
}

/** The site root this doc belongs to, if any (works on root + descendants). */
export function readSiteRootId(yDoc: YDoc): string | null {
  return siteMap(yDoc).get('root') ?? null;
}

/** The full manifest, if this doc is a site root; null otherwise. */
export function readSiteManifest(yDoc: YDoc): SiteManifest | null {
  const raw = siteMap(yDoc).get('manifest');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SiteManifest;
    return parsed?.version === 1 && Array.isArray(parsed.pages) ? parsed : null;
  } catch {
    return null;
  }
}
