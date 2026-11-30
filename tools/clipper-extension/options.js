const input = document.getElementById('base');
const youtube = document.getElementById('yt');
const showParent = document.getElementById('show-parent');
const showProject = document.getElementById('show-project');
const saved = document.getElementById('saved');

chrome.storage.sync.get(
  ['appBaseUrl', 'sendYoutubeCookies', 'showParentPicker', 'showProjectPicker'],
  ({ appBaseUrl, sendYoutubeCookies, showParentPicker, showProjectPicker }) => {
    input.value = appBaseUrl || 'https://app.notesgraph.com';
    youtube.checked = sendYoutubeCookies !== false;
    showParent.checked = showParentPicker !== false;
    showProject.checked = showProjectPicker !== false;
  }
);

document.getElementById('save').addEventListener('click', () => {
  const appBaseUrl = input.value.trim().replace(/\/+$/, '');
  chrome.storage.sync.set(
    {
      appBaseUrl,
      sendYoutubeCookies: youtube.checked,
      showParentPicker: showParent.checked,
      showProjectPicker: showProject.checked,
    },
    () => {
      saved.textContent = 'Saved';
      setTimeout(() => (saved.textContent = ''), 1500);
    }
  );
});
