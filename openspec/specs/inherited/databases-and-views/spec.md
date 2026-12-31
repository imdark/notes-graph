# databases-and-views Specification

## Purpose
A database is a block in a note that holds rows and typed columns and shows them through one or more views: a table, a kanban board, a Gantt timeline, and also a calendar, a list and a chart. This spec covers the database block and what every view shares (columns, filters, sorts, search), and the table, kanban and Gantt views. It is inherited code specified coarsely; the Gantt view and the collapse toggle were added by this project. Databases whose rows are tasks found across the workspace (query boards, task lists, project boards) and charts on dashboards are specified elsewhere.

## Requirements

### Requirement: A database block holds rows, columns and views

A database SHALL be a `notesgraph:database` block placed in a note, with a title, a list of columns, the cell values and a list of views. Its rows SHALL be its child blocks, each a paragraph or a list item. Choosing `Table View`, `Calendar View`, `Kanban View`, `Gantt View` or `Chart View` from the slash menu SHALL add a database after the current line with three empty rows and one view of that type, and SHALL remove the current line when it is empty.

#### Scenario: a table from the slash menu

- **WHEN** `/` is typed on an empty line and `Table View` is chosen
- **THEN** a database with three rows and one view named `Table View` takes the line's place

### Requirement: A database can have several views of six types

A database SHALL offer the view types `table`, `kanban`, `calendar`, `gantt`, `list` and `chart`, named by default `Table View`, `Kanban View`, `Calendar View`, `Gantt View`, `List View` and `Chart`. Each view SHALL keep its own filter, sort and layout. Adding or duplicating a view SHALL show the new view; deleting any view SHALL show the first remaining one.

#### Scenario: a view is added

- **WHEN** a kanban view is added to a database that has a table view
- **THEN** the database has two views and the kanban view is shown

### Requirement: Changing a view's type keeps its name and filter

Changing a view's type SHALL keep its id and name and start from the new type's defaults, except for what the conversion between the two types carries over: the filter for every pair that has a conversion, and for most pairs also the sort and the title column. A kanban turned into a chart SHALL become a bar chart that counts the cards of each group.

#### Scenario: a table becomes a kanban

- **WHEN** a table view with a filter is changed to a kanban
- **THEN** the view has the same id, name and filter and is shown as a board

#### Scenario: a kanban becomes a chart

- **WHEN** a kanban grouped by a `Status` column is changed to a chart
- **THEN** the chart is a bar chart with one bar per status, counting rows

### Requirement: Columns are typed

A database column SHALL have one of these types: `title`, `rich-text`, `number`, `select`, `multi-select`, `checkbox`, `date`, `progress`, `link`, `relation`, `image`, `created-time` or `formula`. A person SHALL be able to add, rename, retype, reorder, resize and hide columns in an editable note, and none of that in a read-only one.

#### Scenario: a column's type is changed

- **WHEN** a new column named `Age` is added and its type is switched to `Number`
- **THEN** its cells take numbers

#### Scenario: a read-only note

- **WHEN** a note with a database is read-only
- **THEN** the database's title and cells cannot be edited and the editing controls are hidden

### Requirement: A view filters its rows, hidden columns included

Each view SHALL show only the rows that pass its filter, a group of conditions joined by `and` or `or`. A condition on a column that is hidden in the view SHALL still be applied.

#### Scenario: the filtered column is hidden and matches

- **WHEN** a view filters on `status` is `Done`, the `status` column is hidden, and a row's status is `Done`
- **THEN** the row is shown

#### Scenario: the filtered column is hidden and does not match

- **WHEN** the same view holds a row whose status is `In Progress`
- **THEN** the row is not shown

### Requirement: A view sorts by several rules in order

A view SHALL sort its rows by a list of rules, each a column and a direction, applying a later rule only between rows the earlier rules leave equal.

#### Scenario: name, then age

- **WHEN** rows (Alice, 25), (Bob, 30), (Alice, 20), (Charlie, 25) are sorted by `Name` ascending and then `Age` ascending
- **THEN** the order is (Alice, 20), (Alice, 25), (Bob, 30), (Charlie, 25)

### Requirement: A database can be searched

Typing in a database's search box SHALL show only the rows with a cell that contains the text, ignoring case, and clearing it SHALL show every row again.

#### Scenario: narrowing the rows

