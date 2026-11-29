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
function extractClip() {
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

  return {
    title: title,
    url: base,
    siteName:
      meta('meta[property="og:site_name"]') ||
      location.hostname.replace(/^www\./, ''),
    text: text,
    images: images,
    videos: videos,
    videoEmbeds: videoEmbeds,
    poster: poster,
  };
}

// Usable both as an injected content-script global and as a CJS module in tests.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { extractClip: extractClip };
}
