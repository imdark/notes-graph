import type { CrawledItem, Crawler, CrawlResult } from './def';

export const WEB_SEARCH_VIEW_TYPE = 'websearch';

/** How often a saved search runs: each run is billed to the server's Exa key. */
export const WEB_SEARCH_REFRESH_MS = 12 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Stories older than this leave the view. */
const KEEP_MS = 30 * DAY_MS;
const KEEP_ITEMS = 50;
/** The server gives Exa up to three tries of 20 s. */
const REQUEST_TIMEOUT_MS = 70_000;

interface WebNewsReply {
  items?: Array<{
    title: string;
    url: string;
    snippet?: string;
    image?: string;
    publishedAt?: number;
  }>;
}

export function webSearchQuery(config: Record<string, unknown>): string {
  return typeof config.query === 'string' ? config.query.trim() : '';
}

/** The page's address without its fragment and tracking parameters. */
function pageId(url: string): string {
  try {
    const page = new URL(url);
    page.hash = '';
    for (const name of Array.from(page.searchParams.keys())) {
      if (/^(utm_|fbclid$|gclid$)/.test(name)) page.searchParams.delete(name);
    }
    return page.href;
  } catch {
    return url;
  }
}

/**
 * The view's stories after a run: a run returns only what was published since
 * the last one, so they are added to the ones kept, newest first.
 */
export function addStories(
  kept: CrawledItem[],
  found: CrawledItem[],
  now = Date.now()
): CrawledItem[] {
  const byId = new Map(
    [...kept, ...found].map(item => [item.externalId, item])
  );
  return [...byId.values()]
    .filter(item => now - (item.publishedAt ?? now) <= KEEP_MS)
    .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
    .slice(0, KEEP_ITEMS);
}

/**
 * A saved web search for news: each run asks our server, which asks Exa, for
 * stories published since the last run. They come with the publisher's own
 * URL and the passages that match.
 */
export const webSearchCrawler: Crawler = {
  type: WEB_SEARCH_VIEW_TYPE,
  merge: addStories,

  async parse(input) {
    const query = input.trim();
    if (!query) throw new Error('Enter what to search the web for');
    if (query.length > 200) {
      throw new Error('A web search can be at most 200 characters');
    }
    return { config: { query }, name: query };
  },

  async crawl(config, context): Promise<CrawlResult> {
    const query = webSearchQuery(config);
    if (!query) throw new Error('This web search has lost its query');
    if (!context?.serverFetch) {
      throw new Error(
        'Web search runs on a server, and this workspace is local.'
      );
    }
    const now = Date.now();
    const res = await context.serverFetch('/api/notes/discover/web-search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, since: context.lastCrawledAt ?? null }),
      timeout: REQUEST_TIMEOUT_MS,
    });
    const { items = [] } = (await res.json()) as WebNewsReply;
    return {
      items: items.map(item => ({
        externalId: pageId(item.url),
        title: item.title,
        url: item.url,
        snippet: item.snippet,
        thumbnail: item.image,
        // An undated story counts from when it was found, so it ages out too.
        publishedAt: item.publishedAt ?? now,
      })),
    };
  },
};
