# Editor (a note)

Route: `@/<docId>`. A fresh workspace opens on its "Getting Started" note.
Works signed out.

New note with text (checked 2026-12-11):

```bash
scripts/verify-app.sh eval "(async () => { document.querySelector('[data-testid=sidebar-new-page-button]').click(); await new Promise(r => setTimeout(r, 1500)); return location.pathname; })()"
scripts/verify-app.sh type "Title{Enter}First line"
scripts/verify-app.sh shot note-typed
```

New note puts the caret in the title, so `type` writes the title, `{Enter}`
moves to the first paragraph. The new note shows in the sidebar under Inbox.

- `type` sends real key events, so markdown shortcuts and input rules fire
  (`- [ ] ` makes a to-do).
- A "Link under existing note" panel opens over the right of a new note; it
  covers part of the page in screenshots.
- The editor is the same code on mobile; for touch and Gboard input see
  [mobile.md](mobile.md).
