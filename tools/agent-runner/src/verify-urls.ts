/**
 * Check a research note's claims against the pages they cite, before the
 * note is written: each claim names its URL and the phrase from the page it
 * rests on, and counts as supported only when that phrase is in the page's
 * visible text. A page that is gone, a soft 404, a login wall or a redirect
 * to the site's home page is dead, whatever it says.
 *
 * Adapted from LifeOS's VerifyUrls (danielmiessler/LifeOS
 * skills/Research/Tools/VerifyUrls.ts). This runner sits on the server, so
 * it fetches only public addresses and checks every redirect, through
 * @notesgraph/safe-fetch (shared with the link-card sidecar's proxies).
 */
import { type Resolve, safeFetch } from '@notesgraph/safe-fetch';

export {
  isPrivateAddress,
  refusal,
  type Resolve,
} from '@notesgraph/safe-fetch';

export interface Claim {
  url: string;
  /** Words from the page the claim rests on, as the page has them. */
  quote: string;
  /** The claim itself, for the report. */
  claim?: string;
}

export type Verdict = 'supported' | 'not-found' | 'dead';

export interface ClaimCheck {
  url: string;
  claim?: string;
  verdict: Verdict;
  why: string;
}

/** A fetched page, as judged. */
export interface Page {
  status: number;
  /** Where it ended up after redirects. */
  finalUrl: string;
  contentType: string;
  body: string;
}

const MAX_CLAIMS = 30;
const MAX_BYTES = 3_000_000;

/**
 * The text a reader sees: no scripts, styles, tags or entities. `&amp;` is
 * decoded last, so `&amp;lt;` reads as `&lt;` and isn't decoded twice.
 */
export function visibleText(html: string): string {
  return html
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&mdash;|&ndash;/gi, '-')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Text compared loosely: case, curly quotes, dashes and spacing set aside. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/[\s ]+/g, ' ')
    .trim();
}

const SOFT_404 =
  /\b(page (was )?not found|404 (error|not found)|this page (doesn't|does not|no longer) exists?|nothing (was )?found here)\b/i;
const LOGIN_WALL =
  /\b(sign in to (continue|view|read)|log in to (continue|view|read)|subscribe to (continue|keep) reading|create (a free )?account to (continue|read))\b/i;

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
};

/** How a claim stands against the page fetched for it. */
export function judge(cited: string, page: Page, quote: string): ClaimCheck {
  const dead = (why: string): ClaimCheck => ({
    url: cited,
    verdict: 'dead',
    why,
  });
  if (page.status >= 400) return dead(`HTTP ${page.status}`);
  if (pathOf(cited) && !pathOf(page.finalUrl)) {
    return dead(`redirected to the home page (${page.finalUrl})`);
  }
  const text = /html|xml/i.test(page.contentType)
    ? visibleText(page.body)
    : page.body;
  const shown = normalize(text);
  const wanted = normalize(quote);
  if (wanted && shown.includes(wanted)) {
    return {
      url: cited,
      verdict: 'supported',
      why: 'the phrase is on the page',
    };
  }
  // A short page that says it is missing or wants a sign-in is not the page.
  if (shown.length < 3000 && SOFT_404.test(shown)) {
    return dead('the page says it was not found');
  }
  if (shown.length < 5000 && LOGIN_WALL.test(shown)) {
    return dead('the page is behind a sign-in or paywall');
  }
  if (!wanted) {
    return {
      url: cited,
      verdict: 'not-found',
      why: 'no phrase given to look for',
    };
  }
  return {
    url: cited,
    verdict: 'not-found',
    why: 'the page loads, but the phrase is not in its text',
  };
}

/** Fetch a public page, following up to five redirects and checking each. */
export async function fetchPage(
  url: string,
  fetchImpl: typeof fetch = fetch,
  resolve?: Resolve
): Promise<Page> {
  const response = await safeFetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; NotesGraph source check)',
      accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
    },
    maxBytes: MAX_BYTES,
    fetchImpl,
    resolve,
  });
  return {
    status: response.status,
    finalUrl: response.finalUrl,
    contentType: response.headers.get('content-type') ?? '',
    body: response.body.toString('utf8'),
  };
}

/**
 * Check each claim against its page; pages are fetched once each, a few
 * at a time. A page that can't be fetched makes its claims dead.
 */
export async function verifyClaims(
  claims: Claim[],
  fetchImpl: typeof fetch = fetch,
  resolve?: Resolve
): Promise<ClaimCheck[]> {
  const list = claims.slice(0, MAX_CLAIMS);
  const pages = new Map<string, Promise<Page>>();
  const pageFor = (url: string) => {
    let page = pages.get(url);
    if (!page) {
      page = fetchPage(url, fetchImpl, resolve);
      pages.set(url, page);
    }
    return page;
  };
  const results: ClaimCheck[] = [];
  const queue = [...list.entries()];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [index, claim] = next;
      let check: ClaimCheck;
      try {
        check = judge(claim.url, await pageFor(claim.url), claim.quote);
      } catch (err) {
        check = {
          url: claim.url,
          verdict: 'dead',
          why: `could not load it: ${err instanceof Error ? err.message : err}`,
        };
      }
      results[index] = claim.claim ? { ...check, claim: claim.claim } : check;
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return results;
}

/** The tool's answer: one line per claim, then what to do with each kind. */
export function report(checks: ClaimCheck[]): string {
  const mark = {
    supported: 'SUPPORTED',
    'not-found': 'NOT FOUND',
    dead: 'DEAD',
  };
  const lines = checks.map(
    (check, i) =>
      `${i + 1}. ${mark[check.verdict]}: ${check.claim ? `${check.claim} ` : ''}<${check.url}> (${check.why})`
  );
  const count = (verdict: Verdict) =>
    checks.filter(check => check.verdict === verdict).length;
  return (
    `${count('supported')} supported, ${count('not-found')} not found, ${count('dead')} dead.\n` +
    `${lines.join('\n')}\n\n` +
    'A NOT FOUND claim needs a quote that is on the page, another source, or ' +
    'a lower confidence. A DEAD source does not count: a [HIGH] claim whose ' +
    'only source is dead drops to [MED], a [MED] one to [LOW].'
  );
}
