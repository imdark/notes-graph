# dashboards Specification

## Purpose

A dashboard is a block in a note whose child blocks sit side by side as tiles. A chart is a block that shows a monitor's values (latest value, line, bars), the note's tasks counted by status, or a pie of either. This spec covers the two blocks, how they are added and set up, and what each chart shows.

## Requirements

### Requirement: A dashboard is a block of tiles in a note

A dashboard SHALL be a block of type `notesgraph:dashboard` placed directly in a note, with a `title` (empty at first) and `columns` (3 at first). Each child block is one tile. The children allowed are paragraphs, list items, callouts, code, formulas, images, bookmarks, attachments, embeds and charts. A dashboard MUST NOT hold another dashboard or a database.

#### Scenario: Blocks that are tiles

- **WHEN** a paragraph, a list item, a callout, a code block, an image, a bookmark or a chart is put in a dashboard
- **THEN** the block is accepted

#### Scenario: No nesting

- **WHEN** a dashboard or a database is put in a dashboard
- **THEN** the block is refused

### Requirement: Tiles flow in rows of one to four columns

A dashboard SHALL lay its tiles out left to right, `columns` to a row, wrapping onto the next row. `columns` is rounded and held between 1 and 4. A chart tile SHALL span the number of columns its `span` says, at least 1 and never more than the row has. On a screen 640 px wide or narrower every tile SHALL take a full row. An editable dashboard shows the buttons `1` to `4` under `Columns`; pressing one sets `columns`.

#### Scenario: A chart wider than the row

- **WHEN** a chart with `span` 4 sits in a dashboard with 2 columns
- **THEN** the chart spans 2 columns

#### Scenario: A stored value out of range

- **WHEN** a dashboard's `columns` is 9
- **THEN** it is laid out with 4 columns

### Requirement: A dashboard's header names it and adds tiles

A dashboard SHALL show a title field with the placeholder `Dashboard`, and, when the note is editable, the buttons `+ Text` (adds an empty paragraph tile and puts the caret in it), `+ Chart` (a line chart), `+ Stat` and `+ Tasks`, each adding a tile at the end. The buttons show on hover or focus, and always on a device with no hover. A dashboard with no tiles SHALL say `Empty dashboard. Add a tile with the buttons above.`. In a read-only note the title cannot be changed and no buttons show.

#### Scenario: Adding a task chart

- **WHEN** `+ Tasks` is pressed on a dashboard with two tiles
- **THEN** a chart of kind `tasks` is the third tile

#### Scenario: Read-only note

- **WHEN** a dashboard is shown in a read-only note
- **THEN** it has no `Columns` or `+` buttons and its title field is disabled

### Requirement: The slash menu adds dashboards and charts

The slash menu SHALL offer `Dashboard`, `Chart`, `Stat`, `Task chart` and `Pie chart`. `Dashboard` SHALL add a dashboard holding a task chart, a stat and an empty text tile. `Chart` adds a line chart, the others a chart of their kind. A chart goes after the caret's block, inside the dashboard when the caret is in one of its tiles; a dashboard always goes in the note, after the top-level block that holds the caret. The caret's line SHALL be removed when it is an empty paragraph with no children.

#### Scenario: Dashboard on an empty line

- **WHEN** `Dashboard` is chosen on an empty line of a note
- **THEN** the line is replaced by a dashboard with three tiles: a chart of kind `tasks`, a chart of kind `stat` and an empty paragraph

#### Scenario: Dashboard chosen inside a tile

- **WHEN** `Dashboard` is chosen with the caret in a text tile of a dashboard
- **THEN** the new dashboard is added to the note after the first dashboard, not inside it

#### Scenario: Chart chosen inside a tile

- **WHEN** `Pie chart` is chosen with the caret in a text tile of a dashboard
- **THEN** a chart of kind `pie` is added to that dashboard after the tile

### Requirement: A chart is a block with a kind and a source

A chart SHALL be a block of type `notesgraph:widget`, placed in a note or in a dashboard, with no children. Its `kind` is `stat`, `line`, `bar`, `tasks` or `pie`. A new chart has kind `stat`, no monitor, `points` 30, `span` 1 and pie source `tasks`. A chart outside a dashboard is drawn with its own border.

#### Scenario: A chart in a note

- **WHEN** a chart is put directly in a note
- **THEN** the block is accepted

### Requirement: A chart is set up from its settings panel

