# dashboards: sources

## Code

- `packages/frontend/core/src/blocksuite/dashboard/model.ts`: the two block schemas (`notesgraph:dashboard`, `notesgraph:widget`), their properties and defaults, the allowed children, `MAX_DASHBOARD_COLUMNS`.
- `packages/frontend/core/src/blocksuite/dashboard/dashboard-block.ts`: `DashboardBlockComponent`: the header, the column buttons, the add buttons, the grid and tile spans, the 640 px rule.
- `packages/frontend/core/src/blocksuite/dashboard/widget-block.ts`: `WidgetBlockComponent`: the settings panel, the header, the stat, line, bar, task and pie drawings, the messages, loading of readings, the task recount.
- `packages/frontend/core/src/blocksuite/dashboard/chart-data.ts`: `parseReadingValue`, `chartSeries`, `valueDomain`, `formatValue`, `countTaskStatuses`, `pieSlices`.
- `packages/frontend/core/src/blocksuite/dashboard/slash-menu.ts`: the slash items and where a new block goes (`insertionPoint`).
- `packages/frontend/core/src/blocksuite/dashboard/framework.ts`: gives charts access to the app's services, so they can read monitors.
- `packages/frontend/core/src/blocksuite/view-extensions/dashboard/index.ts`: registers the two block views and the slash menu in the editor.
- `packages/frontend/core/src/blocksuite/store-extensions/dashboard/index.ts`: registers the two schemas for note storage.
- `packages/frontend/core/src/modules/workspace/global-schema.ts`: adds the two schemas to the workspace's schema.
- `packages/frontend/core/src/modules/agents/services/monitors.ts`: `MonitorsService`: the monitor list, its refresh every 60 s while watched (`REFRESH_MS`), and a monitor's readings.
- `packages/frontend/core/src/modules/agents/services/task-claim.ts`: `readTaskStatus`, the status a list item counts under, and its own list of typed status words (`TYPED_STATUS_KEYWORDS`).
- `blocksuite/notesgraph/model/src/blocks/paragraph/paragraph-model.ts`: a paragraph names the dashboard as a parent it may sit in; the other tile blocks' models do the same.
- `blocksuite/notesgraph/shared/src/utils/org-status.ts`: `orgStatusLabel`, the label a status is counted under.

## Tests

- `packages/frontend/core/src/blocksuite/dashboard/model.spec.ts`: where a dashboard and a chart may sit, which blocks are tiles, no nesting of dashboards or databases.
- `packages/frontend/core/src/blocksuite/dashboard/chart-data.spec.ts`: the number in a value, the latest numeric readings, the scale of a flat and a spread series, task counts and their order, pie slices.

## Related specs

- `automations/block-monitors`: monitors, their checks and readings, and the `/Monitor` command.
- `notes/task-lines`: task statuses and their labels; the "Task Chart" of tasks across the workspace.
- `agents/task-claims`: the app's reading of a task's status that the task chart counts with.
- `inherited/databases-and-views`: the Chart view of a table, a different chart.
- `inherited/block-editor`: the slash menu and the blocks used as tiles.

## Requirements with no test

- Tiles flow in rows of one to four columns.
- A dashboard's header names it and adds tiles.
- The slash menu adds dashboards and charts.
- A chart is a block with a kind and a source: the defaults and the border. Its place in a note is tested.
- A chart is set up from its settings panel.
- A chart's header shows what it charts and when it was checked.
- Line and bar charts plot a monitor's readings over time: the drawing. The scale is tested.
- A stat shows the latest value and how it changed.
- A monitor chart says why it has nothing to draw.
- A monitor chart follows its monitor.
- A task chart counts this note's tasks by status: which blocks count, the recount and the empty text. The counts and their order are tested.
- A pie chart shows shares of a whole: the sources and the legend. The slices are tested.
- A pie chart says why it has nothing to slice.
- Chart numbers are shortened for labels.

## Open questions

- A task chart counts list items only. A paragraph or heading with a status chip is a task on boards and is not counted here.
- The task chart reads statuses with the task claim's own keyword list, not the list boards use (see `notes/task-lines`). The claim's list lacks `STARTED`, `IN-PROGRESS` and `FAILED`, so a bullet typed with one of them is a task on a board and is not counted here.
- No Markdown, HTML or plain-text adapter names the two blocks, and no test covers what an export or a copy does with a dashboard, its tiles or a chart.
- A stat whose latest value has no number shows that text, but its change line still compares the last two readings that had numbers.
- A stat keeps the chart's `points` (30 at first) for its small line, though its panel has no `Readings` field to change it.
- The settings panel opens each time a chart with nothing chosen is shown, not only when it is first added.
- The dashboard header's add buttons offer no pie chart; a pie is added from the slash menu or by changing a chart's `Show`.
- A pie of monitors with a ticked monitor that was deleted or has no number silently leaves that slice out.
- The texts of both blocks are fixed English, not translated.
- The model's comment for `tasks` and the UI say "this note's tasks"; a chart of the tasks of a project or the workspace is the database Chart view, not this block.
