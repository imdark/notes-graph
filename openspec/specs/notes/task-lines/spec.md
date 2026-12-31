# task-lines Specification

## Purpose
A task is a line of a note. Its status, its dates, its tags and its type are written in the line's own text, org-mode style, so the text is the record and every view reads and writes the same thing. This spec covers the status and its chip, the date stamps, tags, properties and task types, what the search index keeps of a task, the query that finds tasks across a workspace and the boards built on it, and scheduling or repeating a block or a note. How agents take and hand back tasks is in `agents/task-claims`; a project's own board is in `notes/projects-and-boards`.

## Requirements

### Requirement: A line's status is its chip, its typed prefix or its checkbox

The app SHALL read a line's status, in this order, from: a status chip (the first character of the text, carrying the `orgStatus` attribute that holds the status text); a typed status at the start of the text, followed by whitespace; else, for a to-do list item, its checkbox, `[ ]` when unchecked and `[X]` when checked. A line with none of these has no status.

#### Scenario: a checkbox item with no annotation

- **WHEN** a list holds an unchecked item "Unchecked task" and a checked item "Checked task" and is mirrored as a kanban
- **THEN** "Unchecked task" is under Todo and "Checked task" under Done, and ticking the first moves its card to Done without writing an annotation

#### Scenario: a typed keyword

- **WHEN** a list item is typed as `DONE Task three` in a list mirrored as a kanban
- **THEN** its card is in the Done column

### Requirement: Only known words are typed statuses on a board

Boards and task lists SHALL take a typed first word as a status only when it is `[ ]`, `[x]`, `[X]`, `[-]`, one of TODO, DONE, DOING, WIP, STRT, NEXT, STARTED, IN-PROGRESS, WAITING, HOLD, BLOCKED, CANCELLED, CANCELED, FAILED, QUEUED, COMMITTED, MERGED and DEPLOYED, or the name of one of that board's own lanes. Any other capitalised first word MUST be read as a word of the task. The search index is looser: any first word of 2 to 25 capitals, `_` or `-` that starts with a capital is a status.

#### Scenario: a known keyword and a plain word

- **WHEN** lines start with `BLOCKED`, `[-]` and `API`
- **THEN** the first two are statuses and `API` is not

#### Scenario: a plain word on a project board

- **WHEN** a bullet reads `API docs` and the index returns it as a task with the status `api`
- **THEN** a board scoped to a project does not show it as a task

### Requirement: Status texts are shown under three labels

The app SHALL show `[ ]` and `TODO` as "Todo", `[-]`, `WIP`, `STRT` and `DOING` as "In Progress", and `[x]`, `[X]` and `DONE` as "Done". Any other status text SHALL be shown as written. Two statuses that come to the same label SHALL count as the same status.

#### Scenario: a custom keyword

- **WHEN** a line's status text is `WAITING`
- **THEN** its chip reads `WAITING`

### Requirement: Typing a status keyword at the start of a line makes a chip

Typing `TODO`, `DONE`, `DOING`, `WIP` or `STRT` and a space as the very first thing on a line SHALL replace the keyword with a status chip holding it, with the caret after the chip. The same word later in the line, and any other keyword, MUST be left as typed text.

#### Scenario: at the start of a line

- **WHEN** a person types `TODO ` at the start of an empty line
- **THEN** the line starts with a "Todo" chip and the caret is after it

#### Scenario: in the middle of a line

- **WHEN** a person types `buy a TODO list`
- **THEN** the text stays as typed

### Requirement: The status chip changes or removes the status

A status chip SHALL show the status label. Clicking it in an editable note SHALL open a menu of "Todo", "In Progress" and "Done", with the current one marked, and "Remove status". Picking a status SHALL set the chip's text to `[ ]`, `[-]` or `[X]`. "Remove status" SHALL delete the chip and the one space after it. In a read-only note the chip MUST NOT open a menu.

#### Scenario: Done is picked from the chip

- **WHEN** a person clicks the chip of "Task one", which reads "In Progress", and picks "Done"
- **THEN** the chip reads "Done" and a kanban mirroring the list shows the card under Done

### Requirement: A status change logs when the task started and closed

When a line's status is changed from its chip or from a board, the app SHALL add a `CLOSED` stamp with the current time on entering a done status, unless the line has one; SHALL remove `CLOSED` on leaving done; and SHALL add a `STARTED` stamp the first time the line enters a status that is neither the starting one nor done. From the chip, "Done" is done, "Todo" the starting status and anything else in progress; on a board the lane's role decides.