An editable chart SHALL have a `Chart settings` button that opens and closes a panel with: `Show` (`Latest value`, `Line chart`, `Bar chart`, `Tasks by status`, `Pie chart`); for a pie, `Slices` (`Tasks by status`, `Monitors' latest values`) with a tick box per monitor for the latter; for a monitor chart, `Monitor` (monitors by name) and, except for a stat, `Readings` (`Last 10`, `Last 30`, `Last 100`); `Title`; and in a dashboard `Width` (1 to 4 columns). A read-only chart has no button.

#### Scenario: New chart with no monitor

- **WHEN** a line chart with no monitor, or a pie of monitors with none ticked, is shown in an editable note
- **THEN** its settings panel is open, and its `Done` button closes it

#### Scenario: No monitors in the workspace

- **WHEN** the panel of a monitor chart is opened in a workspace with no monitors
- **THEN** the monitor list is disabled and reads `No monitors yet`, with a hint to type `/Monitor` on a line to create one

#### Scenario: Width outside a dashboard

- **WHEN** the panel of a chart placed directly in a note is opened
- **THEN** it has no `Width` field

### Requirement: A chart's header shows what it charts and when it was checked

A chart's title SHALL be its own `title`; when that is empty, `Tasks` for a chart of tasks, `Monitors` for a pie of monitors, or the monitor's name; and failing those the name of its kind. Beside it, a chart of one monitor that has run SHALL show `checked <date and time>`, with the monitor's latest value before it on a line or bar chart. A chart of tasks SHALL show `in this note`.

#### Scenario: Task chart with no title

- **WHEN** a chart of kind `tasks` has an empty title
- **THEN** its header reads `Tasks` and `in this note`

### Requirement: A monitor's value is charted by the first number in it

A reading's number SHALL be the first number in its text, with thousands separators dropped; a reading with no number, or with no value, has none. A line or bar chart SHALL plot the latest `points` readings that have a number, oldest first.

#### Scenario: Numbers in text

- **WHEN** the values are `$1,234.50`, `72°F`, `-3.2%`, `3 open, 2 closed` and `.5`
- **THEN** their numbers are 1234.5, 72, -3.2, 3 and 0.5

#### Scenario: No number

- **WHEN** the value is `in stock`, empty or missing
- **THEN** it has no number

#### Scenario: The latest two of five readings

- **WHEN** readings at times 1 to 5 hold `10`, `20`, `30`, `error page` and no value, and `points` is 2
- **THEN** the chart plots 20 and then 30

### Requirement: Line and bar charts plot a monitor's readings over time

A line chart SHALL draw the readings as a line with a dot on the latest one, a vertical scale from the lowest to the highest value, and the first and last reading's times below. When all values are equal the scale is widened by a tenth of the value on each side, or by 1 when the value is 0. A bar chart SHALL draw one bar per reading from zero, downwards for a negative value. Hovering a reading shows its value and time.

#### Scenario: A flat series

- **WHEN** the only reading is 5
- **THEN** the scale runs from 4.5 to 5.5

#### Scenario: A flat series at zero

- **WHEN** the only reading is 0
- **THEN** the scale runs from -1 to 1

#### Scenario: Low and high

- **WHEN** the readings are 3 and -1
- **THEN** the scale runs from -1 to 3

### Requirement: A stat shows the latest value and how it changed

A stat SHALL show the monitor's latest value: as a formatted number when it holds one, otherwise as its text, and `—` when there is none. With two or more numeric readings it SHALL also show the change since the one before: `▲`, `▼` or `■`, the signed difference, the percentage of the earlier value when that is not 0, and `since <date and time>`, with a small line of the readings below.

#### Scenario: A value with no number

- **WHEN** the monitor's latest value is `in stock` and none of its readings holds a number
- **THEN** the stat shows `in stock` and no change

#### Scenario: A rise

- **WHEN** the last two numeric readings are 100 and 110
- **THEN** the stat shows 110 and `▲ +10 (+10%)` with the time of the earlier reading

### Requirement: A monitor chart says why it has nothing to draw

A chart of one monitor SHALL show: `Charts show in the NotesGraph app.` where monitors cannot be read (an export or a preview); `Pick a monitor in ⚙ to chart its values.` with no monitor chosen; `That monitor is gone or not loaded yet.`, or the reason the monitor list failed, when the chosen monitor is not in the list; the error text when its readings fail to load; and, for a line or bar chart with no number to plot, `Loading…`, `Its values have no numbers to chart.` or `No readings yet.`.

#### Scenario: Readings with no numbers

