import type { Memento } from '@notesgraph/infra';

import {
  linkCardNewsFeedEndpoint,
  linkCardNewsImageEndpoint,
} from '../../../../modules/link-card';
import {
  proxyFetchText,
  tagText,
} from '../../../../modules/virtual-views/crawlers/xml';

export interface DiscoverItem {
  /** Stable id (the article link). */
  id: string;
  title: string;
  link: string;
  source: string;
  snippet?: string;
  /** Epoch ms, if the feed gave a date. */
  publishedAt?: number;
  /** The interest topic this item came from (for records, the folder type). */
  topic: string;
  /** 'record' for an item from a virtual folder (email, Slack…); news otherwise. */
  origin?: 'news' | 'record';
  /** A record's own preview image, if its source has one (e.g. YouTube). */
  thumbnail?: string;
  /** A news item's preview image, when the shared feed already resolved it. */
  image?: string;
  /** Set for a story a saved web search found, not Google News. */
  via?: 'web';
}

const TOPICS_KEY = 'notesgraph:discover:topics';

export const DEFAULT_TOPICS = [
  'Technology',
  'Artificial intelligence',
  'Science',
];

/** Trimmed, non-empty topics, de-duplicated case-insensitively (first wins). */
export function uniqueTopics(topics: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of topics) {
    const t = raw.trim();
    const key = t.toLowerCase();
    if (t && !seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value)
    ? uniqueTopics(value.filter((t): t is string => typeof t === 'string'))
    : null;
}

/** The selection this browser last saved, or null if it never saved one. */
export function loadSavedTopics(): string[] | null {
  try {
    const raw = globalThis.localStorage?.getItem(TOPICS_KEY);
    return raw ? stringList(JSON.parse(raw)) : null;
  } catch {
    return null; // malformed storage
  }
}

/**
 * The user's selected topics as this browser last saw them. The server's copy
 * (`fetchServerTopics`) wins once it loads. The defaults apply only until the
 * user has saved a selection; an empty selection stays empty.
 */
export function loadTopics(): string[] {
  return loadSavedTopics() ?? DEFAULT_TOPICS;
}

const SERVER_TOPICS_PATH = '/api/notes/discover/topics';

/** Fetch on the signed-in server (FetchService.fetch). */
export type ServerFetch = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

/**
 * The selection saved on the server, where the morning preseed automation
 * reads it. Null when none is saved yet; throws when signed out or offline.
 */
export async function fetchServerTopics(
  fetch: ServerFetch
): Promise<string[] | null> {
  const res = await fetch(SERVER_TOPICS_PATH, { cache: 'no-store' });
  const body = (await res.json()) as { topics?: unknown };
  return stringList(body.topics);
}

export async function saveServerTopics(
  fetch: ServerFetch,
  topics: string[]
): Promise<void> {
  await fetch(SERVER_TOPICS_PATH, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ topics: uniqueTopics(topics) }),
  });
}

export function saveTopics(topics: string[]): void {
  try {
    globalThis.localStorage?.setItem(
      TOPICS_KEY,
      JSON.stringify(uniqueTopics(topics))
    );
  } catch {
    // ignore (private mode / worker)
  }
}

const TOPIC_PREFS_KEY = 'notesgraph:discover:topic-prefs';

/** What the topic picker remembers besides the selection. */
export interface TopicPrefs {
  /** Topics the user typed in, kept so one turned off can be turned back on. */
  known: string[];
  /** Suggested topics the user deleted from the list (lowercase). */
  hidden: string[];
  /** Chip colour per topic (keyed by lowercase name). */
  colors: Record<string, string>;
}