#### Scenario: a card is moved to In Progress, then marked Done

- **WHEN** the card "Task one" is moved to In Progress and its chip is then set to Done
- **THEN** the line carries a "Started" badge after the move, and both "Started" and "Closed" badges after Done

### Requirement: Dates are written as org stamps

A date on a task line SHALL be written `KEYWORD: <YYYY-MM-DD Ddd>` for `SCHEDULED` and `DEADLINE` and `KEYWORD: [YYYY-MM-DD Ddd]` for `CLOSED`, `STARTED` and `CREATED`, with ` HH:MM` added unless the time is local midnight. When reading, the weekday and the time SHALL be optional and either bracket accepted. A stamp SHALL be read whether it is a chip (a character carrying the `orgTimestamp` attribute) or typed text.

#### Scenario: a date-only deadline

- **WHEN** a deadline of local midnight on Monday 20 July 2026 is written
- **THEN** the text is `DEADLINE: <2026-07-20 Mon>`

#### Scenario: a completion time

- **WHEN** a task is closed at 14:30 on Friday 17 July 2026
- **THEN** the text is `CLOSED: [2026-07-17 Fri 14:30]`

### Requirement: A stamp the app writes is one chip at the end of the line

Setting a date SHALL first remove duplicate stamps of that keyword, keeping the earliest. It SHALL then update an existing chip in place, turn an existing typed stamp into a chip where it stands, or append a new chip at the end of the line after a space. Clearing a date SHALL remove the stamp and the space before it. The date badge SHALL show the keyword's name (Scheduled, Deadline, Closed, Started, Created) and the date, and in an editable note offer "Remove date".

#### Scenario: a restarted task

- **WHEN** a line holds two `STARTED` stamps and its start is set again
- **THEN** one `STARTED` stamp is left on the line

### Requirement: Enter on a task line leaves its stamps behind

When Enter splits a task line that ends in metadata (date stamps, the status chip, an `@agent` claim), the metadata SHALL stay on the original line. With the caret at or after the end of the words the new line SHALL be blank; with the caret inside the words only the words after it SHALL move down; with the caret before the words the whole task SHALL move down under a blank line. A line with no trailing metadata SHALL split as any line does.

#### Scenario: Enter at the end of the words

- **WHEN** Enter is pressed after "fix the bug" on a line that goes on with an `@agent` claim and a `STARTED` stamp
- **THEN** the new line is blank and the original line is unchanged

#### Scenario: Enter inside the words

- **WHEN** Enter is pressed after "fix" on the same line
- **THEN** the new line reads "the bug" and the original keeps its status, "fix", the claim and the stamp

### Requirement: Chips are exported as their org text

When a note is turned into Markdown or plain text, a status chip SHALL be written as its status text (`[ ]`, `[-]`, `[X]` or the keyword) and a date chip as its stamp. In HTML a status SHALL be a `span` with class `org-status` and a date a `time` element with class `org-timestamp` and the stamp in `data-org-timestamp`.

#### Scenario: a done task exported to Markdown

- **WHEN** a line with a Done chip and a `CLOSED` chip is exported to Markdown
- **THEN** the line holds `[X]` and `CLOSED: [...]` as text

### Requirement: Hash tokens on a line are tags and properties

In a block's text, `#word` at the start or after whitespace SHALL be a tag and `#key:value` a property. A tag or key is letters, digits, `_` and `-`; a value may also hold `.`. Both SHALL be kept lower-case and once each. A `#` glued to a word, as in `c#`, MUST NOT be a tag. Typing `#goal` and a space SHALL mark the tag as a goal tag while the text stays `#goal`.

#### Scenario: a tag and a property

- **WHEN** a line reads `Fix login #Personal #type:bug`
- **THEN** its tags are `personal` and its properties `type:bug`

### Requirement: A task's type is its type property

A `#type:<x>` token on a task line SHALL give its board card a type badge: Bug, Feature, Chore or Epic for `bug`, `feature`, `chore` and `epic`, and the capitalised value for any other. A card's menu SHALL set, replace or remove the token in the line's text.

#### Scenario: a bug

- **WHEN** a task line holds `#type:bug` and is shown on a board
- **THEN** its card has the badge "Bug", and picking Feature from the card's menu changes the badge to "Feature"

