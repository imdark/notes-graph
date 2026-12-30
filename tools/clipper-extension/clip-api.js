/**
 * The clipper's calls to the NotesGraph server's clipper API
 * (packages/backend/server/src/core/clipper-api), made as the signed-in user
 * with the browser's NotesGraph cookies: the note is written on the server,
 * with no NotesGraph tab. Only a cloud workspace can be reached this way; a
 * local one lives in the app's own storage in the browser, which the
 * extension can't open, so its clips still go through a tab.
 *
 * `io` is what it reaches the world with: `fetch` and `subtle` (WebCrypto).
 * Loaded by background.js with importScripts and by smoke-test.mjs as a
 * module.
 */

/**
 * Why a call failed: `signed-out` (no NotesGraph session in this browser),
 * `unreachable` (no network, or the server is down or restarting) or
 * `failed` (the server refused it, with its reason).
 */
class ClipApiError extends Error {
  constructor(message, kind) {
    super(message);
    this.kind = kind;
  }
}

async function apiCall(io, appBase, path, init = {}) {
  let res;
  try {
    res = await io.fetch(`${appBase}${path}`, {
      credentials: 'include',
      ...init,
      headers: {
        ...(init.body && typeof init.body === 'string'
          ? { 'content-type': 'application/json' }
          : {}),
        ...init.headers,
      },
    });
  } catch (err) {
    throw new ClipApiError(
      `NotesGraph can't be reached (${err && err.message ? err.message : err}).`,
      'unreachable'
    );
  }
  if (res.status === 401) {
    throw new ClipApiError('Sign in to NotesGraph first.', 'signed-out');
  }
  if (res.status >= 500) {
    throw new ClipApiError(
      `NotesGraph answered ${res.status}; try again shortly.`,
      'unreachable'
    );
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* an empty or non-JSON answer */
  }
  if (!res.ok) {
    const reason =
      (body && (body.message || (body.errors && body.errors[0]?.message))) ||
      `NotesGraph answered ${res.status}.`;
    throw new ClipApiError(
      Array.isArray(reason) ? reason.join(' ') : String(reason),
      'failed'
    );
  }
  return body;
}

/** The workspaces the user can clip into: `[{ id, name }]`. */
async function listClipWorkspaces(io, appBase) {
  const body = await apiCall(io, appBase, '/api/clipper/workspaces');
  return (body && body.workspaces) || [];
}

/**
 * Makes a clip's note, or with `reuseExisting` finds an earlier clip of the
 * page: `{ docId, existing }`.
 */
function createClipNote(io, appBase, workspaceId, clip) {
  return apiCall(
    io,
    appBase,
    `/api/clipper/workspaces/${encodeURIComponent(workspaceId)}/clips`,
    { method: 'POST', body: JSON.stringify(clip) }
  );
}

/** Fills a clip's note with the page (see the controller's fillClip). */
function fillClipNote(io, appBase, workspaceId, docId, content) {
  return apiCall(
    io,
    appBase,
    `/api/clipper/workspaces/${encodeURIComponent(workspaceId)}/clips/${encodeURIComponent(docId)}`,
    { method: 'PUT', body: JSON.stringify(content) }
  );
}

/** `{ parents, projects }` the note can be filed under. */
async function clipTargets(io, appBase, workspaceId, docId) {
  const body = await apiCall(
    io,
    appBase,
    `/api/clipper/workspaces/${encodeURIComponent(workspaceId)}/clips/${encodeURIComponent(docId)}/targets`
  );
  return body.targets;
}

/** Files the note; answers as the app does: `{ ok, parentId?, project? }`. */
function fileClipNote(io, appBase, workspaceId, docId, filing) {
  return apiCall(
    io,
    appBase,
    `/api/clipper/workspaces/${encodeURIComponent(workspaceId)}/clips/${encodeURIComponent(docId)}/filing`,
    { method: 'POST', body: JSON.stringify(filing) }
  );
}

/**
 * A blob's key as the app names it: the SHA-256 of its bytes in URL-safe
 * base64 (blocksuite's `sha`), so a file uploaded twice is stored once.
 */
