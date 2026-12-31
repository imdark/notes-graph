# databases-and-views: sources

## Code

- `blocksuite/notesgraph/model/src/blocks/database/database-model.ts`: the `notesgraph:database` block schema: `views`, `title`, `cells`, `columns`, `collapsed`, the mirror and query props, allowed parents and children.
- `blocksuite/notesgraph/blocks/database/src/configs/slash-menu.ts`: the slash menu items `Table View`, `Calendar View`, `Kanban View`, `Gantt View`, `Chart View` and the query and task items owned by other specs.
- `blocksuite/notesgraph/blocks/database/src/commands.ts`: `insertDatabaseBlockCommand`, which adds the block after the line and removes an empty line.
- `blocksuite/notesgraph/blocks/database/src/data-source.ts`: `DatabaseBlockDataSource` and `databaseViewInitTemplate` (three rows, one view).
- `blocksuite/notesgraph/blocks/database/src/database-block.ts`: the block component; `toggleCollapsed`, `collapsedByDefault`, the `database-collapse-toggle` element.
- `blocksuite/notesgraph/blocks/database/src/properties/index.ts`: `databaseBlockProperties`, the column types a database offers (`title`, `rich-text`, `link`, `created-time`, `formula` plus the presets).
- `blocksuite/notesgraph/data-view/src/property-presets/index.ts`: `propertyPresets`, the shared column types (`checkbox`, `date`, `image`, `multi-select`, `number`, `progress`, `relation`, `select`, `text`).
- `blocksuite/notesgraph/data-view/src/view-presets/index.ts`: `viewPresets`, the six view types.
- `blocksuite/notesgraph/data-view/src/core/view-manager/view-manager.ts`: `ViewManagerBase`: `viewAdd`, `viewDuplicate`, `viewDelete`, `viewChangeType`.
- `blocksuite/notesgraph/data-view/src/view-presets/convert.ts`: `viewConverts`, what each change of view type carries over.
- `blocksuite/notesgraph/data-view/src/core/view-manager/single-view.ts`: `SingleViewBase`: `setSearch`, `rowMatches`, the row pipeline shared by views.
- `blocksuite/notesgraph/data-view/src/core/filter/eval.ts`: `evalFilter`, the `and` / `or` filter groups.
- `blocksuite/notesgraph/data-view/src/core/sort/eval.ts`: comparison of rows by a list of sort rules.
- `blocksuite/notesgraph/data-view/src/core/statistics/any.ts`: the count and percent statistics every column has.
- `blocksuite/notesgraph/data-view/src/core/statistics/number.ts`: `sum`, `average`, `median`, `min`, `max`, `range`.
- `blocksuite/notesgraph/data-view/src/core/statistics/checkbox.ts`: `Checked` and `Unchecked` counts and percentages.
- `blocksuite/notesgraph/data-view/src/view-presets/table/define.ts`: `tableViewModel`, default name `Table View`.
- `blocksuite/notesgraph/data-view/src/view-presets/table/table-view-manager.ts`: `TableSingleView`, including `isShow` (filter on hidden columns).
- `blocksuite/notesgraph/data-view/src/view-presets/table/pc/controller/hotkeys.ts`: `TableHotkeysController`: Backspace on rows, typing on a focused cell.
- `blocksuite/notesgraph/data-view/src/view-presets/kanban/define.ts`: `kanbanViewModel`, default name `Kanban View`.
- `blocksuite/notesgraph/data-view/src/view-presets/kanban/group-by-utils.ts`: `canGroupable`, `pickKanbanGroupColumn`, `ensureKanbanGroupColumn` (the `Status` column), `getKanbanDefaultHideEmpty`.
- `blocksuite/notesgraph/data-view/src/view-presets/kanban/kanban-view-manager.ts`: `KanbanSingleView`: groups, card order, moving cards.
- `blocksuite/notesgraph/data-view/src/view-presets/gantt/define.ts`: `ganttViewModel`: default start date and dependency columns, zoom `day`.
- `blocksuite/notesgraph/data-view/src/view-presets/gantt/gantt-view-manager.ts`: `GanttSingleView`: `bars$`, `offDays$`, `addDependency`, `wouldCreateCycle`, milestones, `importFromMermaid`.
- `blocksuite/notesgraph/data-view/src/view-presets/gantt/mermaid.ts`: the Mermaid `gantt` parser used by the import.
- `blocksuite/notesgraph/data-view/src/view-presets/gantt/pc/view.ts`: the timeline component: zoom buttons, `runImport` messages, `exportHtml`, `exportMermaid`.