### Requirement: The index keeps a task's status, dates and place

For each list item the block index SHALL keep `orgStatus`, the status label in lower case with spaces as `-` (`todo`, `in-progress`, `done`, or the keyword), and `scheduledAt`, `deadlineAt`, `startedAt` and `closedAt` from its stamps, as local time `YYYY-MM-DDTHH:mm` with no zone. For a to-do list item it SHALL also keep `todoStatus` (`todo` or `done`) and `todoTrail`: the text of up to 6 ancestor blocks joined by ` › `, cut to its last 79 characters after `…` when longer than 80.

#### Scenario: a task under a heading

- **WHEN** an unchecked to-do "task" is nested under a line "Inbox"
- **THEN** the index holds it with `todoStatus: todo` and `todoTrail: Inbox`

#### Scenario: a bullet with a typed status

- **WHEN** a bulleted list item reads `WAITING on the bank`
- **THEN** the index holds it with `orgStatus: waiting` and no `todoStatus`

### Requirement: Tasks are found by status scope, tags and properties

A task query SHALL match blocks by one status scope: unchecked to-dos only; any to-do checkbox; or, by default, any block with an org status or a to-do checkbox. Every tag and every property asked for MUST be on the block, compared exactly. Each hit SHALL carry the note id, block id, text, trail and whether it is done: its `orgStatus`, or its `todoStatus` when it has none, equals `done`. Hits SHALL be ordered by note id, then block id.

#### Scenario: done by status or by checkbox

- **WHEN** the index returns tasks with `orgStatus: done`, with `orgStatus: merged` and `todoStatus: todo`, and with no `orgStatus` and `todoStatus: done`
- **THEN** the first and third are done and the second is not

### Requirement: A task query joins the device's index and the server's

A task query SHALL ask both the on-device index and the server's, each for at most 1000 hits, and give the union, one hit per block. It SHALL emit as soon as one index answers and mark the result complete only when both have. An index that errors SHALL count as answering with nothing. An index silent for 15 seconds SHALL count as answered with nothing, and an answer that arrives later MUST still be used. Field values that arrive as arrays SHALL be read by their first entry.

#### Scenario: the local index answers late

- **WHEN** neither index has answered after 15 seconds, and the local index then returns one task
- **THEN** the query first gives no hits marked complete, then the one task

#### Scenario: the phone's index returns arrays

- **WHEN** the index returns a hit whose `docId` is `["doc"]` and `blockId` is `["block"]`
- **THEN** the hit is for note `doc` and block `block`

### Requirement: A query board shows the tasks that match its scope

The slash menu SHALL offer "Query Board", "Query Table", "Task List", "Task Report" and "Task Chart", each asking for `#tag` and `#key:value` tokens (none means every task; cancelling adds nothing) and adding a database whose rows are the workspace's matching tasks that are list items. Rows MUST NOT be added or reordered there; deleting a row SHALL delete the line from its note. A task with no text after its status and no child blocks SHALL be left out.

#### Scenario: a board of one tag

- **WHEN** "Query Board" is chosen and `ew` is entered, and a to-do elsewhere reads `Big epic #ew #type:epic`
- **THEN** a kanban is added that holds a card "Big epic"

#### Scenario: an empty checkbox

- **WHEN** a matching to-do holds only a status chip and has no children
- **THEN** it is not a row of the board

#### Scenario: a task whose text is a link

- **WHEN** a matching to-do's whole text is a link to another note
- **THEN** it is a row of the board

### Requirement: A query board can be narrowed by status and by deadline

A query board's scope MAY name statuses, keeping only tasks whose status has one of those labels, and a number of days, keeping only tasks whose `DEADLINE` is no later than that many days from now. "Task Report" SHALL add four headed boards on one scope: "In progress" (a kanban of In Progress tasks), "Due soon" (deadline within 7 days), "Todo" and "Done" (tables by status).

#### Scenario: due soon

- **WHEN** a board's scope has 7 days, and matching tasks have a deadline in 3 days, a deadline in 10 days, and no deadline
- **THEN** only the task due in 3 days is a row

### Requirement: A query board loads at most 200 tasks

When a query matches more than 200 tasks, a board SHALL load 200 of them: tasks not done before done ones, then those in the most recently created notes. Tasks in notes not yet open on the device SHALL be loaded 10 at a time, retried after 120, 300, 700, 1500, 3000 and 5000 ms while their notes arrive, and the board SHALL show as loading until the query is complete and no task is waiting.

