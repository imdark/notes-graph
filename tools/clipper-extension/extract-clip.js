/**
 * Extract the current page's archivable content from the LIVE DOM. Injected as a
 * plain content script (defines a global `extractClip`) so it needs no imports
 * and no page CSP exceptions. Running inside the user's own authenticated tab is
 * the whole point: LinkedIn/Facebook content a server crawler can't see is fully
 * visible here.
 *
 * The DOM-reading logic mirrors the server-side, unit-tested extractor in
 * packages/common/link-card/src/archive.ts.
 */
function extractClip(opts) {
  const MAX_IMAGES = 24;
  const MAX_VIDEOS = 8;
  const base = location.href;

  function absUrl(href) {
    if (!href) return null;
    const v = String(href).trim();
    if (!v || v.indexOf('data:') === 0 || v.indexOf('blob:') === 0) return null;
    try {
      const u = new URL(v, base);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
    } catch {
      return null;
    }
  }

  function largestFromSrcset(srcset) {
    let best = null;
    let bestScore = -1;
    String(srcset)
      .split(',')
      .forEach(function (part) {
        const bits = part.trim().split(/\s+/);
        const score = bits[1] ? parseFloat(bits[1]) || 0 : 0;
        const abs = absUrl(bits[0]);
        if (abs && score >= bestScore) {
          best = abs;
          bestScore = score;
        }
      });
    return best;
  }

  function meta(sel) {
    const el = document.querySelector(sel);
    return el ? el.getAttribute('content') : null;
  }

  // ---- images ----
  const images = [];
  const seenImg = {};
  function pushImg(url) {
    if (url && !seenImg[url] && images.length < MAX_IMAGES) {
      seenImg[url] = 1;
      images.push(url);
    }
  }
  pushImg(absUrl(meta('meta[property="og:image"]')));
  pushImg(absUrl(meta('meta[property="og:image:secure_url"]')));
  pushImg(absUrl(meta('meta[name="twitter:image"]')));
  Array.prototype.forEach.call(
    document.querySelectorAll('img'),
    function (img) {
      const w = Number(img.getAttribute('width'));
      const h = Number(img.getAttribute('height'));
      if ((w > 0 && w <= 2) || (h > 0 && h <= 2)) return; // tracking pixel
      const srcset = img.getAttribute('srcset');
      pushImg(
        absUrl(
          img.getAttribute('src') || img.dataset.src || img.dataset.delayedUrl
        ) || (srcset ? largestFromSrcset(srcset) : null)
      );
    }
  );

  // ---- videos (direct sources only; blob:/MSE streams need the capture hook) ----
  const videos = [];
  const seenVid = {};
  function pushVid(url) {
    if (url && !seenVid[url] && videos.length < MAX_VIDEOS) {
      seenVid[url] = 1;
      videos.push(url);
    }
  }
  pushVid(
    absUrl(
      meta('meta[property="og:video:secure_url"]') ||
        meta('meta[property="og:video:url"]') ||
        meta('meta[property="og:video"]')
    )
  );
  pushVid(absUrl(meta('meta[name="twitter:player:stream"]')));
  let poster = null;
  Array.prototype.forEach.call(
    document.querySelectorAll('video'),
    function (v) {
      pushVid(absUrl(v.getAttribute('src')));
      if (!poster) poster = absUrl(v.getAttribute('poster'));
      Array.prototype.forEach.call(v.querySelectorAll('source'), function (s) {
        pushVid(absUrl(s.getAttribute('src')));
      });
    }
  );

  // ---- YouTube players (the app keeps them as players; the file can't be had) ----
  const videoEmbeds = [];
  Array.prototype.forEach.call(
    document.querySelectorAll(
      'iframe[src*="youtube.com/embed/"], iframe[src*="youtube-nocookie.com/embed/"]'
    ),
    function (frame) {
      const src = absUrl(frame.getAttribute('src'));
      if (
        src &&
        videoEmbeds.indexOf(src) < 0 &&
        videoEmbeds.length < MAX_VIDEOS
      )
        videoEmbeds.push(src);
    }
  );

  // ---- text ----
  function textOf(sel) {
    const el = document.querySelector(sel);
    return el ? (el.innerText || el.textContent || '').trim() : '';
  }
  const host = location.hostname.replace(/^(www|m|music)\./, '');
  const titleEl = document.querySelector('title');
  // A tab's title, without the unread count sites put in front: "(12) Title".
  const tabTitle = ((titleEl && titleEl.textContent) || document.title || '')
    .replace(/^\s*\(\d+\+?\)\s*/, '')
    .trim();

  // A text's first line as a title, cut at a word when it runs long.
  function firstLine(text) {
    const MAX_TITLE = 120;
    const line = String(text || '')
      .split('\n')
      .map(function (s) {
        return s.replace(/\s+/g, ' ').trim();
      })
      .find(Boolean);
    if (!line) return '';
    return line.length <= MAX_TITLE
      ? line
      : line.slice(0, MAX_TITLE).replace(/\s+\S*$/, '') + '…';
  }

  // The caption beside the video being watched: the first text in the
  // nearest block around the player that has any. The author's name there is
  // a heading, so it isn't taken for the caption.
  function facebookVideoCaption() {
    const videos = Array.prototype.slice.call(
      document.querySelectorAll('video')
    );
    const onScreen = function (v) {
      const r = v.getBoundingClientRect ? v.getBoundingClientRect() : null;
      return (
        !!r && r.width > 0 && r.bottom > 0 && r.top < (window.innerHeight || 0)
      );
    };
    const video =
      videos.find(function (v) {
        return !v.paused && !v.ended;
      }) ||
      videos.find(onScreen) ||
      videos[0];
    let el = video ? video.parentElement : null;
    for (let i = 0; el && i < 10; i++, el = el.parentElement) {
      const texts = el.querySelectorAll('span[dir="auto"], div[dir="auto"]');
      for (const node of texts) {
        if (node.closest('h1, h2, h3, a, [role="button"]')) continue;
        const text = (node.innerText || node.textContent || '').trim();
        if (text) return text;
      }
    }
    return '';
  }

  // What the page is about, where the site's own title says something else.
  let ownTitle = '';
  if (host === 'youtube.com') {
    // The video's title. og:title is left over from the first page this tab
    // loaded (YouTube swaps pages without reloading), often just "YouTube".
    ownTitle =
      textOf('ytd-watch-metadata h1') ||
      (tabTitle.endsWith(' - YouTube')
        ? tabTitle.slice(0, -' - YouTube'.length)
        : '');
  } else if (host === 'linkedin.com') {
    // A post has no title (the tab says "Post | LinkedIn"): its first line.
    const post =
      textOf('[data-testid="expandable-text-box"]') ||
      textOf('.update-components-text') ||
      textOf('.feed-shared-update-v2__description');
    ownTitle = firstLine(post);
  } else if (
    (host === 'facebook.com' &&
      /^\/(reel|watch|[^/]+\/videos)(\/|$)/.test(location.pathname)) ||
    host === 'fb.watch'
  ) {
    // A video or reel: its caption, the text shown with the player. Signed
    // in, the tab says only "Facebook" and the page has no og:title; signed
    // out, og:title leads with the counts ("982K views · 3.7K reactions | ").
    ownTitle =
      firstLine(facebookVideoCaption()) ||
      (meta('meta[property="og:title"]') || '').replace(
        /^[\d.,]+[KMB]? views\b[^|]*\|\s*/i,
        ''
      );
  }

  const title = (ownTitle || meta('meta[property="og:title"]') || tabTitle)
    .replace(/\s+/g, ' ')
    .trim();

  const container =
    document.querySelector('article') ||
    document.querySelector('main') ||
    document.body;
  // innerText respects visibility (skips hidden scaffolding); textContent is a
  // safe fallback where innerText isn't implemented.
  const text = (
    (container && (container.innerText || container.textContent)) ||
    ''
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // An X thread (readXThread): its posts in order, each post's photos
  // after its text as markers the clip's markdown turns into images.
  const thread = opts && opts.xThread;
  let clipText = text;
  let clipImages = images;
  if (thread && thread.posts && thread.posts.length > 1) {
    const photos = [];
    clipText =
      thread.posts
        .map(function (post) {
          const lines = post.text ? [post.text] : [];
          post.photos.forEach(function (url) {
            if (photos.indexOf(url) < 0 && photos.length < MAX_IMAGES) {
              photos.push(url);
              lines.push(clipImageMarker(url));
            }
          });
          return lines.join('\n\n');
        })
        .filter(Boolean)
        .join('\n\n') + '\n';
    clipImages = photos;
  }

  return {
    title: title,
    url: base,
    siteName:
      meta('meta[property="og:site_name"]') ||
      location.hostname.replace(/^www\./, ''),
    text: clipText,
    images: clipImages,
    thread:
      thread && thread.posts && thread.posts.length > 1
        ? { posts: thread.posts.length, complete: thread.complete }
        : null,
    videos: videos,
    videoEmbeds: videoEmbeds,
    poster: poster,
  };
}

/** Where a clip's text holds an image: its own line, until it is placed. */
function clipImageMarker(url) {
  return '[[clip-image ' + url + ']]';
}

/**
 * Puts the images a clip's text marks (clipImageMarker) in as image
 * references, each on its own line, from `keyByUrl` (an image's URL to its
 * attachment's name); a marked image that didn't load is left out. Returns
 * the text and the names it used.
 */
function placeClipImages(text, keyByUrl) {
  const used = [];
  const placed = String(text || '').replace(
    /^\[\[clip-image (\S+)\]\]\n?/gm,
    function (_, url) {
      const key = keyByUrl[url];
      if (!key) return '';
      used.push(key);
      return '![](' + key + ')\n';
    }
  );
  return { text: placed.replace(/\n{3,}/g, '\n\n'), used: used };
}

/** Pages that are posts and players, not articles: clipped as before. */
const NOT_ARTICLE_HOSTS =
  /(^|\.)(x\.com|twitter\.com|linkedin\.com|facebook\.com|fb\.watch|youtube\.com|youtu\.be)$/;
/** The server takes 8 MB a request, and JSON escaping adds to the page. */
const MAX_ARTICLE_HTML = 6_000_000;

/**
 * The page as it shows now, for the server to find the article in: without
 * scripts, styles, what was typed into forms, hidden parts and CSRF tokens.
 * Null on a site that has no articles, or when the page is too big to send.
 */
function readablePageHtml() {
  if (NOT_ARTICLE_HOSTS.test(location.hostname)) return null;
  const copy = document.documentElement.cloneNode(true);
  Array.prototype.forEach.call(
    copy.querySelectorAll(
      'script,style,noscript,template,iframe,svg,input,textarea,select,[hidden],meta[name*="csrf" i]'
    ),
    function (el) {
      el.remove();
    }
  );
  const html = '<html>' + copy.innerHTML + '</html>';
  return html.length > MAX_ARTICLE_HTML ? null : html;
}

/**
 * Points an article's images at the clip's attachments, by `keyByUrl` as in
 * placeClipImages; an image that didn't load is left out. Returns the text and
 * the names it used.
 */
function placeArticleImages(markdown, keyByUrl) {
  // The server writes parentheses in an address as %28 and %29.
  const plain = function (url) {
    return url.replace(/\(/g, '%28').replace(/\)/g, '%29');
  };
  const keys = {};
  Object.keys(keyByUrl).forEach(function (url) {
    keys[plain(url)] = keyByUrl[url];
  });
  const used = [];
  const placed = markdown.replace(
    /!\[(?:\\.|[^\]\\])*\]\(([^)\s]+)\)/g,
    function (_, url) {
      const key = keys[url];
      if (!key) return '';
      used.push(key);
      return '![](' + key + ')';
    }
  );
  return { text: placed.replace(/\n{3,}/g, '\n\n').trim(), used: used };
}

