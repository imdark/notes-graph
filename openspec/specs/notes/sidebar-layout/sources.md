# sidebar-layout: sources

## Code

- `packages/frontend/core/src/modules/app-sidebar/layout.ts`: the layout's shape, the default from the old switches (`layoutFromLegacy`), cleaning a stored value (`normalizeLayout`), the links the app got since it was saved (`fromStored`), and every edit: move, add, remove, rename, pick pages.
- `packages/frontend/core/src/modules/app-sidebar/services/sidebar-layout.ts`: `SidebarLayoutService`: the layout in use (saved or built from the switches), the editor flag, saving only on a change, reset.
- `packages/frontend/core/src/modules/app-sidebar/stores/sidebar-layout.ts`: `SidebarLayoutStore`: the `sidebarLayout` row in the person's settings for the workspace.
- `packages/frontend/core/src/modules/app-sidebar/entities/app-sidebar.ts`: `AppSidebar`: the link ids, the operations links, the old switches and their defaults, open state and width.
- `packages/frontend/core/src/modules/app-sidebar/impls/storage.ts`: the device storage of the sidebar state, under the prefix `app-sidebar-state:`.
- `packages/frontend/core/src/modules/app-sidebar/index.ts`: registers the module's services.
- `packages/frontend/core/src/modules/app-sidebar/views/index.tsx`: the sidebar frame: open, floating and small-screen states, the width limits 248 and 480, the 20 px rule, the mask.
- `packages/frontend/core/src/components/hooks/use-responsive-siedebar.ts`: closes the sidebar at 540 px and turns small-screen mode on at 768 px (`useResponsiveSidebar`).
- `packages/frontend/core/src/desktop/pages/workspace/layouts/workspace-layout.tsx`: the workspace page that runs that hook.
- `packages/common/infra/src/storage/memento.ts`: how the storage prefix is put before a key (`wrapMemento`).
- `packages/frontend/core/src/modules/db/schema/schema.ts`: the `settings` table (key, value) the layout is kept in.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/appearance/sidebar-layout-editor.tsx`: the editor: cards, rows, drag and drop, the buttons and menus.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/appearance/index.tsx`: Appearance settings: the editor, or the old section and button switches when the flag is off.
- `packages/frontend/core/src/components/root-app-sidebar/index.tsx`: the sidebar: top links, sections, panels, the pinned Operations section with the flag off, the Sessions section.
- `packages/frontend/core/src/components/root-app-sidebar/doc-link.tsx`: a page row in the sidebar, hidden while the page is missing or in the trash.
- `packages/frontend/core/src/types/dnd.ts`: the drag payloads `sidebar-item` and `sidebar-section`.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flags `enable_sidebar_layout_editor`, `enable_sidebar_top_sections`, `enable_sidebar_sessions`.
- `packages/frontend/i18n/src/resources/en.json`: the editor's texts.
- `.claude/skills/verify-notes-graph/features/sidebar-layout.md`: how to drive the editor in the real app, with its test ids.

## Tests

- `packages/frontend/core/src/modules/app-sidebar/__tests__/layout.spec.ts`: the default layout from the switches, cleaning stored values, links added by a later release, every edit, landing places of a drag, sections among the top links.
- `packages/frontend/core/src/modules/app-sidebar/entities/__tests__/app-sidebar.spec.ts`: default open state and width, storing them, the Operations switch and hidden buttons.

## Related specs

- `inherited/doc-organization`: the built-in panels themselves (Notes, Favorites, Tags, Collections) and the page picker.
- `notes/projects-and-boards`: the Projects panel.
- `notes/journal`: the Journal link.
- `notes/note-graph`: the Graph link.
- `capture/discover-feed`: the Discover link.
- `capture/virtual-views`: the virtual views listed under the sections.
- `agents/agent-run-lifecycle`: the Agents link and the Sessions section.
- `automations/automations`: the Automations link.
- `automations/machine-health-monitoring`: the Monitoring link.
- `platform/specs-page`: the Specs link, which its flag can hide.
- `automations/workspace-secrets`: the Secrets link.
- `platform/release-and-deploy`: the Deployments link.
- `platform/feature-flags`: how the three flags are turned on and off.
- `inherited/local-first-sync`: how a person's settings for a workspace sync.

## Requirements with no test

- A saved layout is kept per person and workspace and synced.
- The layout editor can be switched off.
- Sections are reordered in the editor: the buttons and the drag. The moves are tested.
- Pages are picked into a list: the picker, `Deleted page`, and a trashed page in the sidebar. Setting the pages is tested.
- People make, name and remove their own sections: the title field and the empty text. Add, rename and remove are tested.
- Built-in panels can be removed and shown again: the card and the menu. Remove and add are tested.
- The top links can hold sections of their own: the flag and the button. The moves are tested.
- The sidebar draws the layout in two parts.
- The Sessions section follows the Agents link.
- The saved layout names its entries by type and kind: that this is what is written to the settings row. The shapes themselves are what the layout tests compare.
- The sidebar's width and open state are kept on the device: the 248 to 480 px limits and floating.
- A narrow window closes or floats the sidebar.

## Open questions

- A layout saved between the release that added Specs and the one that added `known` does not say whether Specs was removed, so a person who removed it then sees it once more.
- `enable_sidebar_top_sections` only hides the `New section` button of the top links. With it off, sections already among the top links are still drawn, and a custom section can still be dragged into the top links.
- The mobile app's navigation does not read the layout; it is a desktop sidebar feature only.
- With a saved layout, the old switches no longer change anything, but they are still stored, and `Reset to default` goes back to whatever they say.
- A page in a section that was deleted stays in the saved layout as `Deleted page` until removed by hand.
- The feature note says the editor "needs" `enable_sidebar_layout_editor`; the code also ignores a saved layout with the flag off, so turning the flag off changes the sidebar back at once.
- The link names Agents, Automations, Deployments, Specs, Monitoring and Secrets are fixed English in the editor and in the sidebar.
- The feature note calls the editor "Sidebar"; in the app that is the title of the Appearance group above it, and the editor is titled `Sidebar layout`.
- The narrow-window rules act only when a resize crosses 540 px or 768 px. A window that is already narrow when the app loads keeps the stored open state and does not float.
- A section among the top links can be dragged down only onto a card below. With no section below there is nothing to drop it on.
- Whether a section is open or closed is kept by the sidebar's own collapse state, not in the layout, so it does not follow the person to other devices.
