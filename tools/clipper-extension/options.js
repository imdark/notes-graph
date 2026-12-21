/* global listClipWorkspaces */
const input = document.getElementById('base');
const youtube = document.getElementById('yt');
const showParent = document.getElementById('show-parent');
const workspaceSelect = document.getElementById('workspace');
const workspaceStatus = document.getElementById('workspace-status');
const localNote = document.getElementById('local-note');
const saved = document.getElementById('saved');

const AUTOMATIC = '';
const LOCAL = 'local';

// The saved choice: { id, name } of a cloud workspace, 'local', or none.
let chosen = null;
let workspaces = [];

function option(value, label) {
  const el = document.createElement('option');
  el.value = value;
  el.textContent = label;
  return el;
}

function showLocalNote() {
  localNote.hidden = workspaceSelect.value !== LOCAL;
}

/** The picker: Automatic, each cloud workspace, then a local workspace. */
function renderWorkspaces() {
  const list = [...workspaces];
  // One saved earlier that isn't listed now (signed out, or left) stays.
  if (chosen && chosen.id && !list.some(w => w.id === chosen.id)) {
    list.push(chosen);
  }
  workspaceSelect.replaceChildren(
    option(AUTOMATIC, 'Automatic: my only cloud workspace, else ask in a tab'),
    ...list.map(w => option(w.id, `${w.name} (cloud)`)),
    option(LOCAL, 'A local workspace (opens a NotesGraph tab)')
  );
  workspaceSelect.value =
    chosen === LOCAL ? LOCAL : chosen && chosen.id ? chosen.id : AUTOMATIC;
  showLocalNote();
}

async function loadWorkspaces() {
  const appBase = (input.value.trim() || 'https://app.notesgraph.com').replace(
    /\/+$/,
    ''
  );
  workspaceStatus.textContent = '';
  workspaceStatus.className = 'hint';
  try {
    workspaces = await listClipWorkspaces(
      { fetch: (url, init) => fetch(url, init), subtle: crypto.subtle },
      appBase
    );
  } catch (err) {
    workspaces = [];
    workspaceStatus.className = 'hint err';
    workspaceStatus.textContent =
      err && err.kind === 'signed-out'
        ? `Sign in to NotesGraph at ${appBase} to list your cloud workspaces, then reopen this page.`
        : `Couldn't list your workspaces: ${err && err.message ? err.message : err}`;
  }
  renderWorkspaces();
}

workspaceSelect.addEventListener('change', showLocalNote);
input.addEventListener('change', () => void loadWorkspaces());

chrome.storage.sync.get(
  ['appBaseUrl', 'sendYoutubeCookies', 'showParentPicker', 'clipWorkspace'],
  ({ appBaseUrl, sendYoutubeCookies, showParentPicker, clipWorkspace }) => {
    input.value = appBaseUrl || 'https://app.notesgraph.com';
    youtube.checked = sendYoutubeCookies !== false;
    showParent.checked = showParentPicker !== false;
    chosen = clipWorkspace || null;
    void loadWorkspaces();
  }
);

document.getElementById('save').addEventListener('click', () => {
  const appBaseUrl = input.value.trim().replace(/\/+$/, '');
  const value = workspaceSelect.value;
  const picked = [...workspaces, chosen].find(w => w && w.id === value);
  chosen =
    value === LOCAL
      ? LOCAL
      : picked
        ? { id: picked.id, name: picked.name }
        : null;
  const write = chosen
    ? chrome.storage.sync.set({ clipWorkspace: chosen })
    : chrome.storage.sync.remove('clipWorkspace');
  write
    .then(() =>
      chrome.storage.sync.set({
        appBaseUrl,
        sendYoutubeCookies: youtube.checked,
        showParentPicker: showParent.checked,
      })
    )
    .then(() => {
      saved.textContent = 'Saved';
      setTimeout(() => (saved.textContent = ''), 1500);
    })
    .catch(err => {
      saved.textContent = `Not saved: ${err.message || err}`;
    });
});
