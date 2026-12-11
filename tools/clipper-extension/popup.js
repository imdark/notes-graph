/* global filterParents, newParentTitle, clipStatus, filingStatus, noteUrl,
   transcriptHint, youtubeVideoId */

// Opening the popup clips the page. The background worker keeps the clip in
// chrome.storage.session; this page shows it and sends the worker the parent
// note and project picked here.

const statusEl = document.getElementById('status');
const filingEl = document.getElementById('filing');
const retryBtn = document.getElementById('retry');
const openNoteLink = document.getElementById('open-note');
const clipAgainBtn = document.getElementById('clip-again');
const parentField = document.getElementById('parent-field');
const parentInput = document.getElementById('parent');
const parentOptions = document.getElementById('parent-options');
const projectField = document.getElementById('project-field');
const projectSelect = document.getElementById('project');
const transcriptField = document.getElementById('transcript-field');
const transcriptBox = document.getElementById('transcript');
const transcriptHintEl = document.getElementById('transcript-hint');

// The background worker answers as soon as the NotesGraph tab is open and
// reads the page after that, so this is only reached if the worker is stuck.
const START_MS = 10_000;
const PARENTS_SHOWN = 50;

// e2e-popup.mjs opens this page in a tab of its own, where the active tab
// is the popup itself, and names the tab to clip.
const forcedTabId =
  Number(new URLSearchParams(window.location.search).get('tabId')) || undefined;

let settings = { showParent: true, showProject: true };
// The lists of the clip before this one, shown until this clip has its own.
let cache = null;
let clipId = null;
let clip = null;
let startError = null;
// What was picked here, ahead of the worker saving it.
let picked = {};
// The parent picker's open list: its rows and the highlighted one.
let shown = null;
let active = 0;
let projectsDrawn = '';

function setLine(el, { text, cls }) {
  el.textContent = text;
  el.className = 'status' + (cls ? ' ' + cls : '');
}

function targets() {
  if (!clip) return null;
  if (clip.targets) return clip.targets;
  return cache && cache.appBase === clip.appBase ? cache : null;
}

/** What the note is filed under: picked here, waiting, or already saved. */
function current(key) {
  if (key in picked) return picked[key];
  if (clip && clip.want && key in clip.want) return clip.want[key];
  return clip ? clip[key] : null;
}

function parentTitle() {
  const id = current('parentId');
  // A note this clip asked the app to make has no id until it is saved.
  if (!id) return current('newParentTitle') || '';
  const lists = targets();
  const found = lists && lists.parents.find(parent => parent.id === id);
  return found ? found.title : picked.parentTitle || '';
}

function render() {
  if (startError) {
    setLine(statusEl, { text: startError, cls: 'err' });
  } else {
    setLine(statusEl, clipStatus(clip));
  }
  retryBtn.hidden = !(startError || (clip && clip.phase === 'failed'));
  const existing = !!clip && clip.phase === 'existing';
  clipAgainBtn.hidden = !existing;

  const url = noteUrl(clip);
  openNoteLink.hidden = !url;
  if (url) openNoteLink.href = url;

  // The pickers need the note: one being made, or one the app told us of. A
  // note clipped before is filed already, as the user left it.
  const canFile =
    !!clip && !existing && (!!clip.docId || clip.phase === 'starting');
  const lists = targets();
  parentField.hidden = !(settings.showParent && canFile);
  projectField.hidden = !(settings.showProject && canFile);
  setLine(filingEl, canFile ? filingStatus(clip) : { text: '', cls: '' });

  parentInput.disabled = !lists;
  parentInput.placeholder = lists ? 'No parent' : 'Loading notes…';
  if (!shown) parentInput.value = parentTitle();

  projectSelect.disabled = !lists;
  const drawn = JSON.stringify(lists ? lists.projects : null);
  if (drawn !== projectsDrawn) {
    projectsDrawn = drawn;
    projectSelect.replaceChildren(
      new Option(lists ? 'No project' : 'Loading projects…', ''),
      ...(lists ? lists.projects : []).map(
        project => new Option(project.name, project.id)
      )
    );
  }
  projectSelect.value = current('projectId') || '';
}

function file(choice) {
  if (!clipId) return;
  chrome.runtime.sendMessage({ type: 'file-clip', clipId, choice }, () => {
    // The outcome comes through the stored clip.
    void chrome.runtime.lastError;
  });
}

// ---- Parent picker: a text box that searches the notes by title ----

function drawParentOptions() {
  parentOptions.replaceChildren(
    ...shown.map((row, i) => {
      const li = document.createElement('li');
      li.textContent = row.title;
      li.id = `parent-option-${i}`;
      li.setAttribute('role', 'option');
      if (row.none) li.className = 'none';
      if (i === active) {
        li.classList.add('active');
        li.setAttribute('aria-selected', 'true');
        parentInput.setAttribute('aria-activedescendant', li.id);
      }
      li.addEventListener('mousedown', event => {
        event.preventDefault(); // keep the text box focused
        chooseParent(row);
      });
      return li;
    })
  );
  const activeEl = parentOptions.querySelector('.active');
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
}

