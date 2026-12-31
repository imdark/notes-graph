/**
 * The article on a page, as markdown, for agents, automations, Discover's
 * "Save as note" and the web clipper (/clip/read). Pages are fetched through
 * publicFetch, so a URL can't reach this machine or its network. Pages built
 * by JavaScript aren't rendered: a browser would load whatever they ask for,
 * past that check.
 */
import { extractArchive } from '@notesgraph/link-card';
import {
  publicFetch,
  type PublicReply,
  RefusedError,
  TooLargeError,
} from '@notesgraph/link-card/public-fetch';

export const DEFAULT_READ_CHARS = 3000;
export const MAX_READ_CHARS = 100_000;
export const MAX_READ_URLS = 10;

export interface ReadOptions {
  /** The most markdown to return for each page. */
  maxCharacters?: number;
  /** Keep the images, each where the page has it. */
  images?: boolean;
}

export interface ReadPage {
  /** As asked for. */
  url: string;
  /** The page it came from, after redirects. */
  finalUrl: string;
  title: string;
  markdown: string;
  /** Length of the whole markdown, before it was cut. */
  characters: number;
  truncated: boolean;
  /** False for a home page, an app or a list of links. */
  isArticle: boolean;
}

export interface ReadFailure {
  url: string;
  /** "Error fetching <url>: <reason>" */
  error: string;
}

type PageReply = Pick<PublicReply, 'status' | 'finalUrl' | 'headers' | 'body'>;

export interface ReadDeps {
  fetchPage?: (url: string) => Promise<PageReply>;
  /**
   * The address behind an aggregator's link (Google News), null when it
   * can't be told, and the URL itself for any other.
   */
  resolveUrl?: (url: string) => Promise<string | null>;
}

// Not the previews' Safari one: Wikipedia and the Guardian refuse a client
// that says it is a browser and isn't, and answer one that doesn't.
const READER_UA = 'Mozilla/5.0 (compatible; PageReader/1.0)';

const READ_TIMEOUT_MS = 20_000;
const READ_MAX_BYTES = 5_000_000;

/** Why a page wasn't read, in words fit for whoever asked for it. */
export class PageError extends Error {}

function fetchReason(err: unknown): string {
  if (err instanceof RefusedError) {
    return /^(a|not a) /.test(err.message) ? `it is ${err.message}` : err.message;
  }
  if (err instanceof TooLargeError) {
    return `it is larger than ${READ_MAX_BYTES / 1_000_000} MB`;
  }
  if (err instanceof Error && err.name === 'TimeoutError') {
    return `it took longer than ${READ_TIMEOUT_MS / 1000} seconds`;
  }
  if (err instanceof Error && err.message.endsWith('redirects')) {
    return `it has ${err.message}`;
  }
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return `the connection failed${typeof code === 'string' ? ` (${code})` : ''}`;
}

const fetchPublicPage = (url: string) =>
  publicFetch(url, {
    timeoutMs: READ_TIMEOUT_MS,
    maxBytes: READ_MAX_BYTES,
    headers: {
      'user-agent': READER_UA,
      accept: 'text/html,application/xhtml+xml,text/*;q=0.9,*/*;q=0.5',
      'accept-language': 'en;q=0.9,*;q=0.5',
    },
  }).catch((err: unknown) => {
    throw new PageError(fetchReason(err));
  });

/** The body as text, in the charset its header or its own meta tag names. */
export function decodeBody(body: Buffer, contentType: string): string {
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(
      body.subarray(0, 4096).toString('latin1')
    )?.[1] ??
    'utf-8';
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return body.toString('utf8');
  }
}

/** Cuts at a line or a word where one is near the limit. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const at = Math.max(head.lastIndexOf('\n'), head.lastIndexOf(' '));
  return (at > max * 0.8 ? head.slice(0, at) : head).trimEnd();
}

function limitOf(maxCharacters: number | undefined): number {
  return Number.isFinite(maxCharacters) && Number(maxCharacters) > 0
    ? Math.min(Math.floor(Number(maxCharacters)), MAX_READ_CHARS)
    : DEFAULT_READ_CHARS;
}

/** A page's HTML as its article, whoever fetched it. */
export function readHtml(
  url: string,
  html: string,
  options: ReadOptions = {},
  finalUrl = url
): ReadPage {
  const { title, markdown, isArticle } = extractArchive(html, finalUrl, {
    markdownImages: options.images,
  });
  const kept = cut(markdown, limitOf(options.maxCharacters));
  return {
    url,
    finalUrl,
    title,
    markdown: kept,
    characters: markdown.length,
    truncated: kept.length < markdown.length,
    isArticle,
  };
}

async function readPage(
  url: string,
  options: ReadOptions,
  deps: ReadDeps
): Promise<ReadPage> {
  const target = deps.resolveUrl ? await deps.resolveUrl(url) : url;
  if (!target) {
    throw new PageError("Google News didn't give the article's address");
  }
  const res = await (deps.fetchPage ?? fetchPublicPage)(target);
  if (res.status < 200 || res.status >= 300) {
    throw new PageError(`HTTP ${res.status}`);
  }
  const contentType = res.headers.get('content-type') ?? '';
  const type = contentType.split(';')[0].trim().toLowerCase();
  if (!type || type === 'text/html' || type === 'application/xhtml+xml') {
    const page = readHtml(
      url,
      decodeBody(res.body, contentType),
      options,
      res.finalUrl
    );
    if (!page.markdown) throw new PageError('it has no readable text');
    return page;
  }
  if (!/^text\/|[/+](json|xml|yaml)$/.test(type)) {
    throw new PageError(`it is not a web page (${type})`);
  }
  const text = decodeBody(res.body, contentType).trim();
  const kept = cut(text, limitOf(options.maxCharacters));
  return {
    url,
    finalUrl: res.finalUrl,
    title: '',
    markdown: kept,
    characters: text.length,
    truncated: kept.length < text.length,
    isArticle: false,
  };
}

/** Reads each page; one that fails has its reason and doesn't stop the rest. */
export function readPages(
  urls: string[],
  options: ReadOptions = {},
  deps: ReadDeps = {}
): Promise<(ReadPage | ReadFailure)[]> {
  return Promise.all(
    urls.map(url =>
      readPage(url, options, deps).catch((err: unknown): ReadFailure => {
        // Only a reason written for the reader; anything else is ours.
        if (!(err instanceof PageError)) console.error(err);
        const reason =
          err instanceof PageError
            ? err.message
            : 'the page could not be read';
        return { url, error: `Error fetching ${url}: ${reason}` };
      })
    )
  );
}