/** An X photo at its large size (the page shows a smaller one). */
function xLargePhoto(src) {
  try {
    const u = new URL(src, location.href);
    if (!/(^|\.)twimg\.com$/.test(u.hostname)) return null;
    if (u.pathname.indexOf('/profile_images/') >= 0) return null;
    if (u.searchParams.has('name')) u.searchParams.set('name', 'large');
    return u.href;
  } catch {
    return null;
  }
}

/** The X posts the page shows now: `{ id, author, text, photos, top }`. */
function xPostsOnPage() {
  const scrollY = (typeof window !== 'undefined' && window.scrollY) || 0;
  const posts = [];
  Array.prototype.forEach.call(
    document.querySelectorAll('article'),
    function (article) {
      // A post's own link: its time (X's markup names it "<id>-time"; the
      // older markup has a <time> in it), else the first link to a post
      // itself rather than its photo or video. A quoted post's isn't a link.
      const links = Array.prototype.slice.call(
        article.querySelectorAll('a[href*="/status/"]')
      );
      const link =
        links.find(function (a) {
          return (a.id || '').endsWith('-time') || !!a.querySelector('time');
        }) ||
        links.find(function (a) {
          return /^\/[^/]+\/status\/\d+\/?$/.test(a.getAttribute('href'));
        });
      if (!link) return;
      let path = '';
      try {
        path = new URL(link.getAttribute('href'), location.href).pathname;
      } catch {
        return;
      }
      const m = /^\/([^/]+)\/status\/(\d+)/.exec(path);
      if (!m) return;
      const textEl =
        article.querySelector('[data-testid="tweetText"]') ||
        article.querySelector('[id$="-text"]') ||
        // The post the page is about has no "-text" id.
        article.querySelector('[dir="auto"][lang]');
      // Photos: X's media images (pbs.twimg.com/media), not avatars.
      const photos = [];
      Array.prototype.forEach.call(
        article.querySelectorAll('img[src*="/media/"]'),
        function (img) {
          const url = xLargePhoto(img.getAttribute('src'));
          if (url && photos.indexOf(url) < 0) photos.push(url);
        }
      );
      const rect = article.getBoundingClientRect
        ? article.getBoundingClientRect()
        : { top: 0 };
      posts.push({
        id: m[2],
        author: m[1].toLowerCase(),
        text: textEl
          ? (textEl.innerText || textEl.textContent || '').trim()
          : '',
        photos: photos,
        top: rect.top + scrollY,
      });
    }
  );
  return posts;
}