#### Scenario: 300 matches

- **WHEN** a query matches 250 open and 50 done tasks
- **THEN** the board loads 200 open tasks and none of the done ones

### Requirement: A list can be mirrored as a table or a kanban

When the text selection covers only list items, the selection toolbar SHALL offer "Mirror as Table" and "Mirror as Kanban". Either SHALL add a database after the list whose rows are the unbroken run of list items around the selected one, and MUST leave the list where it is. Adding a row SHALL add a list item of the same kind to the run, moving a row SHALL move the item, and deleting a row SHALL delete the item from the note.

#### Scenario: a bullet list mirrored as a table

- **WHEN** the bullets Apple, Banana and Cherry are selected and "Mirror as Table" is pressed
- **THEN** the list still has its 3 items and a table after it has the rows Apple, Banana and Cherry

#### Scenario: edits go both ways

- **WHEN** " Pie" is typed after Apple in the list, and a row is then added in the table
- **THEN** the first row reads "Apple Pie" and the list has a fourth item

### Requirement: A task nested under a task is shown inside its parent

On a board whose rows are list items, a row nested directly under another row SHALL NOT be a card or top-level row of its own. On a kanban the parent's card SHALL list its child list items that have a status, with a count of done over all; clicking a child SHALL switch it between `[X]` and `[ ]`, the `CLOSED` stamp and the checkbox following. In a list view children SHALL show under their parent, which folds, and a row the view's filter hides SHALL stay while a row under it passes.

#### Scenario: an epic with two children

- **WHEN** a to-do `Big epic #ew #type:epic` has the to-dos "Child one" and "Child two" nested under it and a query board on `ew` is shown
- **THEN** there is one card "Big epic" with the badge "Epic", two children inside it and the count "0/2", and clicking "Child one" makes the count "1/2"

#### Scenario: a done parent with an open subtask

- **WHEN** a list view hides done tasks and a done task has one open subtask
- **THEN** the done parent is still shown, with the open subtask under it

### Requirement: A list view ticks tasks and opens them where they are written

In a list view of such a board each row SHALL have a tick box, ticked when the line's status is Done. Ticking SHALL choose the first lane whose role is done, as the Status column would. Unticking SHALL remove the line's status chip or typed status and change nothing else. On a query board, rows SHALL be grouped under a row for their note, which opens the note; a task row SHALL show the headings above it and, when clicked, open its note at that block.

#### Scenario: a task is ticked in a Task List

- **WHEN** the tick box of an open task is pressed in a Task List whose lanes are Todo, In Progress and Done
- **THEN** the line gets a Done chip and a `CLOSED` stamp, and a to-do item's checkbox is ticked

### Requirement: A board's Status column is the line's status

On a board whose rows are list items (a mirrored list or a query board), a select column named "Status" SHALL show each row's status as the option of the same label. Choosing an option SHALL write the line's chip: `[ ]`, `[-]` or `[X]` for Todo, In Progress and Done, and for any other option its name in capitals with other characters as `-`. Clearing the cell SHALL remove the status. A to-do item's checkbox SHALL be ticked exactly when the chosen lane is a done lane.

#### Scenario: a card is moved to another lane

- **WHEN** the card "Task one" of a list mirrored as a kanban is moved to In Progress
- **THEN** the list item shows an "In Progress" chip and the list still has its items

### Requirement: Lanes have roles, written into the note as text

Each lane of a status board SHALL have a role: start, progress, blocked or done. With none set, Todo is start, Done is done, a name containing block, wait, hold or stuck is blocked, and anything else progress. After a lane change the board SHALL write its lanes into the note as one line `#+SEQ_TODO: <active lanes> | <done lanes>`, blocked lanes marked `(b)`, updating the note's existing such line or adding one right above the board.

#### Scenario: a blocked lane is added

- **WHEN** a lane named Blocked with the role blocked is added to a board
- **THEN** the note's `#+SEQ_TODO:` line holds `BLOCKED(b)`

### Requirement: Date columns are the line's stamps, by column name

