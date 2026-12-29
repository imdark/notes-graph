import { Body, Controller, HttpCode, Logger, Post } from '@nestjs/common';
import Exa from 'exa-js';

import {
  BadRequest,
  Cache,
  Config,
  CopilotProviderSideError,
  Throttle,
  TooManyRequest,
} from '../../base';
import type { CurrentUser as CurrentUserType } from '../auth';
import { CurrentUser } from '../auth';

/**
 * News for one saved web search, from Exa: the publisher's own URLs, each
 * with the passages that match. Called by the "Web search" virtual view
 * (frontend virtual-views/crawlers/web-search.ts), which keeps the schedule.
 *
 * Exa's Monitors API runs searches on a schedule itself, but it only delivers
 * to a public webhook and documents neither a news category nor a date
 * filter, so this asks the search API instead.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back a search with no earlier run looks. */
const FIRST_RUN_MS = 7 * DAY_MS;
/** The furthest back any search looks. */
const MAX_LOOKBACK_MS = 30 * DAY_MS;
/** Stories are often indexed hours after the time they carry. */
const LATE_INDEX_MS = 12 * 60 * 60 * 1000;
/** Exa's price for a search covers this many results. */
const RESULTS = 10;
const HIGHLIGHT_CHARS = 400;

const MAX_QUERY_CHARS = 200;
const ATTEMPT_TIMEOUT_MS = 20_000;
const RETRY_DELAYS_MS = [1000, 2000];
const RETRY_STATUSES = new Set([500, 502, 503, 504]);

const CACHE_TTL_MS = 30 * 60 * 1000;
/** Searches a user can make in a day: each one is billed to the server's key. */
export const DAILY_SEARCHES = 200;

export interface WebNewsItem {
  title: string;
  url: string;
  snippet?: string;
  image?: string;
  /** Epoch ms. */
  publishedAt?: number;
}

interface ExaNewsResult {
  title?: string | null;
  url: string;
  publishedDate?: string;
  image?: string;
  highlights?: string[];
}

export type NewsSearch = (
  query: string,
  from: Date
) => Promise<{ results: ExaNewsResult[] }>;

/**
 * The published-after date for a search last run at `since`. It is a whole
 * UTC day, because many stories carry only a date and read as midnight: a
 * cut-off at the exact time of the last run would drop them.
 */
export function publishedAfter(since: number | null, now: number): Date {
  const from =
    since === null ? now - FIRST_RUN_MS : Math.min(since, now) - LATE_INDEX_MS;
  const bounded = Math.max(from, now - MAX_LOOKBACK_MS);
  return new Date(Math.floor(bounded / DAY_MS) * DAY_MS);
}

export function toNewsItems(results: ExaNewsResult[]): WebNewsItem[] {
  const items: WebNewsItem[] = [];
  for (const result of results) {
    const title = result.title?.trim();
    if (!title || !/^https?:\/\//.test(result.url)) continue;
    const snippet = result.highlights
      ?.join(' … ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, HIGHLIGHT_CHARS);
    const publishedAt = result.publishedDate
      ? Date.parse(result.publishedDate)
      : NaN;
    items.push({
      title,
      url: result.url,
      ...(snippet ? { snippet } : {}),
      ...(result.image && /^https?:\/\//.test(result.image)
        ? { image: result.image }
        : {}),
      ...(Number.isFinite(publishedAt) ? { publishedAt } : {}),
    });
  }
  return items;
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`no answer in ${ms / 1000} s`)),
          ms
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Run the search, again after a short wait when Exa answers with a 5xx. */
export async function searchWithRetry(
  search: NewsSearch,
  query: string,
  from: Date,
  delays = RETRY_DELAYS_MS
): Promise<WebNewsItem[]> {
  for (let attempt = 0; ; attempt++) {
    try {
      const { results } = await withTimeout(
        search(query, from),
        ATTEMPT_TIMEOUT_MS
      );
      return toNewsItems(results);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (
        attempt >= delays.length ||
        status === undefined ||
        !RETRY_STATUSES.has(status)
      ) {
        throw err;
      }
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));
    }
  }
}

export function parseRequest(body: { query?: unknown; since?: unknown }): {
  query: string;
  since: number | null;
} {
  const query = typeof body?.query === 'string' ? body.query.trim() : '';
  if (!query || query.length > MAX_QUERY_CHARS) {
    throw new BadRequest(`query must be 1-${MAX_QUERY_CHARS} characters`);
  }
  const since = body.since ?? null;
  if (since !== null && (typeof since !== 'number' || !(since > 0))) {
    throw new BadRequest('since must be a time in epoch ms');
  }
  return { query, since };
}

@Controller('/api/notes/discover')
export class WebNewsController {
  private readonly logger = new Logger(WebNewsController.name);

  constructor(
    private readonly config: Config,
    private readonly cache: Cache
  ) {}

  /** `since` is when the caller last ran this search, or null for the first. */
  @Post('/web-search')
  @HttpCode(200)
  @Throttle('default', { limit: 60, ttl: 60_000 })
  async webSearch(
    @CurrentUser() user: CurrentUserType,
    @Body() body: { query?: unknown; since?: unknown }
  ): Promise<{ items: WebNewsItem[] }> {
    const { query, since } = parseRequest(body);
    const { key } = this.config.copilot.exa;
    if (!key) {
      throw new BadRequest(
        'Web search is not set up on this server: it has no Exa key.'
      );
    }

    const from = publishedAfter(since, Date.now());
    const cacheKey = `web-news:${from.toISOString().slice(0, 10)}:${query.toLowerCase()}`;
    const cached = await this.cache.get<WebNewsItem[]>(cacheKey);
    if (cached) return { items: cached };

    await this.countSearch(user.id);
    let items: WebNewsItem[];
    try {
      items = await searchWithRetry(this.exaSearch(key), query, from);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Exa news search failed: ${message}`);
      // Not a NetworkError: the app replaces the message of a 504.
      throw new CopilotProviderSideError(
        { provider: 'exa', kind: 'web_search', message },
        `Exa could not search: ${message}`
      );
    }
    await this.cache.set(cacheKey, items, { ttl: CACHE_TTL_MS });
    return { items };
  }

  private exaSearch(key: string): NewsSearch {
    const exa = new Exa(key);
    return (query, from) =>
      exa.search(query, {
        type: 'auto',
        category: 'news',
        numResults: RESULTS,
        startPublishedDate: from.toISOString(),
        contents: { highlights: { maxCharacters: HIGHLIGHT_CHARS } },
      });
  }

  private async countSearch(userId: string) {
    const key = `web-news-count:${userId}:${new Date().toISOString().slice(0, 10)}`;
    const count = await this.cache.increase(key);
    if (count === 1) await this.cache.expire(key, DAY_MS);
    if (count > DAILY_SEARCHES) {
      throw new TooManyRequest(
        `You have used today's ${DAILY_SEARCHES} web searches.`
      );
    }
  }
}