## Tests

- `blocksuite/notesgraph/data-view/src/__tests__/table.unit.spec.ts`: table filtering with hidden columns, column materialization, group collapse, number formats.
- `blocksuite/notesgraph/data-view/src/__tests__/kanban.unit.spec.ts`: kanban group-by rules, the default `Status` column, `hideEmpty` defaults, manual card and group order.
- `blocksuite/notesgraph/data-view/src/__tests__/hotkeys.unit.spec.ts`: Backspace deletes selected rows; a character key starts editing a cell.
- `tests/blocksuite/e2e/database/sort.spec.ts`: sort by `Name` then `Age`.
- `tests/blocksuite/e2e/database/database.spec.ts`: search, column width and order, title edits, read-only mode.
- `tests/blocksuite/e2e/database/statistics.spec.ts`: `Count Empty` on title, rich-text and select columns.
- `tests/blocksuite/e2e/database/column.spec.ts`: add, rename, delete, duplicate, move columns and switch their type.
- `tests/blocksuite/e2e/database/selection.spec.ts`: row, cell and kanban card selection and arrow keys.
- `tests/blocksuite/e2e/slash-menu.spec.ts`: the database items listed for `/database`; a table created from the slash menu.
- `tests/notesgraph-local/e2e/project-board.spec.ts`: Gantt bars for a project's tasks (the project board itself is another spec).

## Related specs

- `inherited/block-editor`: the slash menu and the blocks a database sits among.
- `notes/task-lines`: to-do lines, and the `Query Board`, `Query Table`, `Task List`, `Task Report` and `Task Chart` databases whose rows are tasks found across the workspace.
- `notes/projects-and-boards`: the board and Gantt chart of a project, and task lists scoped to a project.
- `notes/dashboards`: chart views used as dashboard widgets.
- `capture/calendar-integration`: calendar events shown in a calendar view.
- `notes/journal`: the per-project task lists a journal note carries.

## Requirements with no test

- A database can have several views of six types: no test adds, duplicates or deletes a view.
- Changing a view's type keeps its name and filter: no test.
- A Gantt view draws rows as bars on a timeline: `project-board.spec.ts` counts bars for a project board; the missing start date, the ignored end date, milestones, zoom and off days have no test.
- Gantt dependencies are kept in a relation column and cannot loop: no test.
- A Gantt view imports and exports Mermaid: no test of the import in a view or of either export.
- A database can be collapsed to its title: no test clicks the toggle; `query-board.spec.ts` only avoids it in a comment.
- Columns are typed: the `relation`, `image`, `date`, `created-time` and `formula` types are not covered by the column tests listed; `formula` has its own unit test of evaluation only.

## Open questions

- `blocksuite/notesgraph/blocks/database/src/configs/slash-menu.ts` describes `Kanban View` as "Visualize data in a dashboard." The view is a board of cards grouped by a column; the text looks inherited and was left as is.
- The kanban view definition throws "no groupable column found" when no group column can be resolved, but the resolver adds a `Status` column first, so the error is only reachable when the data source refuses to add a column (for example a read-only one). Is a kanban on such a source meant to fail?
- All four copy and paste tests in `tests/blocksuite/e2e/database/clipboard.spec.ts` are skipped, so cell copy and paste is not specified here.
- The spec does not cover the calendar, list and chart views beyond naming them. They need their own requirements, here or in the specs that use them.
