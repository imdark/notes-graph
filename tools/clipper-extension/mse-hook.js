/**
 * Video capture (with audio) — runs at document_start in the page's MAIN world
 * (see manifest content_scripts, scoped to LinkedIn/Facebook).
 *
 * LinkedIn/Facebook play video through Media Source Extensions, and DASH streams
 * the audio in a SEPARATE SourceBuffer from the video — so concatenating the raw
 * fMP4 segments yields a video-only file. To get audio + video muxed in ONE
 * file without shipping ffmpeg, we record the playing <video> element's
 * captureStream() with a MediaRecorder: that stream carries both tracks and the
 * recorder muxes them (to WebM). This is realtime, so whatever the user has
 * played is what's captured.
 *
 * Fallback: if captureStream()/MediaRecorder is unavailable or the media is
 * tainted, we keep a copy of the appended MSE segments (video track only) so the
 * clip still archives *something*.
 */
(function () {
  if (window.__ngMseHooked) return;
  window.__ngMseHooked = true;

  const MAX_BYTES = 80 * 1024 * 1024;

  const store = (window.__ngCapturedMedia = window.__ngCapturedMedia || {
    segBuffers: [], // fallback: raw MSE segments (video-only)
    recordings: [], // preferred: MediaRecorder webm (video + audio)
  });

  // ---------- preferred path: record the playing element (audio + video) ------
  function pickRecorderMime() {
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    for (const candidate of candidates) {
      try {
        if (
          typeof MediaRecorder !== 'undefined' &&
          MediaRecorder.isTypeSupported(candidate)
        ) {
          return candidate;
        }
      } catch {}
    }
    return '';
  }

  function startRecording(video) {
    if (
      !video ||
      video.__ngRec ||
      typeof MediaRecorder === 'undefined' ||
      typeof video.captureStream !== 'function'
    ) {
      return;
    }
    try {
      const stream = video.captureStream();
      if (!stream || !stream.getTracks || stream.getTracks().length === 0) {
        return;
      }
      const mime = pickRecorderMime();
      const rec = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      const entry = {
        chunks: [],
        bytes: 0,
        mime: rec.mimeType || mime || 'video/webm',
        hasAudio: stream.getAudioTracks().length > 0,
        stopped: false,
      };
      rec.ondataavailable = function (e) {
        if (e.data && e.data.size && entry.bytes < MAX_BYTES) {
          entry.chunks.push(e.data);
          entry.bytes += e.data.size;
          if (entry.bytes >= MAX_BYTES) {
            try {
              rec.stop();
            } catch {}
          }
        }
      };
      rec.onstop = function () {
        entry.stopped = true;
      };
      rec.start(1000); // gather in 1s chunks
      video.__ngRec = entry;
      entry.recorder = rec;
      entry.video = video;
      store.recordings.push(entry);
      dropOldRecordings();
    } catch {
      /* tainted stream / not allowed — fall back to segment capture */
    }
  }

  function endRecording(entry) {
    try {
      if (entry.recorder && entry.recorder.state !== 'inactive') {
        entry.recorder.stop();
      }
    } catch {}
  }

  // A feed plays one video after another for as long as the tab is open.
  // Only the last few recordings are kept; an older video that plays again
  // is recorded afresh.
  const KEEP_RECORDINGS = 3;
  function dropOldRecordings() {
    while (store.recordings.length > KEEP_RECORDINGS) {
      const old = store.recordings.shift();
      endRecording(old);
      old.chunks = [];
      old.bytes = 0;
      if (old.video && old.video.__ngRec === old) old.video.__ngRec = null;
      old.video = null;
    }
  }

  // Catch every <video> that starts playing (capture phase reaches them all).
  document.addEventListener(
    'play',
    function (e) {
      const t = e.target;
      if (t && t.tagName === 'VIDEO') startRecording(t);
    },
    true
  );
  // A player given another video (a feed reuses its players): that is a new
  // recording, not more of the last one.
  document.addEventListener(
    'emptied',
    function (e) {
      const t = e.target;
      if (t && t.tagName === 'VIDEO' && t.__ngRec) {
        endRecording(t.__ngRec);
        t.__ngRec = null;
      }
    },
    true
  );

  // ---------- Facebook: the video files of reels scrolled to -----------------
  // The page's own data names the files of the video it opened on. The ones
  // scrolled to afterwards arrive in later responses, so the part of each
  // response around a file link (the link, its quality, the video's id) is
  // kept in a hidden element, where video-source.js reads it with the rest of
  // the page's data.
  if (
    /(^|\.)facebook\.com$/.test(location.hostname) &&
    typeof XMLHttpRequest !== 'undefined'
  ) {
    const MAX_DATA_CHARS = 2 * 1024 * 1024;
    // video-source.js takes the links nearest the video's id, within 20,000
    // characters. Pieces are spaced further apart than that, as videos are
    // in the response, so one video's id doesn't claim the next one's links.
    const GAP = ' '.repeat(30000);
    const MAX_RESPONSE_CHARS = 8 * 1024 * 1024;
    let kept = '';
    let holder = null;
    const keepVideoLinks = function (text) {
      const marker = '"progressive_url":"http';
      let at = text.indexOf(marker);
      let end = 0;
      let added = '';
      while (at !== -1) {
        // Links of one video sit together; one piece covers them.
        if (at >= end) {
          end = Math.min(text.length, at + 6000);
          added += text.slice(Math.max(0, at - 100), end) + GAP;
        }
        at = text.indexOf(marker, at + marker.length);
      }
      if (!added) return;
      kept = (kept + added).slice(-MAX_DATA_CHARS);
      if (!holder) {
        holder = document.createElement('code');
        holder.hidden = true;
        holder.dataset.ngClipVideoData = '1';
      }
      holder.textContent = kept;
      if (!holder.isConnected && document.documentElement) {
        document.documentElement.append(holder);
      }
    };
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      this.addEventListener('load', function () {
        try {
          if (this.responseType !== '' && this.responseType !== 'text') return;
          const text = this.responseText;
          if (text && text.length <= MAX_RESPONSE_CHARS) keepVideoLinks(text);
        } catch {}
      });
      return origSend.apply(this, arguments);
    };
  }

  // ---------- X: the video files its API names --------------------------------
  // X plays a stream (blob:), but the post data its API answers with lists
  // each video as whole MP4 files on video.twimg.com, in several sizes, with
  // audio. Those links are kept in a hidden element for video-source.js,
  // which matches them to the post's players by media id.
  if (
    /(^|\.)(x|twitter)\.com$/.test(location.hostname) &&
    typeof XMLHttpRequest !== 'undefined'
  ) {
    const MAX_LINKS = 2000;
    const MAX_RESPONSE_CHARS = 8 * 1024 * 1024;
    const links = [];
    const seen = {};
    let holder = null;
    const keepVideoLinks = function (text) {
      if (text.indexOf('video.twimg.com') === -1) return;
      const re = /https:(?:\\?\/){2}video\.twimg\.com[^"\s]+?\.mp4[^"\s]*/g;
      let added = false;
      let m;
      while ((m = re.exec(text))) {
        const url = m[0].replace(/\\\//g, '/').replace(/\\u0026/gi, '&');
        if (seen[url]) continue;
        seen[url] = 1;
        links.push(url);
        added = true;
      }
      if (!added) return;
      if (links.length > MAX_LINKS) links.splice(0, links.length - MAX_LINKS);
      if (!holder) {
        holder = document.createElement('code');
        holder.hidden = true;
        holder.dataset.ngClipXVideos = '1';
      }
      holder.textContent = links.join('\n');
      if (!holder.isConnected && document.documentElement) {
        document.documentElement.append(holder);
      }
    };
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function () {
      this.addEventListener('load', function () {
        try {
          if (this.responseType !== '' && this.responseType !== 'text') return;
          const text = this.responseText;
          if (text && text.length <= MAX_RESPONSE_CHARS) keepVideoLinks(text);
        } catch {}
      });
      return origSend.apply(this, arguments);
    };
  }

  // ---------- fallback path: copy MSE segments (video track only) -------------
  if (typeof MediaSource !== 'undefined' && MediaSource.prototype) {
    const origAdd = MediaSource.prototype.addSourceBuffer;
    MediaSource.prototype.addSourceBuffer = function (mime) {
      const sb = origAdd.call(this, mime);
      const rec = { mime: String(mime || ''), chunks: [], bytes: 0 };
      store.segBuffers.push(rec);
      try {
        const origAppend = sb.appendBuffer;
        sb.appendBuffer = function (data) {
          try {
            const u8 =
              data instanceof ArrayBuffer
                ? new Uint8Array(data)
                : data && data.buffer
                  ? new Uint8Array(
                      data.buffer,
                      data.byteOffset || 0,
                      data.byteLength
                    )
                  : null;
            if (u8 && rec.bytes + u8.length <= MAX_BYTES) {
              rec.chunks.push(u8.slice(0));
              rec.bytes += u8.length;
            }
          } catch {}
          return origAppend.call(this, data);
        };
      } catch {}
      return sb;
    };
  }

  // ---------- assembly --------------------------------------------------------
  function blobToDataUrl(blob) {
    return new Promise(function (resolve) {
      const fr = new FileReader();
      fr.onload = function () {
        resolve(fr.result);
      };
      fr.onerror = function () {
        resolve(null);
      };
      fr.readAsDataURL(blob);
    });
  }

  /**
   * Resolve to `{ ext, mime, hasAudio, truncated, dataUrl }` or null. Prefers a
   * MediaRecorder recording (has audio); falls back to concatenated MSE
   * segments (video only).
   */
  window.__ngAssembleCapturedVideo = function () {
    // 1) the MediaRecorder recording (audio + video) of the video being
    // watched: the one playing, else the one on screen. A feed has recorded
    // others too. Failing that, the latest recording.
    const videos = Array.prototype.slice.call(
      document.querySelectorAll('video')
    );
    const recorded = function (v) {
      return !!v.__ngRec && v.__ngRec.bytes > 0;
    };
    const onScreen = function (v) {
      const r = v.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.top < window.innerHeight;
    };
    const watched =
      videos.find(function (v) {
        return recorded(v) && !v.paused && !v.ended && onScreen(v);
      }) ||
      videos.find(function (v) {
        return recorded(v) && onScreen(v);
      });
    let best = watched ? watched.__ngRec : null;
    if (!best) {
      for (const r of store.recordings) {
        if (r.bytes > 0) best = r;
      }
    }
    if (best) {
      const finish = function () {
        // No more than the cap, whatever the recorder's last piece added.
        const blob = new Blob(best.chunks, { type: best.mime }).slice(
          0,
          MAX_BYTES,
          best.mime
        );
        const ext = /mp4/.test(best.mime) ? 'mp4' : 'webm';
        return blobToDataUrl(blob).then(function (dataUrl) {
          return dataUrl
            ? {
                ext: ext,
                mime: best.mime,
                hasAudio: !!best.hasAudio,
                truncated: best.bytes >= MAX_BYTES,
                dataUrl: dataUrl,
              }
            : null;
        });
      };
      // Stop the recorder to flush the final chunk, then assemble. An
      // inactive recorder never fires 'stop', so only wait on a live one, and
      // not for long: past that, assemble what was recorded.
      if (
        best.recorder &&
        !best.stopped &&
        best.recorder.state !== 'inactive'
      ) {
        return new Promise(function (resolve) {
          let done = false;
          const once = function () {
            if (done) return;
            done = true;
            finish().then(resolve);
          };
          best.recorder.addEventListener('stop', once);
          setTimeout(once, 3000);
          try {
            best.recorder.stop();
          } catch {
            once();
          }
        });
      }
      return finish();
    }

    // 2) fallback: concat the largest video SourceBuffer's segments (no audio)
    let seg = null;
    for (const b of store.segBuffers) {
      if (!b.bytes) continue;
      if (/audio\//i.test(b.mime)) continue;
      if (!seg || b.bytes > seg.bytes) seg = b;
    }
    if (!seg) return Promise.resolve(null);
    const merged = new Uint8Array(seg.bytes);
    let off = 0;
    for (const chunk of seg.chunks) {
      merged.set(chunk, off);
      off += chunk.length;
    }
    let container = (seg.mime.split(';')[0] || 'video/mp4').trim();
    if (!container.startsWith('video/')) container = 'video/mp4';
    return blobToDataUrl(new Blob([merged], { type: container })).then(
      function (dataUrl) {
        return dataUrl
          ? {
              ext: 'mp4',
              mime: container,
              hasAudio: false,
              truncated: seg.bytes >= MAX_BYTES,
              dataUrl: dataUrl,
            }
          : null;
      }
    );
  };
})();
