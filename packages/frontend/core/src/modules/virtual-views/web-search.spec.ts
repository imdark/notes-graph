/**
 * @vitest-environment happy-dom
 */
import { Framework } from '@notesgraph/infra';
import { of } from 'rxjs';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { AutomationsService } from '../agents/services/automations';
import { WorkspaceServerService } from '../cloud/services/workspace-server';
import { DocsService } from '../doc';
import { FeatureFlagService } from '../feature-flag';
import { WorkspaceService } from '../workspace';
import type { CrawledItem } from './crawlers';
import {
  addStories,
  WEB_SEARCH_REFRESH_MS,
  WEB_SEARCH_VIEW_TYPE,
} from './crawlers/web-search';
import { VirtualViews } from './entities/virtual-views';
import { VirtualViewsService } from './services/virtual-views';
import {
  type VirtualItem,
  type VirtualView,
  VirtualViewsStore,
} from './stores/virtual-views';
import { WHATSAPP_REFRESH_MS, WHATSAPP_VIEW_TYPE } from './whatsapp';

const DAY = 24 * 60 * 60 * 1000;

const story = (externalId: string, publishedAt?: number): CrawledItem => ({
  externalId,
  title: externalId,
  url: externalId,
  publishedAt,
});

describe('addStories', () => {
  test('adds what a run found to what was kept, newest first', () => {
    const now = 100 * DAY;
    const out = addStories(
      [story('a', now - 3), story('b', now - 5)],
      [story('b', now - 5), story('c', now - 1)],
      now
    );
    expect(out.map(s => s.externalId)).toEqual(['c', 'a', 'b']);
  });

  test('drops stories over 30 days old, and keeps at most 50', () => {
    const now = 100 * DAY;
    expect(addStories([story('old', now - 31 * DAY)], [], now)).toEqual([]);
    const many = Array.from({ length: 60 }, (_, i) => story(`s${i}`, now - i));
    const out = addStories(many, [], now);
    expect(out).toHaveLength(50);
    expect(out[0].externalId).toBe('s0');
  });
});

/** The service over an in-memory store and a fake server. */
function setup(answer: () => Promise<unknown>, flag = true) {
  const views = new Map<string, VirtualView>();
  let items: VirtualItem[] = [];
  const store = {
    createView: (input: Omit<VirtualView, 'id' | 'createdAt'>) => {
      const view = { ...input, id: `v${views.size + 1}`, createdAt: 0 };
      views.set(view.id, view);
      return view;
    },
    watchViews: () => of([]),
    getView: (id: string) => views.get(id) ?? null,
    listViews: () => [...views.values()],
    updateView: (id: string, patch: Partial<VirtualView>) => {
      const view = views.get(id);
      if (view) views.set(id, { ...view, ...patch });
    },
    deleteView: (id: string) => {
      views.delete(id);
      items = items.filter(item => item.viewId !== id);
    },
    listItems: (viewId: string) => items.filter(i => i.viewId === viewId),
    replaceItems: (viewId: string, next: CrawledItem[]) => {
      items = [
        ...items.filter(i => i.viewId !== viewId),
        ...next.map(i => ({ ...i, id: `${viewId}:${i.externalId}`, viewId })),
      ];
    },
  };
  const searches: { query: string; since: number | null }[] = [];
  const shared: string[][] = [];
  const fetch = vi.fn(async (path: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (path === '/api/notes/discover/topics') {
      shared.push(body.webTopics);
      return new Response('{}');
    }
    expect(path).toBe('/api/notes/discover/web-search');
    searches.push(body);
    return new Response(JSON.stringify({ items: await answer() }));
  });
  const framework = new Framework();
  framework
    .store(VirtualViewsStore, store as any)
    .service(AutomationsService, {} as any)
    .service(WorkspaceServerService, {
      server: { scope: { get: () => ({ fetch }) } },
    } as any)
    .service(FeatureFlagService, {
      flags: { enable_web_search_view: { value: flag } },
    } as any)
    .service(DocsService, {} as any)
    .service(WorkspaceService, {} as any)
    .entity(VirtualViews, [VirtualViewsStore])
    .service(VirtualViewsService, [
      VirtualViewsStore,
      AutomationsService,
      WorkspaceServerService,
      FeatureFlagService,
      DocsService,
      WorkspaceService,
    ]);
  const service = framework.provider().get(VirtualViewsService);
  return { service, views, searches, shared, items: () => items };
}