export function loadTopicPrefs(): TopicPrefs {
  const prefs: TopicPrefs = { known: [], hidden: [], colors: {} };
  try {
    const raw = globalThis.localStorage?.getItem(TOPIC_PREFS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<TopicPrefs>) : null;
    if (parsed && typeof parsed === 'object') {
      prefs.known = stringList(parsed.known) ?? [];
      prefs.hidden = stringList(parsed.hidden) ?? [];
      if (parsed.colors && typeof parsed.colors === 'object') {
        for (const [k, v] of Object.entries(parsed.colors)) {
          if (typeof v === 'string') prefs.colors[k] = v;
        }
      }
    }
  } catch {
    // ignore malformed storage
  }
  return prefs;
}

export function saveTopicPrefs(prefs: TopicPrefs): void {
  try {
    globalThis.localStorage?.setItem(TOPIC_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore (private mode / worker)
  }
}

/**
 * The topics offered in the picker: the selection first, then the user's own,
 * then suggestions (minus the ones the user deleted).
 */
export function topicOptions(
  selected: string[],
  prefs: TopicPrefs,
  suggestions: string[]
): string[] {
  const hidden = new Set(prefs.hidden);
  return uniqueTopics([
    ...selected,
    ...prefs.known,
    ...suggestions.filter(s => !hidden.has(s.trim().toLowerCase())),
  ]);
}

function googleNewsRssUrl(topic: string): string {
  const q = encodeURIComponent(topic);
  return `https://news.google.com/rss/search?q=${q}&hl=en-US&gl=US&ceid=US:en`;
}

export function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Parse the <item> entries of a Google News RSS document. */
function parseRss(xml: string, topic: string): DiscoverItem[] {
  const items: DiscoverItem[] = [];
  const parts = xml.split('<item>');
  for (let i = 1; i < parts.length; i++) {
    const body = parts[i].split('</item>')[0];
    const rawTitle = tagText(body, 'title');
    const link = tagText(body, 'link');
    if (!rawTitle || !link) continue;

    const source = tagText(body, 'source');
    const pubDate = tagText(body, 'pubDate');

    // Google News titles are "Headline - Source"; drop the trailing source.
    let title = rawTitle;
    if (source && title.endsWith(` - ${source}`)) {
      title = title.slice(0, -(source.length + 3)).trim();
    }

    // Note: Google News <description> is just the headline + source repeated,
    // so we deliberately don't surface it as a snippet.
    items.push({
      id: link,
      title,
      link,
      source: source || hostFromUrl(link),
      publishedAt: pubDate ? Date.parse(pubDate) || undefined : undefined,
      topic,
    });
  }
  return items;
}

interface SharedFeed {
  items?: Array<{
    title?: unknown;
    link?: unknown;
    source?: unknown;
    publishedAt?: unknown;
    image?: unknown;
  }>;
}

/** Items of a /clip/news-feed reply, dropping any malformed entry. */
export function sharedFeedItems(
  data: SharedFeed,
  topic: string
): DiscoverItem[] {
  const items: DiscoverItem[] = [];
  for (const raw of data.items ?? []) {
    if (typeof raw.title !== 'string' || typeof raw.link !== 'string') continue;
    items.push({
      id: raw.link,
      title: raw.title,
      link: raw.link,
      source:
        typeof raw.source === 'string' && raw.source
          ? raw.source
          : hostFromUrl(raw.link),
      publishedAt:
        typeof raw.publishedAt === 'number' ? raw.publishedAt : undefined,
      topic,
      image: typeof raw.image === 'string' ? raw.image : undefined,
    });
  }
  return items;
}

/**
 * One topic's news. The sidecar keeps each topic's feed for every client and
 * a daily automation preseeds it with images; a sidecar without that
 * endpoint (an older desktop one) is read the old way, through its RSS proxy.
 */
async function fetchTopic(topic: string): Promise<DiscoverItem[]> {
  try {
    const res = await fetch(linkCardNewsFeedEndpoint(topic));
    if (res.ok) {
      return sharedFeedItems((await res.json()) as SharedFeed, topic);
    }
  } catch {
    // fall through to the RSS proxy
  }
  return parseRss(await proxyFetchText(googleNewsRssUrl(topic)), topic);
}

/**
 * Fetch and merge the discover feed for the given interest topics. Each topic
 * is a Google News RSS search, read through the link-card sidecar (no CORS).
 * Results are de-duplicated by headline and sorted newest first. A failing
 * topic is skipped, not fatal.
 */
export async function fetchDiscoverFeed(
  topics: string[]
): Promise<DiscoverItem[]> {
  const settled = await Promise.allSettled(topics.map(fetchTopic));

  return mergeNews(
    ...settled.map(result =>
      result.status === 'fulfilled' ? result.value : []
    )
  ).slice(0, MAX_FEED_ITEMS);
}

/**
 * Lists of news as one, newest first: one item per headline (the first list
 * that has it wins).
 */
export function mergeNews(...lists: DiscoverItem[][]): DiscoverItem[] {
  const byKey = new Map<string, DiscoverItem>();
  for (const item of lists.flat()) {
    const key = item.title.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!byKey.has(key)) byKey.set(key, item);
  }

  return [...byKey.values()].sort(
    (a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0)
  );
}