async function blobKey(io, bytes) {
  const hash = new Uint8Array(await io.subtle.digest('SHA-256', bytes));
  let bin = '';
  for (const byte of hash) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

async function graphql(io, appBase, operation, query, variables) {
  const body = await apiCall(io, appBase, '/graphql', {
    method: 'POST',
    headers: { 'x-operation-name': operation },
    body: JSON.stringify({ operationName: operation, query, variables }),
  });
  if (body && body.errors && body.errors.length) {
    throw new ClipApiError(body.errors[0].message, 'failed');
  }
  return body.data;
}

const CREATE_BLOB_UPLOAD = `mutation createBlobUpload($workspaceId: String!, $key: String!, $size: Int!, $mime: String!) {
  createBlobUpload(workspaceId: $workspaceId, key: $key, size: $size, mime: $mime) {
    method alreadyUploaded uploadUrl headers
  }
}`;
const COMPLETE_BLOB_UPLOAD = `mutation completeBlobUpload($workspaceId: String!, $key: String!) {
  completeBlobUpload(workspaceId: $workspaceId, key: $key)
}`;
const SET_BLOB = `mutation setBlob($workspaceId: String!, $blob: Upload!) {
  setBlob(workspaceId: $workspaceId, blob: $blob)
}`;

/**
 * Stores bytes as a workspace blob, as the app's cloud blob storage does:
 * nothing if the server has them already, a direct upload when the server
 * hands out a presigned URL, otherwise the GraphQL file upload. Resolves
 * with the key.
 */
async function uploadClipBlob(io, appBase, workspaceId, bytes, mime) {
  const key = await blobKey(io, bytes);
  const type = mime || 'application/octet-stream';
  const init = (
    await graphql(io, appBase, 'createBlobUpload', CREATE_BLOB_UPLOAD, {
      workspaceId,
      key,
      size: bytes.byteLength,
      mime: type,
    })
  ).createBlobUpload;
  if (init.alreadyUploaded) return key;
  if (init.method === 'PRESIGNED' && init.uploadUrl) {
    try {
      const res = await io.fetch(init.uploadUrl, {
        method: 'PUT',
        headers: init.headers || undefined,
        body: bytes,
      });
      if (res.ok) {
        await graphql(io, appBase, 'completeBlobUpload', COMPLETE_BLOB_UPLOAD, {
          workspaceId,
          key,
        });
        return key;
      }
    } catch {
      /* the GraphQL upload below, as the app falls back */
    }
  }
  const form = new FormData();
  form.set(
    'operations',
    JSON.stringify({
      name: 'setBlob',
      query: SET_BLOB,
      variables: { workspaceId, blob: null },
    })
  );
  form.set('map', JSON.stringify({ 0: ['variables.blob'] }));
  form.set('0', new File([bytes], key, { type }));
  const body = await apiCall(io, appBase, '/graphql', {
    method: 'POST',
    headers: { 'x-operation-name': 'setBlob' },
    body: form,
  });
  if (body && body.errors && body.errors.length) {
    throw new ClipApiError(body.errors[0].message, 'failed');
  }
  return key;
}

/** A data: URL's bytes and type. */
function dataUrlBytes(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const mime =
    (dataUrl.slice(0, comma).match(/data:([^;]+)/) || [])[1] ||
    'application/octet-stream';
  const bin = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, mime };
}

/**
 * Sends a read page to its note: uploads the images and videos, points the
 * markdown's image references at their blobs, and fills the note. `content`
 * is what background.js's readClip makes.
 */
async function sendClipContent(io, appBase, workspaceId, docId, content) {
  let markdown = content.contentMarkdown;
  const videos = [];
  const lost = [];
  for (const [name, dataUrl] of Object.entries(content.attachmentsData || {})) {
    const { bytes, mime } = dataUrlBytes(dataUrl);
    const playable = /^(video|audio)\//.test(mime);
    let key;
    try {
      key = await uploadClipBlob(io, appBase, workspaceId, bytes, mime);
    } catch (err) {
      // Signed out or gone midway fails the clip; one file the server
      // refuses (too large, over the storage quota) leaves only that out.
      if (err.kind !== 'failed') throw err;
      if (playable) lost.push(err.message);
      markdown = markdown.split(`![](${name})\n`).join('');
      continue;
    }
    if (playable) {
      videos.push({ key, name });
    } else {
      markdown = markdown.split(`](${name})`).join(`](blob://${key})`);
    }
  }
  if (lost.length) {
    const line = `> 📹 ${lost.length > 1 ? `${lost.length} videos weren't` : "The video wasn't"} saved: ${lost[0]}`;
    const link = `[Original](${content.sourceUrl})`;
    markdown = markdown.includes(link)
      ? markdown.replace(link, () => `${link}\n\n${line}`)
      : `${line}\n\n${markdown}`;
  }
  return fillClipNote(io, appBase, workspaceId, docId, {
    title: content.title,
    markdown,
    sourceUrl: content.sourceUrl,
    videos,
    videoEmbeds: content.videoEmbeds || [],
  });
}

/**
 * The article in a page's HTML as markdown, its images where the page has
 * them (the server's /clip/read). Null when the page isn't an article, is too
 * long to come whole, or the server can't say: the clip then keeps the page's
 * plain text.
 */
async function readArticle(io, appBase, url, html, timeoutMs = 15_000) {
  try {
    const res = await io.fetch(`${appBase}/clip/read`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, html, images: true, maxCharacters: 100_000 }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const page = (await res.json()).results[0];
    return page.isArticle && !page.truncated ? page.markdown || null : null;
  } catch {
    return null;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    readArticle,
    ClipApiError,
    listClipWorkspaces,
    createClipNote,
    fillClipNote,
    clipTargets,
    fileClipNote,
    blobKey,
    uploadClipBlob,
    sendClipContent,
  };
}
