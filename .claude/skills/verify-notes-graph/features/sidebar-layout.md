# Sidebar layout editor

Settings → Appearance, "Sidebar" editor. Works signed out (checked
2026-12-23). It needs the `enable_sidebar_layout_editor` flag (on by
default); sections inside the top links need `enable_sidebar_top_sections`
(on by default).

## Reaching it

Click `[data-testid=settings-modal-trigger]`, then
`[data-testid=appearance-panel-trigger]`. The editor is
`[data-testid=sidebar-layout-editor]`, well below the top of the Appearance
page: scroll an element into view before you shoot it or drag from it.

- Top links card: `[data-testid=sidebar-layout-top-links]`. Its rows are
  `[data-testid=sidebar-layout-item]`; a section inside it is
  `[data-testid=sidebar-layout-top-section-<id>]`, with its own rows, "Pages…"
  and "Add link". The card's own buttons: "Pages…"
  (`sidebar-layout-choose-pages`), "Add link" (shown when a link is hidden)
  and "New section" (`sidebar-layout-new-top-section`). A query like
  `card button` also finds the buttons of the sections inside it: skip those
  inside `[data-testid^=sidebar-layout-top-section-]`.
- Sections below: `[data-testid=sidebar-layout-section-<id>]` (Operations is
  `operations`; built-in panels are `notes`, `projects`, ...). The bottom
  "New section" is `sidebar-layout-new-section`; "Reset to default" shows
  once the layout is changed.
- A section's title is an input (`sidebar-layout-section-title`): it commits
  on Enter or blur. Focus and select it in `eval`, then `type` the title.
- Rows and section headers have up/down buttons (aria-label "Move up" /
  "Move down") and a remove button (`sidebar-layout-remove-item`,
  `sidebar-layout-remove-section`).
- "Pages…" opens the doc picker: `[data-testid=doc-selector-layout]`, rows
  `doc-list-item` with a `doc-list-item-select` checkbox, then
  `doc-selector-confirm-button`.
- "Add link" is a menu: send a `pointerdown` then `click` to the button, then
  click the `[role=menuitem]`.

## Dragging

There is no mouse drag in `verify-app.sh`; synthetic HTML drag events work:
`dragstart` on the draggable element itself (the row or card,
`closest('[draggable=true]')`, not the grip in it) with the pointer over
its grip, then `dragenter`/`dragover`/`drop` on `document.elementFromPoint`
at the target, then `dragend`. Both ends must be on screen. A drop goes by
which half of the target card the point is in, so the bottom of a card's
header still drops before the card.

## In the sidebar

The top links sit in the part that doesn't scroll; a section among them is
`[data-testid=sidebar-top-section-<id>]`, a collapsible section whose header
is its `[role=switch]` (`data-collapsed` on the root). Sections below are
`[data-testid=sidebar-section-<id>]` inside the scroll container. Links:
`[data-testid=graph]`, `[data-testid=discover]`,
`[data-testid=slider-bar-journals-button]`.

The layout is kept for the workspace and survives a reload.