On such a board a date column SHALL read and write the line's stamp by its name, case ignored: Scheduled, Planned start, Plan start or Start date for `SCHEDULED`; Deadline, Due, Due date, Planned end, Plan end or End date for `DEADLINE`; Started or Start time for `STARTED`; Closed, Completed or End time for `CLOSED`; Created, Created at or Create time for `CREATED`, which falls back to the block's creation time. Other date columns SHALL keep their values in the database.

#### Scenario: a deadline is set from a table

- **WHEN** a date is put in the Deadline cell of a mirrored task
- **THEN** the task's line ends with a Deadline badge for that date

### Requirement: A task's timeline bar is worked out from its stamps

Date columns named "Timeline start" and "Timeline end" SHALL be computed. The end is the `CLOSED` time for a done task, else the deadline, else today for a task under way (not at the start, not done, not cancelled or failed), else none. The start is the first of scheduled, started, created and the note's creation time that is not after the end's day, else the end. Writing the start SHALL set `SCHEDULED`; writing the end SHALL set `CLOSED` for a done task and `DEADLINE` otherwise.

#### Scenario: a task under way

- **WHEN** a task with status `[-]`, `BLOCKED` or `COMMITTED` was started on 20 December and today is 24 December
- **THEN** its bar runs from 20 December to today

#### Scenario: a finished task with a later deadline

- **WHEN** a done task was created on 10 December, closed on 15 December and has a deadline of 31 December
- **THEN** its bar runs from 10 December to 15 December

#### Scenario: a cancelled task

- **WHEN** a task's status is `CANCELLED` and it has no dates but its creation
- **THEN** its bar has no end

### Requirement: A block can be scheduled on a date

The slash menu item "Schedule", offered on blocks that hold text, SHALL open an editor for a date and an optional start and end time. Saving SHALL record, in the note's `scheduleBlocks` property under the block's id, the date, the times and the block's text at that moment, replacing any repeat on the block; Save MUST be disabled until a date is chosen. "Remove" SHALL be offered when the block is already scheduled and delete the entry.

#### Scenario: a time range

- **WHEN** a block is scheduled on a date from 09:00 to 10:00
- **THEN** the block shows a chip with the date and "9:00 AM – 10:00 AM", and clicking the chip reopens the editor

### Requirement: A block or a note can repeat

The slash menu item "Repeat" SHALL offer for a block: "Don't repeat", "Every day", "Weekly" (one weekday, or "Every weekday" for Monday to Friday) and monthly on today's day of the month. A note's page menu SHALL offer "Repeat" with: don't repeat, every day, every week on today's weekday, every weekday, and monthly on today's day. A choice SHALL store a rule that starts today: on the block's `scheduleBlocks` entry, replacing a one-off date, or in the note's `schedule` property.

#### Scenario: a block repeats every weekday

- **WHEN** "Repeat", "Weekly", "Every weekday" is chosen on a block
- **THEN** the block's entry holds a weekly rule for Monday to Friday starting today, and its chip reads "Every Mon, Tue, Wed, Thu, Fri"

#### Scenario: Don't repeat on a block with a one-off date

- **WHEN** "Repeat", "Don't repeat" is chosen on a block that is scheduled on a date
- **THEN** the block's `scheduleBlocks` entry is deleted, the date with it

### Requirement: A repeat rule gives the days it falls on

A rule SHALL be daily, weekly on given weekdays, or monthly on a day of the month, active from its `start` date to its optional `until` date, both included. A monthly rule SHALL have no occurrence in a month without that day. Its label SHALL be "Every day" (also for all seven weekdays), "Every Mon, Wed" with the days in week order from Sunday, "Weekly" with no day, or "Monthly on the 1st". One expansion SHALL look at no more than 3660 days.

#### Scenario: monthly on the 31st

- **WHEN** a rule repeats monthly on day 31 and the range is the month of February
- **THEN** it has no occurrence in the range

### Requirement: The occurrences of a range come from blocks, repeating notes and dated notes

The occurrences between two dates SHALL be: each scheduled block dated in the range; each day a repeating block's or note's rule falls on; and each note with no rule whose `journal` date is in the range. Notes in the trash MUST be left out. A note recorded as the instance of a repeating note for a date SHALL stand in for that day's occurrence, listed once. Occurrences SHALL be ordered by date, then title; a block's title is the text kept when it was scheduled, else the note's title.

#### Scenario: a block scheduled inside the range

- **WHEN** a block with the text "Call the bank" is scheduled on a day in the range
- **THEN** the range holds one occurrence on that day titled "Call the bank" that names the note and the block