/** Cap the merged feed so a broad topic set doesn't render hundreds of cards. */
const MAX_FEED_ITEMS = 80;

const FEED_CACHE_PREFIX = 'discover:feed:v1:';
/** A pulled feed stays fresh for a day; older than this we pull a new one. */
export const FEED_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * A cached feed is pulled again once it is a day old or was pulled on an
 * earlier day, so the first visit of a day shows that day's news (which the
 * daily preseed has already put on the sidecar).
 */
export function isFeedStale(fetchedAt: number, now = Date.now()): boolean {
  if (now - fetchedAt > FEED_MAX_AGE_MS) return true;
  return new Date(fetchedAt).toDateString() !== new Date(now).toDateString();
}

export interface CachedFeed {
  items: DiscoverItem[];
  fetchedAt: number;
}

/**
 * The last feed pulled for this exact topic set, with the time it was pulled.
 * Lets the page render instantly on revisit and only re-pull when the feed is
 * older than a day ("pull a new feed daily").
 */
export function loadCachedFeed(
  cache: Memento,
  topicsKey: string
): CachedFeed | null {
  const value = cache.get<CachedFeed>(FEED_CACHE_PREFIX + topicsKey);
  if (
    value &&
    Array.isArray(value.items) &&
    typeof value.fetchedAt === 'number'
  ) {
    return value;
  }
  return null;
}

export function saveCachedFeed(
  cache: Memento,
  topicsKey: string,
  items: DiscoverItem[]
): void {
  cache.set<CachedFeed>(FEED_CACHE_PREFIX + topicsKey, {
    items,
    fetchedAt: Date.now(),
  });
}

// Bump the version to invalidate old cached values (e.g. earlier sidecar-render
// URLs) when the resolution logic changes.
const CACHE_PREFIX = 'discover:image:v3:';
const inflight = new Map<string, Promise<string | null>>();

/**
 * The article's preview image. The heavy lifting (decoding the real URL,
 * reading its og:image, throttling and a shared cross-client cache) lives on
 * the sidecar's /clip/news-image; here we just call it and keep a thin
 * per-client GlobalCache so a repeat visit doesn't even round-trip. Only
 * successes are persisted; misses return null and retry next visit. Returns
 * null when there is no image.
 */
export async function fetchCardImage(
  item: DiscoverItem,
  cache: Memento
): Promise<string | null> {
  const key = CACHE_PREFIX + item.id;
  const cached = cache.get<string>(key);
  if (cached !== undefined) return cached;
  if (item.image) {
    cache.set(key, item.image);
    return item.image;
  }

  let pending = inflight.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(
          linkCardNewsImageEndpoint(item.title, item.source, item.link)
        );
        if (!res.ok) return null;
        const data = (await res.json()) as { image?: string | null };
        return data.image ?? null;
      } catch {
        return null;
      }
    })()
      .then(img => {
        if (img) cache.set(key, img);
        return img;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  return pending;
}
