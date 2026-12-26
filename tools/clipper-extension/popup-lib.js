/**
 * The popup's logic that needs no browser: which notes the parent picker
 * lists for what was typed, and what the status line says about a clip.
 * Loaded by popup.html as a script and by smoke-test.mjs as a module.
 */

/**
 * The notes whose title has every typed word, at most `limit` of them. A
 * title that starts with what was typed comes first, then one with a word
 * that does; within each group the given order (most recently edited first)
 * is kept. Nothing typed lists the first `limit` notes.
 */
function filterParents(parents, query, limit) {
  const typed = String(query || '')
    .trim()
    .toLowerCase();
  if (!typed) return parents.slice(0, limit);
  const words = typed.split(/\s+/);
  const groups = [[], [], []];
  for (const parent of parents) {
    const title = String(parent.title || '').toLowerCase();
    if (!words.every(word => title.includes(word))) continue;
    if (title.startsWith(typed)) groups[0].push(parent);
    else if (title.includes(' ' + typed)) groups[1].push(parent);
    else groups[2].push(parent);
  }
  return groups.flat().slice(0, limit);
}

/**
 * The title of the note the picker offers to make for what was typed, or ''
 * when nothing was typed or a note has that title already (in any case).
 */
function newParentTitle(parents, query) {
  const title = String(query || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!title) return '';
  const wanted = title.toLowerCase();
  const taken = parents.some(
    parent =>
      String(parent.title || '')
        .trim()
        .toLowerCase() === wanted
  );
  return taken ? '' : title;
}

/** The status line for a clip: `{ text, cls }`, cls being '', 'ok' or 'err'. */
function clipStatus(clip) {
  if (!clip) return { text: 'Creating the note…', cls: '' };
  switch (clip.phase) {
    case 'reading':
      return {
        text: 'Note created. Adding the page’s text and images…',
        cls: '',
      };
    case 'done':
      return { text: 'Clipped to NotesGraph.', cls: 'ok' };
    case 'existing':
      return { text: 'You clipped this page before.', cls: 'ok' };
    case 'failed':
      return {
        text: `The clip didn't reach NotesGraph: ${clip.error || 'unknown error'}`,
        cls: 'err',
      };
    default:
      return { text: 'Creating the note…', cls: '' };
  }
}

/**
 * The address of a clip's note in the app, once the app has said which note
 * it is; null before that.
 */
function noteUrl(clip) {
  if (!clip || !clip.appBase || !clip.docId || !clip.workspace) return null;
  const id = clip.workspace.id;
  if (!id) return null;
  return `${clip.appBase}/workspace/${encodeURIComponent(id)}/${encodeURIComponent(clip.docId)}`;
}

/**
 * The note takes its parent's project, which the app names in `project`;
 * with no parent it is in the Inbox. An app from before that leaves
 * `project` out.
 */
function savedText(clip) {
  if (clip.project && clip.project.name) {
    return `Saved, in the ${clip.project.name} project.`;
  }
  if (clip.project === null && !clip.parentId) return 'Saved, in the Inbox.';
  return 'Saved.';
}

/** What the line under the parent picker says about filing the note. */
function filingStatus(clip) {
  if (!clip) return { text: '', cls: '' };
  if (!clip.docId && Object.keys(clip.want || {}).length) {
    return { text: 'Will be set once the note is made.', cls: '' };
  }
  switch (clip.filing) {
    case 'saving':
      return { text: 'Saving…', cls: '' };
    case 'saved':
      return { text: savedText(clip), cls: 'ok' };
    case 'failed':
      return {
        text: `Not saved: ${clip.filingError || 'unknown error'}`,
        cls: 'err',
      };
    default:
      return { text: '', cls: '' };
  }
}

/**
 * What the line under the "Add the transcript" checkbox says once it was
 * changed. The worker asks for the transcript when it sends the page's
 * content, so a box ticked before that still counts for this clip; ticked
 * after, it is for the next one.
 */
function transcriptHint(clip, checked) {
  if (!checked) return '';
  if (clip && (clip.phase === 'done' || clip.phase === 'existing')) {
    return 'This note is made already. The next video you clip gets its transcript.';
  }
  return 'The transcript will be at the end of the note.';
}

/**
 * Why the clip went through a NotesGraph tab rather than straight to the
 * server, when that wasn't what Settings asked for; '' otherwise.
 */
function tabHint(clip) {
  if (!clip || clip.mode !== 'tab') return '';
  return clip.tabReason || '';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    tabHint,
    filterParents,
    newParentTitle,
    clipStatus,
    filingStatus,
    noteUrl,
    transcriptHint,
  };
}