/**
 * The thread round the post `mainId`: the run of posts by its author just
 * before and after it, in the page's order. `complete` once a post by
 * someone else is seen after the run, so the run is known to have ended.
 */
function pickXThread(posts, mainId) {
  const sorted = posts.slice().sort(function (a, b) {
    return a.top - b.top;
  });
  const at = sorted.findIndex(function (p) {
    return p.id === mainId;
  });
  if (at < 0) return { posts: [], complete: false };
  const author = sorted[at].author;
  let start = at;
  let end = at;
  while (start > 0 && sorted[start - 1].author === author) start--;
  while (end < sorted.length - 1 && sorted[end + 1].author === author) end++;
  return {
    posts: sorted.slice(start, end + 1),
    complete: end < sorted.length - 1,
  };
}

/**
 * On an X post's page, the whole thread its author wrote round it. X shows
 * each post as an <article> and only those near the screen, so the page is
 * scrolled from the top through the thread, each post kept as it shows,
 * and put back where it was. Null on any other page.
 */
async function readXThread(opts) {
  const host = location.hostname.replace(/^(www|mobile)\./, '');
  if (host !== 'x.com' && host !== 'twitter.com') return null;
  const m = /^\/[^/]+\/status\/(\d+)/.exec(location.pathname);
  if (!m) return null;
  const mainId = m[1];
  const budgetMs = (opts && opts.budgetMs) || 12000;
  const stepMs = (opts && opts.stepMs) || 700;
  const maxPosts = (opts && opts.maxPosts) || 150;
  const sleep = function (ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  };
  const seen = {};
  const collect = function () {
    let added = 0;
    xPostsOnPage().forEach(function (post) {
      if (!seen[post.id]) added++;
      seen[post.id] = post;
    });
    return added;
  };
  const all = function () {
    return Object.keys(seen).map(function (id) {
      return seen[id];
    });
  };

  const startY = window.scrollY;
  const deadline = Date.now() + budgetMs;
  // Whether the whole thread was seen: a post by someone else after it, the
  // end of the page, or nothing more loading. Not when time or room ran out.
  let ended = false;
  collect();
  let thread = pickXThread(all(), mainId);
  // A single post with nothing by its author after it: nothing to scroll for.
  if (thread.complete && thread.posts.length <= 1) return thread;
  try {
    window.scrollTo(0, 0);
    await sleep(stepMs);
    collect();
    let idle = 0;
    while (Date.now() < deadline && Object.keys(seen).length < maxPosts) {
      thread = pickXThread(all(), mainId);
      if (thread.complete) {
        ended = true;
        break;
      }
      const before = window.scrollY;
      window.scrollBy(0, Math.round(window.innerHeight * 0.8));
      await sleep(stepMs);
      const added = collect();
      const atBottom = window.scrollY === before;
      idle = added ? 0 : idle + 1;
      // The end of the page, or nothing new loads.
      if ((atBottom && !added) || idle >= 4) {
        ended = true;
        break;
      }
    }
  } finally {
    window.scrollTo(0, startY);
  }
  thread = pickXThread(all(), mainId);
  return { posts: thread.posts, complete: thread.complete || ended };
}

// Usable both as an injected content-script global and as a CJS module in tests.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    extractClip: extractClip,
    clipImageMarker: clipImageMarker,
    placeClipImages: placeClipImages,
    readablePageHtml: readablePageHtml,
    placeArticleImages: placeArticleImages,
    xPostsOnPage: xPostsOnPage,
    pickXThread: pickXThread,
    readXThread: readXThread,
  };
}