const found = (url: string) => ({ title: url, url, publishedAt: Date.now() });
const settled = (views: Map<string, VirtualView>, id: string) =>
  vi.waitFor(() => {
    const view = views.get(id);
    expect(view?.lastCrawledAt || view?.lastError).toBeTruthy();
  });

describe('a saved web search', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  test('asks for what is new since its last run, and adds it', async () => {
    let n = 0;
    const s = setup(async () => [found(`https://a.test/${++n}?utm_source=x`)]);
    const id = await s.service.addView(WEB_SEARCH_VIEW_TYPE, ' Rust ');
    await settled(s.views, id);
    const firstRun = s.views.get(id)?.lastCrawledAt;
    await s.service.crawl(id);
    expect(s.searches).toEqual([
      { query: 'Rust', since: null },
      { query: 'Rust', since: firstRun },
    ]);
    expect(
      s
        .items()
        .map(i => i.externalId)
        .sort()
    ).toEqual(['https://a.test/1', 'https://a.test/2']);
  });

  test('is saved once per query, and the server is told the topics', async () => {
    const s = setup(async () => []);
    const id = await s.service.addView(WEB_SEARCH_VIEW_TYPE, 'Rust');
    expect(await s.service.addView(WEB_SEARCH_VIEW_TYPE, 'rust')).toBe(id);
    await settled(s.views, id);
    s.service.deleteView(id);
    expect(s.shared).toEqual([['Rust'], []]);
  });

  test('runs when due, and not again right after a failure', async () => {
    let fail = false;
    const s = setup(async () => {
      if (fail) throw new Error('Exa is down');
      return [found('https://a.test/1')];
    });
    const id = await s.service.addView(WEB_SEARCH_VIEW_TYPE, 'Rust');
    await settled(s.views, id);
    await s.service.refreshWebSearches();
    expect(s.searches).toHaveLength(1);

    const later = Date.now() + WEB_SEARCH_REFRESH_MS + 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    fail = true;
    await s.service.refreshWebSearches();
    await s.service.refreshWebSearches();
    expect(s.searches).toHaveLength(2);
    expect(s.views.get(id)?.lastError).toBe('Exa is down');
    // what it found before stays
    expect(s.items()).toHaveLength(1);
    clock.mockRestore();
  });

  test('two refreshes at once make one search', async () => {
    const s = setup(async () => []);
    const id = await s.service.addView(WEB_SEARCH_VIEW_TYPE, 'Rust');
    await Promise.all([s.service.crawl(id), s.service.crawl(id)]);
    expect(s.searches).toHaveLength(1);
  });

  test('deleted while it runs, it leaves no stories behind', async () => {
    let finish = (_: unknown) => {};
    const s = setup(() => new Promise(resolve => (finish = resolve)));
    const id = await s.service.addView(WEB_SEARCH_VIEW_TYPE, 'Rust');
    const run = s.service.crawl(id);
    await vi.waitFor(() => expect(s.searches).toHaveLength(1));
    s.service.deleteView(id);
    finish([found('https://a.test/1')]);
    await run;
    expect(s.items()).toEqual([]);
  });

  test('does not run on its own with the flag off', async () => {
    const s = setup(async () => [], false);
    s.views.set('v9', {
      id: 'v9',
      type: WEB_SEARCH_VIEW_TYPE,
      name: 'Rust',
      config: { query: 'Rust' },
      createdAt: 0,
    });
    await s.service.refreshWebSearches();
    expect(s.searches).toHaveLength(0);
  });
});

describe('the check of an open sidebar', () => {
  /** Whether a WhatsApp view read `ago` ms ago is read again. */
  const readsAgain = async (ago: number) => {
    const { service } = setup(async () => []);
    const crawl = vi.spyOn(service, 'crawl').mockResolvedValue();
    const view: VirtualView = {
      id: 'v1',
      type: WHATSAPP_VIEW_TYPE,
      name: 'WhatsApp',
      config: {},
      createdAt: 0,
      lastCrawledAt: Date.now() - ago,
    };
    vi.spyOn(service.views.views$, 'value', 'get').mockReturnValue([view]);
    await service.refreshStale();
    return crawl.mock.calls.length > 0;
  };

  test('reads WhatsApp every time, though the last read ended after its check', async () => {
    expect(await readsAgain(WHATSAPP_REFRESH_MS - 20_000)).toBe(true);
  });

  test('leaves WhatsApp alone when it was read just now', async () => {
    expect(await readsAgain(20_000)).toBe(false);
  });
});
