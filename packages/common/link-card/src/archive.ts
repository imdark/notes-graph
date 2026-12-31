import { isProbablyReaderable, Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';

import { type MdNode, nodeToMarkdown } from './markdown';

/**
 * Pull the archivable content out of a page's HTML: the images and (best-effort)
 * video URLs a viewer would see, plus the full readable text. Pure + injectable
 * — the sidecar feeds it the HTML it fetched (/clip/read), or the page as the
 * web clipper has it open, so a signed-in or JS-built page yields its real
 * content.
 *
 * Note on video: this returns direct `<video>/<source>`/`og:video` URLs only.
 * FB/LI stream video as chunked HLS/DASH behind `blob:`/signed CDN URLs, which
 * are NOT reachable here — those need authenticated client-side capture.
 */

export interface PageArchive {
  title: string;
  /** Full readable text (Readability), falling back to the body text. */
  text: string;
  /** The same content as markdown, its links absolute. */
  markdown: string;
  /** Whether it reads as an article, not a home page, app or list of links. */
  isArticle: boolean;
  /** Absolute image URLs, deduped and capped. og/twitter image first. */
  images: string[];
  /** Absolute direct-video URLs (best-effort; excludes blob:/HLS streams). */
  videos: string[];
}

const absUrl = (
  href: string | null | undefined,
  base: string
): string | null => {
  if (!href) return null;
  const v = href.trim();
  if (!v || v.startsWith('data:') || v.startsWith('blob:')) return null;
  try {
    const u = new URL(v, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
};

/** Largest candidate from a srcset ("url 320w, url2 640w" / "url 1x, url2 2x"). */
const largestFromSrcset = (srcset: string, base: string): string | null => {
  let best: string | null = null;
  let bestScore = -1;
  for (const part of srcset.split(',')) {
    const [url, size] = part.trim().split(/\s+/);
    const score = size ? parseFloat(size) || 0 : 0;
    const abs = absUrl(url, base);
    if (abs && score >= bestScore) {
      best = abs;
      bestScore = score;
    }
  }
  return best;
};

// linkedom types query results loosely (unknown); a minimal element shape lets
// us read the attributes/children we need without pulling in a full DOM lib.
interface El {
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): Iterable<El>;
  textContent: string | null;
  dataset: Record<string, string | undefined>;
}

const isTrackingPixel = (el: El): boolean => {
  const w = Number(el.getAttribute('width'));
  const h = Number(el.getAttribute('height'));
  return (w > 0 && w <= 2) || (h > 0 && h <= 2);
};

const MAX_IMAGES = 24;
const MAX_VIDEOS = 8;

interface PrepNode {
  tagName: string;
  textContent: string | null;
  parentElement: PrepNode | null;
  querySelector(selector: string): PrepNode | null;
  querySelectorAll(selector: string): Iterable<PrepNode>;
  removeAttribute(name: string): void;
  replaceWith(node: PrepNode): void;
}

/** What a code block's frame holds besides the code: a file name, "Copy". */
const MAX_FRAME_CHARS = 80;

/**
 * Keeps what Readability would throw out of a documentation page. It judges
 * by class names, so a heading with Tailwind's `scroll-m-20` goes as a
 * "scroll" widget; and a code block framed with a copy button goes as a
 * toolbar. Headings lose their classes, code blocks their frames.
 */
function keepHeadingsAndCode(document: PrepNode) {
  for (const heading of document.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    heading.removeAttribute('class');
    heading.removeAttribute('id');
  }
  for (const pre of Array.from(document.querySelectorAll('pre'))) {
    const room = (pre.textContent ?? '').length + MAX_FRAME_CHARS;
    let frame: PrepNode | null = null;
    for (
      let el = pre.parentElement;
      el &&
      /^(DIV|FIGURE|SPAN)$/i.test(el.tagName) &&
      (el.textContent ?? '').length <= room &&
      Array.from(el.querySelectorAll('pre')).length === 1 &&
      !el.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,table,img');
      el = el.parentElement
    ) {
      frame = el;
    }
    frame?.replaceWith(pre);
  }
}

/** Under this, Readability found a caption or a notice, not the content. */
const MIN_ARTICLE_CHARS = 200;

export interface ArchiveOptions {
  /** Keep the images in `markdown`, each where the page has it. */
  markdownImages?: boolean;
}

export function extractArchive(
  html: string,
  baseUrl: string,
  options: ArchiveOptions = {}
): PageArchive {
  const { document } = parseHTML(html);
  const toMarkdown = (source: string) => {
    const body = parseHTML(source).document.querySelector('body');
    return body
      ? nodeToMarkdown(body as unknown as MdNode, {
          baseUrl,
          images: options.markdownImages,
        })
      : '';
  };

  const meta = (selector: string): string | null =>
    document.querySelector(selector)?.getAttribute('content') ?? null;

  const images: string[] = [];
  const seenImg = new Set<string>();
  const pushImg = (url: string | null) => {
    if (url && !seenImg.has(url) && images.length < MAX_IMAGES) {
      seenImg.add(url);
      images.push(url);
    }
  };

  // og/twitter image(s) first — usually the post's primary media.
  pushImg(absUrl(meta('meta[property="og:image"]'), baseUrl));
  pushImg(absUrl(meta('meta[property="og:image:secure_url"]'), baseUrl));
  pushImg(absUrl(meta('meta[name="twitter:image"]'), baseUrl));

  for (const img of Array.from(
    document.querySelectorAll('img') as Iterable<El>
  )) {
    if (isTrackingPixel(img)) continue;
    const srcset = img.getAttribute('srcset');
    pushImg(
      absUrl(
        img.getAttribute('src') ?? img.dataset.src ?? img.dataset.delayedUrl,
        baseUrl
      ) ?? (srcset ? largestFromSrcset(srcset, baseUrl) : null)
    );
  }

  const videos: string[] = [];
  const seenVid = new Set<string>();
  const pushVid = (url: string | null) => {
    if (url && !seenVid.has(url) && videos.length < MAX_VIDEOS) {
      seenVid.add(url);
      videos.push(url);
    }
  };
  pushVid(
    absUrl(
      meta('meta[property="og:video:secure_url"]') ??
        meta('meta[property="og:video:url"]') ??
        meta('meta[property="og:video"]'),
      baseUrl
    )
  );
  pushVid(absUrl(meta('meta[name="twitter:player:stream"]'), baseUrl));
  for (const v of Array.from(
    document.querySelectorAll('video') as Iterable<El>
  )) {
    pushVid(absUrl(v.getAttribute('src'), baseUrl));
    for (const s of Array.from(v.querySelectorAll('source') as Iterable<El>)) {
      pushVid(absUrl(s.getAttribute('src'), baseUrl));
    }
  }

  let title = (
    meta('meta[property="og:title"]') ??
    meta('meta[name="twitter:title"]') ??
    document.querySelector('title')?.textContent ??
    ''
  )
    .replace(/\s+/g, ' ')
    .trim();

  let text = '';
  let markdown = '';
  let isArticle = false;
  try {
    // Asked first: Readability takes the document apart.
    isArticle = isProbablyReaderable(document as unknown as Document);
    keepHeadingsAndCode(document as unknown as PrepNode);
    const article = new Readability(document as unknown as Document, {
      // A code block's class names its language.
      keepClasses: true,
    }).parse() as {
      title?: string;
      textContent?: string;
      content?: string;
    } | null;
    text = (article?.textContent ?? '').trim();
    markdown = toMarkdown(
      `<html><body>${article?.content ?? ''}</body></html>`
    );
    if (!title && article?.title) title = article.title.trim();
  } catch {
    /* fall through to body text */
  }
  if (text.length < MIN_ARTICLE_CHARS) {
    isArticle = false;
    const body = document.querySelector('body')?.textContent ?? '';
    const bodyText = body.replace(/\s+/g, ' ').trim();
    if (bodyText.length > text.length) {
      text = bodyText;
      markdown = toMarkdown(html);
    }
  }

  return { title, text, markdown, isArticle, images, videos };
}

/** Hostnames whose posts are link-rot-prone → offer to archive on clip. */
const ARCHIVE_HOSTS = [
  'linkedin.com',
  'lnkd.in',
  'facebook.com',
  'fb.com',
  'fb.watch',
];

export function isArchivableSocialUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase();
    return ARCHIVE_HOSTS.some(h => host === h || host.endsWith('.' + h));
  } catch {
    return false;
  }
}
