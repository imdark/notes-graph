/**
 * Find the downloadable MP4 files behind the page's video, from what the page
 * itself gives the browser to play. Injected as a plain content script
 * (defines a global `findVideoSources`), like extract-clip.js.
 *
 * - LinkedIn: <video data-sources='[{"src": …mp4}]'> and the
 *   dms.licdn.com/playlist/vid/…/mp4-720p-…/ whole-file links in the page's
 *   data (not the hls-… ones, which are a stream's pieces).
 * - Facebook: the "progressive_url" entries (and the older
 *   "playable_url(_quality_hd)" / "browser_native_(hd|sd)_url" fields) in the
 *   page's data, preferring the ones next to the video id in the address bar.
 * - Anywhere: a <video src> (or <source>) that is a plain http(s) file.
 *
 * These are whole files with audio. When a page has none (a stream-only
 * video), the clipper falls back to mse-hook.js's recording of the playback.
 *
 * Returns [{ url, height, site }] best first. `height` is 0 when unknown.
 */
function findVideoSources() {
  const MAX_SOURCES = 6;
  // A post can hold several videos (X): a few files each.
  const MAX_VIDEOS = 4;
  const FILES_PER_VIDEO = 3;
  const out = [];
  const seen = {};

  function abs(url) {
    if (!url) return null;
    try {
      const u = new URL(String(url).trim(), location.href);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
    } catch {
      return null;
    }
  }

  function push(url, height, site, rank, group) {
    const u = abs(url);
    if (!u || seen[u]) return;
    seen[u] = 1;
    out.push({
      url: u,
      height: height || 0,
      site: site,
      rank: rank,
      group: group || 0,
    });
  }

  function heightFromUrl(url) {
    const m = /(\d{3,4})p\b/.exec(url);
    return m ? Number(m[1]) : 0;
  }

  // Playing first, then on screen, then the rest: a feed has many videos.
  function videoOrder(v) {
    if (!v.paused && !v.ended && v.currentTime > 0) return 0;
    const r = v.getBoundingClientRect ? v.getBoundingClientRect() : null;
    const vh = window.innerHeight || 0;
    if (r && r.bottom > 0 && r.top < vh && r.width > 0) return 1;
    return 2;
  }

  const host = location.hostname;
  const isLinkedIn = /(^|\.)linkedin\.com$/.test(host);
  const isFacebook = /(^|\.)(facebook\.com|fb\.watch)$/.test(host);
  const isX = /(^|\.)(x|twitter)\.com$/.test(host);

  // ---- <video> elements: data-sources (LinkedIn) and plain file src ----
  const videos = Array.prototype.slice.call(document.querySelectorAll('video'));
  videos
    .map(function (v) {
      return { v: v, order: videoOrder(v) };
    })
    .sort(function (a, b) {
      return a.order - b.order;
    })
    .forEach(function (entry) {
      const v = entry.v;
      // LinkedIn puts the sources on the video or a wrapper around it.
      let holder = v;
      for (let i = 0; holder && i < 4; i++) {
        if (holder.dataset && holder.dataset.sources) break;
        holder = holder.parentElement;
      }
      const raw = holder && holder.dataset && holder.dataset.sources;
      if (raw) {
        try {
          const list = JSON.parse(raw);
          list
            .filter(function (s) {
              return s && s.src && (!s.type || /mp4/i.test(s.type));
            })
            .forEach(function (s) {
              push(s.src, heightFromUrl(s.src), 'linkedin', entry.order);
            });
        } catch {
          /* not JSON: ignore */
        }
      }
      const srcs = [v.getAttribute('src'), v.currentSrc];
      Array.prototype.forEach.call(v.querySelectorAll('source'), function (s) {
        srcs.push(s.getAttribute('src'));
      });
      srcs.forEach(function (s) {
        // blob: is a stream (MSE), not a file; .m3u8/.mpd are manifests.
        if (!s || s.startsWith('blob:') || /\.(m3u8|mpd)(\?|$)/i.test(s))
          return;
        push(s, heightFromUrl(s), 'page', 10 + entry.order);
      });
    });

  // ---- the page's embedded data (scripts and LinkedIn's <code> blocks) ----
  let data = '';
  if (isLinkedIn || isFacebook) {
    Array.prototype.forEach.call(
      document.querySelectorAll('script, code'),
      function (el) {
        const t = el.textContent || '';
        if (t.length > 20) data += t + '\n';
      }
    );
  }

  if (isLinkedIn && data) {
    // Plain or JSON-escaped (https:\/\/dms.licdn.com\/…&…).
    const re = /https:(?:\\?\/){2}dms\.licdn\.com[^"'\s<>]+/g;
    let m;
    while ((m = re.exec(data))) {
      const url = m[0]
        .replace(/\\\//g, '/')
        .replace(/\\u0026/gi, '&')
        .replace(/&amp;/g, '&');
      if (url.indexOf('/playlist/vid/') === -1) continue;
      // Skip thumbnails/captions that live under the same path.
      if (/thumbnail|captions|\.vtt|\.jpg|\.png/i.test(url)) continue;
      // The stream's renditions (…/hls-720p-…/<n>/…) are its pieces, dozens
      // per quality, not files: one of them is a few seconds that won't play.
      // The whole files are the …/mp4-720p-…/ ones.
      if (/\/playlist\/vid\/(?:[^/]+\/)*(?:hls|dash)-[^/]*\//i.test(url))
        continue;
      push(url, heightFromUrl(url), 'linkedin', 20);
    }
  }

  if (isFacebook && data) {
    // The video id in the address bar: /videos/<id>, /reel/<id>, ?v=<id>.
    const idMatch =
      /\/(?:videos|reel|watch\/live)\/(?:[^/]+\/)?(\d{6,})/.exec(
        location.pathname
      ) || /[?&]v=(\d{6,})/.exec(location.search);
    const id = idMatch ? idMatch[1] : null;
    const idPositions = [];
    if (id) {
      const needle = '"' + id + '"';
      let p = data.indexOf(needle);
      while (p !== -1 && idPositions.length < 200) {
        idPositions.push(p);
        p = data.indexOf(needle, p + 1);
      }
    }
    const distance = function (pos) {
      let best = Infinity;
      for (const at of idPositions) {
        const d = Math.abs(at - pos);
        if (d < best) best = d;
      }
      return best;
    };
    const re =
      /"(playable_url_quality_hd|browser_native_hd_url|playable_url|browser_native_sd_url)":"(https:[^"]+)"/g;
    const found = [];
    let m;
    while ((m = re.exec(data))) {
      let url;
      try {
        url = JSON.parse('"' + m[2] + '"');
      } catch {
        continue;
      }
      const hd = /hd/.test(m[1]);
      found.push({ url: url, hd: hd, near: distance(m.index) });
    }
    // The newer shape: "progressive_urls":[{"progressive_url":"…",
    // "failure_reason":null,"metadata":{"quality":"HD"}}, …].
    const reProgressive = /"progressive_url":"(https:[^"]+)"/g;
    while ((m = reProgressive.exec(data))) {
      let url;
      try {
        url = JSON.parse('"' + m[1] + '"');
      } catch {
        continue;
      }
      const after = data.slice(
        m.index + m[0].length,
        m.index + m[0].length + 120
      );
      const quality = /^[^{}]*"metadata":\{"quality":"(\w+)"/.exec(after);
      found.push({
        url: url,
        hd: !!quality && quality[1] === 'HD',
        near: distance(m.index),
      });
    }
    // Nearest to this video's id first (a page also carries suggestions),
    // HD before SD at the same place.
    found
      .filter(function (f) {
        return !id || f.near < 20000;
      })
      .sort(function (a, b) {
        // One video's HD and SD links sit within a few thousand characters
        // of each other; another video's are tens of thousands away.
        const da = Math.floor(a.near / 10000);
        const db = Math.floor(b.near / 10000);
        if (da !== db) return da - db;
        return (b.hd ? 1 : 0) - (a.hd ? 1 : 0);
      })
      .forEach(function (f, i) {
        push(f.url, f.hd ? 720 : 360, 'facebook', 20 + i);
      });
  }

  if (isX) {
    // X plays a stream, but mse-hook.js keeps the MP4 files its API names.
    // A player's poster (…/amplify_video_thumb/<id>/…) and a file
    // (…/amplify_video/<id>/vid/avc1/1280x720/….mp4) share the media id; a
    // GIF's share its name (tweet_video_thumb/<name>.jpg, tweet_video/<name>.mp4).
    const mediaKey = function (url) {
      const m = /\/(?:amplify_video|ext_tw_video)(?:_thumb)?\/(\d+)\//.exec(
        url || ''
      );
      if (m) return m[1];
      const gif = /\/tweet_video(?:_thumb)?\/([^/.?]+)/.exec(url || '');
      return gif ? 'gif:' + gif[1] : null;
    };
    const holder = document.querySelector('[data-ng-clip-x-videos]');
    const links = holder
      ? (holder.textContent || '').split('\n').filter(Boolean)
      : [];
    // A thread shows replies' videos too: take the post's own article, the
    // one whose timestamp links to the post in the address bar.
    const statusId = (/\/status(?:es)?\/(\d+)/.exec(location.pathname) ||
      [])[1];
    let post = null;
    if (statusId) {
      post =
        Array.prototype.find.call(
          document.querySelectorAll('article'),
          function (a) {
            return a.querySelector('a[href$="/status/' + statusId + '"] time');
          }
        ) || null;
    }
    let players = Array.prototype.slice.call(
      (post || document).querySelectorAll('video')
    );
    if (!post) {
      // No post to go by (a timeline): the video being watched only.
      players = players
        .map(function (v) {
          return { v: v, order: videoOrder(v) };
        })
        .sort(function (a, b) {
          return a.order - b.order;
        })
        .slice(0, 1)
        .map(function (e) {
          return e.v;
        });
    }
    const keys = [];
    players.forEach(function (v) {
      const key = mediaKey(v.poster || v.getAttribute('poster'));
      if (key && keys.indexOf(key) === -1) keys.push(key);
    });
    keys.slice(0, MAX_VIDEOS).forEach(function (key, group) {
      links
        .filter(function (url) {
          return mediaKey(url) === key;
        })
        .map(function (url) {
          // …/1280x720/… or …/720x1280/…: the shorter side is the "720p".
          const size = /\/(\d+)x(\d+)\//.exec(url);
          return {
            url: url,
            height: size ? Math.min(Number(size[1]), Number(size[2])) : 0,
          };
        })
        // Largest up to 1080p first, then the smaller ones, then larger.
        .sort(function (a, b) {
          const fa = a.height <= 1080;
          const fb = b.height <= 1080;
          if (fa !== fb) return fa ? -1 : 1;
          return fa ? b.height - a.height : a.height - b.height;
        })
        .slice(0, FILES_PER_VIDEO)
        .forEach(function (f, i) {
          push(f.url, f.height, 'x', 10 + i, group);
        });
    });
  }

  // Lower rank first; within a rank, the higher resolution first (but no
  // more than 1080p, to keep the file within the clip's size cap).
  out.sort(function (a, b) {
    if (a.group !== b.group) return a.group - b.group;
    if (a.rank !== b.rank) return a.rank - b.rank;
    const ha = a.height > 1080 ? 0 : a.height;
    const hb = b.height > 1080 ? 0 : b.height;
    return hb - ha;
  });
  const limit = isX ? MAX_VIDEOS * FILES_PER_VIDEO : MAX_SOURCES;
  return out.slice(0, limit).map(function (s) {
    return { url: s.url, height: s.height, site: s.site, group: s.group };
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { findVideoSources: findVideoSources };
}