- **WHEN** a database's three rows hold `123`, `a` and `26`, with titles `text1`, `text2`, `text3`, and `2` and then `3` are typed in the search box
- **THEN** three rows are shown after `2` and one row, the one with `123`, after `23`

### Requirement: Table columns show a statistic

A table column's footer SHALL show a statistic the person picks: counts of all rows, values, unique values, empty and not empty cells, and the percentage empty or not empty. A number column SHALL also offer sum, average, median, min, max and range. A checkbox column SHALL count checked and unchecked.

#### Scenario: counting empty titles

- **WHEN** `Count Empty` is picked for the title column of a table with three empty rows, and then one title is typed
- **THEN** the footer reads `3` and then `2`

### Requirement: Table cells and rows are edited from the keyboard

In a table, pressing Backspace with rows selected SHALL delete those rows and clear the selection. Typing a character on a focused cell that is not being edited SHALL start editing it with that character.

#### Scenario: deleting a selected row

- **WHEN** row `r1` is selected and Backspace is pressed
- **THEN** row `r1` is deleted and nothing is selected

#### Scenario: typing on a focused cell

- **WHEN** `A` is typed on a focused text cell
- **THEN** the cell's value becomes `A` and the cell is in editing state

### Requirement: A kanban groups rows by a select, multi-select or checkbox column

A kanban view SHALL group its cards by one column of type `select`, `multi-select` or `checkbox`, preferring a column whose value can be changed by dragging a card. When the database has no such column, creating a kanban SHALL add a `select` column named `Status` with the options `Todo`, `In Progress` and `Done`. Empty groups SHALL be hidden by default, except when grouping by `select` or `multi-select`. The order a person gives the cards and groups SHALL be kept.

#### Scenario: which columns can group

- **WHEN** a database has a text, a select, a multi-select and a checkbox column
- **THEN** the kanban can group by the select, multi-select and checkbox columns and not by the text column

#### Scenario: no column to group by

- **WHEN** a kanban is created for a database whose only column is text
- **THEN** a `select` column is added with the options `Todo`, `In Progress`, `Done`

#### Scenario: empty groups

- **WHEN** a kanban groups by a checkbox column, and another by a select column
- **THEN** the first hides empty groups by default and the second shows them

### Requirement: A Gantt view draws rows as bars on a timeline

A Gantt view SHALL draw a bar for each row that has a start date, from a start date column (by default the first `date` column) to an optional end date column; an end date before the start SHALL be ignored, and a row with no start date SHALL have no bar. A row flagged as a milestone SHALL be a point with no duration. The timeline SHALL zoom by `day` (the default), `week` or `month`, and SHALL shade non-working days, Saturday and Sunday by default.

#### Scenario: a row without a start date

- **WHEN** a row has no value in the start date column
- **THEN** it has no bar on the timeline

#### Scenario: an end date before the start

- **WHEN** a row's end date is earlier than its start date
- **THEN** its bar covers the start day only

### Requirement: Gantt dependencies are kept in a relation column and cannot loop

A Gantt view SHALL record that one row depends on another in a `relation` column (by default the first one). It SHALL refuse a dependency of a row on itself, one that already exists, and one that would close a loop. Dependencies on rows that are not in the view SHALL NOT be drawn.

#### Scenario: a loop

- **WHEN** row B depends on row A and a dependency of A on B is added
- **THEN** the dependency is refused

### Requirement: A Gantt view imports and exports Mermaid

A Gantt view SHALL import a Mermaid `gantt` definition, adding one row per task with its dates and its `after` links as dependencies, and SHALL report "Imported N tasks from Mermaid" or "No Mermaid gantt tasks found to import". It SHALL export the view as a Mermaid `gantt` file or as HTML.

#### Scenario: nothing to import

- **WHEN** text with no Mermaid gantt tasks is imported
- **THEN** the view shows "No Mermaid gantt tasks found to import" and no row is added

### Requirement: A database can be collapsed to its title

A database SHALL have a toggle (`database-collapse-toggle`) before its title that hides everything but the title and shows it again. The state SHALL be stored on the block as `collapsed`, so it syncs. A database that was never toggled SHALL be expanded, unless it is a task list scoped to a project or to notes with no project, which SHALL start collapsed.

#### Scenario: a database is collapsed

- **WHEN** the toggle of an expanded database is clicked
- **THEN** only its title is shown and the block's `collapsed` is true

#### Scenario: a project task list that was never toggled

- **WHEN** a database scoped to a project has no stored `collapsed` value
- **THEN** it is shown collapsed