- **WHEN** a line chart's monitor has readings and none holds a number
- **THEN** the chart says `Its values have no numbers to chart.`

#### Scenario: Monitor deleted

- **WHEN** a chart's monitor is no longer in the workspace's list
- **THEN** the chart says `That monitor is gone or not loaded yet.`

### Requirement: A monitor chart follows its monitor

While a chart is on screen the app SHALL read the workspace's monitor list at once and again every 60 s, and a chart of one monitor SHALL load that monitor's readings again whenever the monitor's last-run time changes or another monitor is chosen. On a change of monitor the old readings MUST NOT be drawn while the new ones load, and an answer for a monitor that is no longer the chosen one MUST be dropped.

#### Scenario: A new reading

- **WHEN** the monitor a line chart shows runs again
- **THEN** within 60 s the chart loads the readings again and draws the new one

#### Scenario: Another monitor is chosen

- **WHEN** `Monitor` in the panel is changed from one monitor to another
- **THEN** the first monitor's line is gone at once and the chart says `Loading…` until the second one's readings arrive

### Requirement: A task chart counts this note's tasks by status

A chart of kind `tasks` SHALL count the list items of its own note that have a status: a status chip, a typed status the app's task claim knows, or a to-do checkbox. Counts are grouped under `Todo`, `In Progress`, `Done`, or the status word itself, one bar per group. The order is Todo, In Progress, then other statuses with the larger count first and by name on a tie, then Done. The chart recounts 300 ms after an edit to the note. With no tasks it says `No tasks in this note yet.`.

#### Scenario: Eight tasks

- **WHEN** the note's tasks have the statuses `[X]`, `[ ]`, `QUEUED`, `DONE`, `[-]`, `[ ]`, `COMMITTED` and `COMMITTED`
- **THEN** the rows are Todo 2, In Progress 1, COMMITTED 2, QUEUED 1, Done 2

#### Scenario: A typed word the task claim does not know

- **WHEN** the note's only list item is a bullet that reads `FAILED nightly build`
- **THEN** the chart says `No tasks in this note yet.`

#### Scenario: A status on a paragraph

- **WHEN** a paragraph starts with a Done chip and the note has no list item
- **THEN** the chart says `No tasks in this note yet.`

### Requirement: A pie chart shows shares of a whole

A chart of kind `pie` SHALL slice either the note's tasks by status, in the task chart's order, or the latest values of the ticked monitors, in the order they were ticked. A part that is zero, negative or not a number MUST be left out, and so MUST a ticked monitor that is not in the list or whose latest value holds no number. The pie shows the total of the drawn parts in its middle and, per slice, a colour, a label, the value and the share as a whole percentage.

#### Scenario: Three statuses

- **WHEN** the parts are Todo 1, In Progress 1 and Done 2
- **THEN** the slices are 25%, 25% and 50%, starting at 0, 25 and 50 round the circle

#### Scenario: One part

- **WHEN** the only part is Done 3
- **THEN** it is the whole circle

#### Scenario: Parts with no share

- **WHEN** the parts are 0, -2, not a number, and 4
- **THEN** only the part of 4 is drawn

#### Scenario: Nothing to share

- **WHEN** there are no parts, or the only part is 0
- **THEN** no slice is drawn

### Requirement: A pie chart says why it has nothing to slice

A pie of tasks SHALL say `No tasks in this note yet.` when the note has no task. A pie of monitors SHALL say `Charts show in the NotesGraph app.` where monitors cannot be read, and `Tick monitors in ⚙ to slice their values.` with no monitor ticked. When no part is left to draw, a pie SHALL show the reason the monitor list failed, or else `Nothing above zero to slice yet.`.

#### Scenario: A new pie of monitors

- **WHEN** a pie's `Slices` is set to `Monitors' latest values` and no monitor is ticked
- **THEN** it says `Tick monitors in ⚙ to slice their values.`

#### Scenario: Ticked monitors with no numbers

- **WHEN** the two ticked monitors' latest values are `in stock` and `0`
- **THEN** the pie says `Nothing above zero to slice yet.`

### Requirement: Chart numbers are shortened for labels

A number shown on a chart SHALL be written in the reader's locale: compact with at most 1 decimal from 10,000 up, with no decimals from 100 up, with at most 2 decimals from 1 up, and with at most 4 decimals below 1.

#### Scenario: A large value

- **WHEN** a value of 12,500 is shown in an English locale
- **THEN** it reads `12.5K`
