const input = document.getElementById('base');
const youtube = document.getElementById('yt');
const saved = document.getElementById('saved');

chrome.storage.sync.get(
  ['appBaseUrl', 'sendYoutubeCookies'],
  ({ appBaseUrl, sendYoutubeCookies }) => {
    input.value = appBaseUrl || 'https://app.notesgraph.com';
    youtube.checked = sendYoutubeCookies !== false;
  }
);

document.getElementById('save').addEventListener('click', () => {
  const appBaseUrl = input.value.trim().replace(/\/+$/, '');
  chrome.storage.sync.set(
    { appBaseUrl, sendYoutubeCookies: youtube.checked },
    () => {
      saved.textContent = 'Saved';
      setTimeout(() => (saved.textContent = ''), 1500);
    }
  );
});
