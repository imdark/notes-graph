# Journal

Route: `@/journals`, or the sidebar's Journal (`data-testid=slider-bar-journals-button`).
Works signed out.

A fresh workspace shows today's date with "No Journal" and a "Create Daily
Journal" button, above a week strip (checked 2026-12-11). Click the button to
get today's journal note, then edit it as in [editor.md](editor.md).

Once the day has a journal, `open @/journals` opens it, after a reload too
(PERSONAL-522, checked 2026-12-15). To type in it, focus the first
`notesgraph-paragraph [contenteditable=true]` and call `type` straight after;
check the text is on screen before you reload, as focus sometimes drops
between calls.

Journal items synced from a calendar and agent-filed tasks come from the
server; they need a cloud workspace.

## Weather

The weather band works signed out: the browser asks Open-Meteo itself. It is
off in a fresh workspace. Turn it on with a place, then reload (checked
2026-12-13):

```bash
scripts/verify-app.sh eval "localStorage.setItem('global-state:editor-setting', JSON.stringify({journalWeather: 'true', journalWeatherPlace: JSON.stringify({name: 'London', latitude: 51.51, longitude: -0.13})})); location.reload(); 'ok'"
```

A journal page then shows the sky (`journal-weather`). Tapping the weather
(`journal-weather-open-day`) opens the day hour by hour
(`journal-weather-day`). On today's and later pages, a row under the weather
says what to wear (`journal-weather-wear`); it opens the same day, with what to
wear and why at the top (`journal-weather-wear-why`) (checked 2026-12-15;
banked as `tests/notesgraph-local/e2e/journal-weather.spec.ts`). The band hides its hours
strip at 520px and under. To
see that phone layout in the desktop-width debug Chrome, load the page in a
390px iframe and drive `document.querySelector('iframe').contentDocument`:

```bash
scripts/verify-app.sh eval "(() => { const url = location.href; document.documentElement.innerHTML = ''; const f = document.createElement('iframe'); f.src = url; f.style.cssText = 'width:390px;height:844px;border:0;position:fixed;top:0;left:0'; document.documentElement.appendChild(f); return 'ok'; })()"
```
