# All docs

Route: `@/all`, or the sidebar's All docs. Works signed out.

A fresh workspace lists Getting Started, Home and "How to use folder and
Tags", grouped by when they were last updated ("Today · 3", "Never Updated ·
1"), each row with its title, the start of its text, created and updated
times, a star and a "⋮" menu (checked 2026-12-15). Tabs at the top: Docs,
Collections, Tags; then view toggles, Display and New doc.

A new note shows here at once with its title and the start of its body; a
long title without spaces stays on one line in its row (checked 2026-12-15
with a 50-character German word).

Reach it from a note without a reload (keeps the page's console hook):

```bash
scripts/verify-app.sh eval "(async () => { const ws = location.pathname.split('/')[2]; history.pushState(null, '', '/workspace/' + ws + '/all'); dispatchEvent(new PopStateEvent('popstate')); await new Promise(r => setTimeout(r, 1500)); return location.pathname; })()"
```

Rows have no `page-list-item` testid; find one by its text.
