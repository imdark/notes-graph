/* eslint-disable rxjs/finnish -- fakes of the services, whose LiveData fields end in $ */
/**
 * @vitest-environment happy-dom
 */
import { Framework, LiveData } from '@notesgraph/infra';
import { type Observable, of, throwError } from 'rxjs';
import { describe, expect, test } from 'vitest';
import { Doc as YDoc, type Transaction } from 'yjs';

import { DocsService } from '../../doc';
import { isUserEdit } from '../../doc/utils/edit-origin';
import { DocsSearchService } from '../../docs-search';
import { TagService } from '../../tag';
import { WorkspaceService } from '../../workspace';
import {
  DEFAULT_SITE_THEME,
  type PublishSiteSettings,
} from '../publish-site-types';
import { PublishSiteService } from '../services/publish-site';
import { readSiteManifest } from '../site-manifest';
import { ShareStore } from '../stores/share';

const SETTINGS: PublishSiteSettings = {
  enabled: true,
  homeDocId: '',
  title: 'Site',
  theme: { ...DEFAULT_SITE_THEME },
};

/**
 * A workspace of plain Y.Docs behind just enough of DocsService /
 * DocsSearchService for PublishSiteService. `links` is the outgoing-link
 * graph; `refsOrder` decides the order the fake index returns refs in, and
 * `brokenRefs` makes the index fail for a doc (as the 8 s timeout does).
 */
function setup(links: Record<string, string[]>) {
  const ids = Object.keys(links);
  const yDocs = new Map(ids.map(id => [id, new YDoc()]));
  const userEdits = new Map(ids.map(id => [id, 0]));
  for (const [id, yDoc] of yDocs) {
    yDoc.on('afterTransaction', (t: Transaction) => {
      if (isUserEdit(t)) userEdits.set(id, (userEdits.get(id) ?? 0) + 1);
    });
  }
  const properties = new Map<string, Record<string, unknown>>();
  const records = new Map(
    ids.map(id => [
      id,
      {
        id,
        title$: new LiveData(id.toUpperCase()),
        trash$: new LiveData(false),
        get properties$() {
          return new LiveData(properties.get(id) ?? {});
        },
        setProperty: (key: string, value: unknown) =>
          properties.set(id, { ...properties.get(id), [key]: value }),
      },
    ])
  );
  const state = {
    refsOrder: 'forward' as 'forward' | 'reverse',
    brokenRefs: new Set<string>(),
  };
  const revoked: string[] = [];

  const docsService = {
    list: {
      doc$: (id: string) => new LiveData(records.get(id)),
      get docs$() {
        return new LiveData([...records.values()]);
      },
    },
    open: (id: string) => ({
      doc: {
        yDoc: yDocs.get(id),
        addPriorityLoad: () => () => {},
        waitForSyncReady: () => Promise.resolve(),
      },
      release: () => {},
    }),
  };
  const docsSearch = {
    watchRefsFrom: (id: string): Observable<{ docId: string }[]> => {
      if (state.brokenRefs.has(id))
        return throwError(() => new Error('timeout'));
      const refs = (links[id] ?? []).map(docId => ({ docId }));
      return of(state.refsOrder === 'forward' ? refs : refs.reverse());
    },
  };
  const tagService = {
    tagList: { tagsByPageId$: () => new LiveData([]) },
  };
  const shareStore = {
    enableSharePage: () => Promise.resolve(),
    disableSharePage: (_ws: string, id: string) => {
      revoked.push(id);
      return Promise.resolve();
    },
  };
  const workspaceService = { workspace: { id: 'ws' } };

  const framework = new Framework();
  framework
    .service(WorkspaceService, workspaceService as any)
    .service(DocsService, docsService as any)
    .service(DocsSearchService, docsSearch as any)
    .service(TagService, tagService as any)
    .store(ShareStore, shareStore as any)
    .service(PublishSiteService, [
      WorkspaceService,
      DocsService,
      DocsSearchService,
      TagService,
      ShareStore,
    ]);
  const service = framework.provider().get(PublishSiteService);
  const resetEdits = () => ids.forEach(id => userEdits.set(id, 0));
  return { service, state, userEdits, yDocs, revoked, resetEdits };
}

const LINKS = {
  root: ['a', 'b', 'c'],
  a: ['a1', 'a2'],
  b: [],
  c: [],
  a1: [],
  a2: [],
};

describe('PublishSiteService re-sync', () => {
  test('a re-sync with nothing changed edits no page, whatever order the index returns links in', async () => {
    const { service, state, userEdits, resetEdits } = setup(LINKS);
    await service.publishSite('root', SETTINGS);
    resetEdits();

    state.refsOrder = 'reverse';
    await service.resyncSite('root');

    expect(Object.fromEntries(userEdits)).toEqual({
      root: 0,
      a: 0,
      b: 0,
      c: 0,
      a1: 0,
      a2: 0,
    });
  });

  test('a re-sync whose link lookup fails leaves the site as it was', async () => {
    const { service, state, yDocs, revoked } = setup(LINKS);
    await service.publishSite('root', SETTINGS);
    const before = readSiteManifest(yDocs.get('a')!);

    state.brokenRefs.add('a');
    await expect(service.resyncSite('root')).rejects.toThrow();

    expect(revoked).toEqual([]);
    expect(readSiteManifest(yDocs.get('a')!)).toEqual(before);
    expect(before?.pages.map(p => p.docId)).toContain('a1');
  });
});
