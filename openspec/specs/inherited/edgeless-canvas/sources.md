# edgeless-canvas: sources

## Code

- `packages/frontend/core/src/modules/edgeless-plugin/manifest.ts`: the plugin's id, name and permission.
- `packages/frontend/core/src/modules/edgeless-plugin/definition.ts`: on activation, loads the canvas code and registers the edgeless mode.
- `packages/frontend/core/src/modules/edgeless-plugin/services/edgeless-plugin.ts`: registers the built-in plugin at app start (`EdgelessPluginService`).
- `packages/frontend/core/src/modules/edgeless-plugin/views/edgeless-mode.tsx`: the mode's description: id, order, creatable, editor, view extensions.
- `packages/frontend/core/src/modules/edgeless-plugin/views/edgeless-editor.tsx`: the canvas editor component.
- `packages/frontend/core/src/modules/edgeless-plugin/views/edgeless-switch-item.tsx`: the canvas button of the mode switch and its Alt+S hint.
- `packages/frontend/core/src/modules/plugin/services/plugin.ts`: built-in plugins, disabled by default, and the stored choice (`registerBuiltin`, `setEnabled`, `BUILTIN_ENABLED_PREFIX`).
- `packages/frontend/core/src/modules/plugin/services/context-factory.ts`: the `docModes` capability a plugin registers a mode through.
- `packages/frontend/core/src/modules/doc-mode-registry/services/doc-mode-registry.ts`: the list of registered modes, `page` built in (`DocModeRegistryService`).
- `packages/frontend/core/src/blocksuite/block-suite-editor/blocksuite-editor.tsx`: picks the editor for a note's mode; falls back to page for a mode that is not registered.
- `packages/frontend/core/src/blocksuite/block-suite-mode-switch/index.tsx`: the mode switch, Alt+S, and the trash rule.
- `packages/frontend/core/src/blocksuite/block-suite-header/menu/index.tsx`: the header menu's default-mode item, shown with two modes.
- `packages/frontend/core/src/blocksuite/block-suite-editor/starter-bar.tsx`: the "Edgeless" choice on an empty note.
- `packages/frontend/core/src/components/page-list/components/new-page-button.tsx`: "New Edgeless" in the All docs new-note menu.
- `packages/frontend/core/src/modules/app-sidebar/views/add-page-button/index.tsx`: the sidebar's new-note menu, one item per creatable mode.
- `packages/frontend/core/src/commands/notesgraph-creation.tsx`: the "New Edgeless" command and its precondition.
- `packages/frontend/core/src/components/hooks/notesgraph/use-register-blocksuite-editor-commands.tsx`: the "Convert to edgeless" command and its precondition.
- `packages/frontend/core/src/components/properties/table.tsx`: hides the primary-mode and edgeless-theme properties with one mode.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/editor/general.tsx`: the new-note default mode setting, built from the creatable modes.
- `packages/frontend/core/src/desktop/dialogs/setting/general-setting/plugins/index.tsx`: the plugin switch in desktop Settings.
- `packages/frontend/core/src/mobile/dialogs/setting/plugins/index.tsx`: the plugin switch in mobile Settings.
- `blocksuite/notesgraph/blocks/root/src/edgeless/edgeless-keyboard.ts`: the canvas keys: tools, zoom, move, group, delete.
- `blocksuite/notesgraph/blocks/root/src/edgeless/edgeless-root-service.ts`: zoom actions and clamping (`setZoomByAction`).
- `blocksuite/framework/std/src/gfx/viewport.ts`: the zoom limits and step (`ZOOM_MIN`, `ZOOM_MAX`, `ZOOM_STEP`).
- `blocksuite/notesgraph/gfx`: the canvas elements and their tools (shape, connector, brush, text, group, mind map, note, link, template).
- `blocksuite/notesgraph/gfx/shape/src/draggable/shape-draggable.ts`: the `S` key of the shape tool.
- `blocksuite/notesgraph/blocks/frame`: frames and the frame tool.
- `blocksuite/notesgraph/widgets/edgeless-toolbar`: the canvas toolbar.

## Tests

- `tests/kit/src/playwright.ts`: turns the Edgeless plugin on for the end-to-end suites, through the stored choice.
- `tests/notesgraph-local/e2e/change-page-mode.spec.ts`: switching a note to the canvas by the button and by Alt+S, and making it the default, in the app.
- `tests/blocksuite/e2e/edgeless/shortcut.spec.ts`: tool keys, shape cycling, zoom keys, arrow keys, select all, delete.
- `tests/blocksuite/e2e/edgeless/basic.spec.ts`: zoom by toolbar, wheel and pinch, pan, multi-select, remembered zoom and position.
- `tests/blocksuite/e2e/edgeless/lock.spec.ts`: locked elements.
- `tests/blocksuite/e2e/edgeless/presentation.spec.ts`: presentation mode and frame order.
- `tests/blocksuite/e2e/edgeless/shape.spec.ts`: shapes.
- `tests/blocksuite/e2e/edgeless/mindmap.spec.ts`: mind maps.

## Related specs

- `apps/plugin-platform`: plugins, their permissions, and the Settings screen that turns them on and off.
- `inherited/block-editor`: the page editor a canvas note falls back to, and the text inside note cards.
- `inherited/quick-search`: the create-as-edgeless item and the commands list.
- `mcp/mcp-create-content`: the MCP tools that draw on a canvas.
- `apps/android-app`: the phone app, where canvas editing is behind its own flag.

## Requirements with no test

- The canvas is a built-in plugin that is off by default: the suites only set the stored choice to on.
- Turning the plugin on adds the edgeless document mode: turning it off is not tested.
- Nothing offers the canvas while the plugin is off.
- A note saved in canvas mode opens as a page while the plugin is off.
- The mode switch changes a note between page and canvas: the trash rule. Switching by the button and by Alt+S is tested.
- The canvas has tools chosen from a toolbar or by key: `F` with a selection, and the `V`, `T`, `N`, `E` and Shift+`P` keys. `S`, `P`, `H`, `C` and shape cycling are tested.
- The canvas zooms between 10% and 600%: the two limits.

## Open questions

- The Settings screens show an "Uninstall" button for built-in plugins too. Uninstalling Edgeless removes it from the list until the next start, when it is registered again; the stored choice is not cleared. Whether a built-in should be uninstallable is not decided.
- With the plugin off, a note whose primary mode is `edgeless` opens as a page and nothing tells the person why. The note list's "Edgeless" filter value in the primary-mode filter is still offered by `doc-primary-mode.tsx`.
- `definition.ts` says the canvas code loads only once the plugin is enabled. The page editor still imports canvas pieces (the scroll-anchoring widget reads the canvas viewport), so how much is deferred was not measured.
- The comment in the end-to-end `shortcut.spec.ts` says the `t` text key was removed, but the key is still bound in `edgeless-keyboard.ts`.