function openParentOptions(query) {
  const lists = targets();
  if (!lists) return;
  const matches = filterParents(lists.parents, query, PARENTS_SHOWN);
  // Under the matches, as in the app's quick search: Enter on a title a note
  // has picks that note, and makes one only when nothing matches.
  const create = newParentTitle(lists.parents, query);
  if (!query.trim()) {
    shown = [{ id: null, title: 'No parent', none: true }, ...matches];
  } else if (create) {
    shown = [...matches, { id: null, title: `Create “${create}”`, create }];
  } else {
    shown = matches;
  }
  active = 0;
  parentOptions.hidden = false;
  parentInput.setAttribute('aria-expanded', 'true');
  drawParentOptions();
}

function closeParentOptions() {
  shown = null;
  parentOptions.hidden = true;
  parentInput.setAttribute('aria-expanded', 'false');
  parentInput.removeAttribute('aria-activedescendant');
  parentInput.value = parentTitle();
}

function chooseParent(row) {
  picked.parentId = row.id;
  picked.parentTitle = row.id ? row.title : '';
  picked.newParentTitle = row.create || null;
  closeParentOptions();
  file({ parentId: row.id, newParentTitle: picked.newParentTitle });
  render();
}

parentInput.addEventListener('click', () => {
  if (shown) return;
  parentInput.select();
  openParentOptions('');
});
parentInput.addEventListener('input', () =>
  openParentOptions(parentInput.value)
);
parentInput.addEventListener('blur', () => {
  if (shown) closeParentOptions();
});
parentInput.addEventListener('keydown', event => {
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    if (!shown) {
      openParentOptions('');
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active = (active + step + shown.length) % shown.length;
    drawParentOptions();
  } else if (event.key === 'Enter' && shown) {
    event.preventDefault();
    chooseParent(shown[active]);
  } else if (event.key === 'Escape' && shown) {
    event.preventDefault();
    closeParentOptions();
  }
});

projectSelect.addEventListener('change', () => {
  picked.projectId = projectSelect.value || null;
  file({ projectId: picked.projectId });
  render();
});

// ---- A YouTube video's transcript: a box that is remembered ----

// The worker reads the setting when it sends the page's content, so a box
// ticked while the video downloads still counts for this clip.
transcriptBox.addEventListener('change', () => {
  const checked = transcriptBox.checked;
  void chrome.storage.sync.set({ addYoutubeTranscript: checked });
  setLine(transcriptHintEl, { text: transcriptHint(clip, checked), cls: '' });
});

/** Show the box on a YouTube video page, as it was left last time. */
async function showTranscriptBox() {
  const tab = forcedTabId
    ? await chrome.tabs.get(forcedTabId)
    : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab || !youtubeVideoId(tab.url || '')) return;
  const { addYoutubeTranscript } = await chrome.storage.sync.get(
    'addYoutubeTranscript'
  );
  transcriptBox.checked = addYoutubeTranscript === true;
  transcriptField.hidden = false;
}
void showTranscriptBox().catch(console.error);

// ---- The clip ----

/** `again` clips the page even if it was clipped before. */
function start(again = false) {
  clipId = null;
  clip = null;
  startError = null;
  picked = {};
  render();
  let answered = false;
  const timer = setTimeout(() => {
    if (answered) return;
    answered = true;
    startError = "The clipper didn't start. Reload the page and try again.";
    render();
  }, START_MS);
  chrome.runtime.sendMessage(
    { type: 'clip-active-tab', tabId: forcedTabId, again },
    async res => {
      const failure = chrome.runtime.lastError;
      if (answered) return;
      answered = true;
      clearTimeout(timer);
      if (failure || !res || !res.ok) {
        startError =
          (failure && failure.message) ||
          (res && res.error) ||
          'Failed to clip.';
      } else {
        clipId = res.clipId;
        const stored = await chrome.storage.session.get('clip');
        if (stored.clip && stored.clip.id === clipId) clip = stored.clip;
      }
      render();
    }
  );
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.clip) {
    const next = changes.clip.newValue;
    if (next && next.id === clipId) {
      clip = next;
      render();
    }
  } else if (area === 'local' && changes.targetsCache) {
    cache = changes.targetsCache.newValue || null;
    render();
  }
});

retryBtn.addEventListener('click', () => start());
clipAgainBtn.addEventListener('click', () => start(true));

// A link in a popup opens nothing on its own in some browsers.
openNoteLink.addEventListener('click', event => {
  event.preventDefault();
  if (openNoteLink.href) void chrome.tabs.create({ url: openNoteLink.href });
});

document.getElementById('opts').addEventListener('click', e => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

Promise.all([
  chrome.storage.sync.get(['showParentPicker', 'showProjectPicker']),
  chrome.storage.local.get('targetsCache'),
])
  .then(([sync, local]) => {
    settings = {
      showParent: sync.showParentPicker !== false,
      showProject: sync.showProjectPicker !== false,
    };
    cache = local.targetsCache || null;
  })
  .catch(console.error)
  .finally(() => start());
