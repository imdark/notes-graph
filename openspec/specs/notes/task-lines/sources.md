# task-lines: sources

## Code

- `blocksuite/notesgraph/shared/src/utils/org-status.ts`: the three canonical statuses, `orgStatusLabel`, `orgStatusText`, `parseOrgStatusPrefix`, the known typed keywords (`isTypedOrgStatus`), `orgStatusMatches`.
- `blocksuite/notesgraph/shared/src/utils/org-timestamp.ts`: the stamp format and parser, finding, setting, removing and de-duplicating stamps, `applyOrgStatusTimestamps`, the Enter split that keeps metadata, date column names (`orgKeywordForDateColumn`).
- `blocksuite/notesgraph/shared/src/utils/org-lanes.ts`: lane roles, `inferLaneRole`, and the `#+SEQ_TODO:` line.
- `blocksuite/notesgraph/shared/src/utils/org-timeline.ts`: `taskTimeline` and the "Timeline start" and "Timeline end" column names.
- `blocksuite/notesgraph/shared/src/utils/org-type.ts`: the `#type:<x>` token and its badges.
- `blocksuite/notesgraph/shared/src/utils/goal-tag.ts`: the `#goal` tag as a whole token.
- `blocksuite/notesgraph/shared/src/types/index.ts`: the text attributes `orgStatus`, `orgTimestamp`, `orgTag`, `orgMention`.
- `blocksuite/notesgraph/inlines/preset/src/nodes/org-status-node.ts`: the status chip and its menu.
- `blocksuite/notesgraph/inlines/preset/src/nodes/org-timestamp-node.ts`: the date badge and "Remove date".
- `blocksuite/notesgraph/inlines/preset/src/inline-spec.ts`: registers the chip, badge, tag and mention as inline elements.
- `blocksuite/notesgraph/inlines/preset/src/markdown.ts`: typing a status keyword or `#goal` (`OrgStatusKeywordMarkdown`, `GoalTagMarkdown`).
- `blocksuite/notesgraph/inlines/preset/src/adapters/org-status.ts`: chips written as org text in Markdown, plain text and HTML.
- `blocksuite/notesgraph/blocks/list/src/commands/split-list.ts`: Enter on a list item uses the metadata-keeping split.
- `blocksuite/notesgraph/blocks/paragraph/src/commands/split-paragraph.ts`: the same for a paragraph.
- `packages/common/reader/src/reader.ts`: what the index keeps of a block: `collectOrgTaskProps`, `collectHashtags`, `todoStatus`, `todoTrail`.
- `packages/common/native/src/doc_parser/read/org_task.rs`: the server-side copy of that extraction.
- `blocksuite/notesgraph/shared/src/services/block-task-index-service.ts`: the task query's filter and result types, `taskBodyIsEmpty`, trail sections.
- `packages/frontend/core/src/blocksuite/view-extensions/editor-view/block-task-index-service.ts`: the task query over the device's and the server's index.
- `blocksuite/notesgraph/blocks/database/src/org-task-rows-data-source.ts`: boards whose rows are list items: the Status column, date columns, timeline columns, lane declaration, type badges.
- `blocksuite/notesgraph/blocks/database/src/mirror-data-source.ts`: a list mirrored as a table or kanban: the run of list items, adding, moving and deleting rows.
- `blocksuite/notesgraph/blocks/root/src/configs/toolbar.ts`: the toolbar's "Mirror as Table" and "Mirror as Kanban".
- `blocksuite/notesgraph/data-view/src/view-presets/list/pc/view.ts`: the list view's tick box, note rows, breadcrumb and opening a row.
- `blocksuite/notesgraph/data-view/src/view-presets/list/list-view-manager.ts`: a filtered-out row stays while a row under it passes.
- `blocksuite/notesgraph/data-view/src/view-presets/kanban/pc/card.ts`: child tasks and the done count inside a kanban card.
- `blocksuite/notesgraph/blocks/database/src/query-data-source.ts`: query boards: scope, status and due filters, the 200 task limit, loading in batches, `insertTaskReport`.
- `blocksuite/notesgraph/blocks/database/src/configs/slash-menu.ts`: the slash items Query Board, Query Table, Task List, Task Report and Task Chart.
- `blocksuite/notesgraph/model/src/blocks/database/database-model.ts`: the database properties `queryTags`, `queryProps`, `queryStatus`, `queryDueInDays`.
- `packages/frontend/core/src/modules/schedule/recurrence.ts`: repeat rules, their occurrences and labels, time labels.
- `packages/frontend/core/src/modules/schedule/services/schedule.ts`: `ScheduleService`: the `schedule` and `scheduleBlocks` properties and `occurrencesInRange$`.
- `packages/frontend/core/src/blocksuite/view-extensions/schedule/slash-menu.ts`: the slash items "Schedule" and "Repeat".
- `packages/frontend/core/src/blocksuite/view-extensions/schedule/schedule-block-widget.ts`: the chip on a scheduled block.
- `packages/frontend/core/src/desktop/dialogs/selectors/block-schedule.tsx`: the date and time editor of a scheduled block.
- `packages/frontend/core/src/components/schedule/doc-repeat-menu.tsx`: the page menu's "Repeat" choices.
- `packages/backend/server/src/plugins/registry/task-status.ts`: the server's reading and writing of a status on a stored note (specified in `agents/task-claims`).

## Tests

- `blocksuite/notesgraph/shared/src/__tests__/utils/org-timeline.unit.spec.ts`: timeline bars for tasks not begun, under way, finished and cancelled; timeline column names; known typed keywords.
- `blocksuite/notesgraph/shared/src/__tests__/utils/org-split.unit.spec.ts`: Enter at the end of the words, inside them, before them, and on a line with no trailing metadata.
- `blocksuite/notesgraph/shared/src/__tests__/utils/goal-tag.unit.spec.ts`: `#goal` as a whole token, the goal's title, adding and removing the tag.
- `packages/frontend/core/src/blocksuite/view-extensions/editor-view/block-task-index-service.spec.ts`: a late local answer, array-valued fields, done by status or checkbox, a timer after a real answer.
- `packages/frontend/core/src/__tests__/task-body-empty.spec.ts`: which tasks count as empty: only a status, only spaces; a link or formula is content.
- `packages/frontend/core/src/__tests__/task-trail-sections.spec.ts`: splitting a trail into sections and matching one by name.
- `tests/notesgraph-local/e2e/blocksuite/database/mirror.spec.ts`: a mirrored list as table and kanban: the list stays, edits go both ways, typed `DONE`, moving a card writes a chip, STARTED and CLOSED badges, the chip's menu, checkbox items.
- `blocksuite/notesgraph/data-view/src/__tests__/list.unit.spec.ts`: list rows grouped under their note; a done parent kept while a subtask is open.
- `tests/notesgraph-local/e2e/blocksuite/database/lanes.spec.ts`: lane roles, adding a lane, the `#+SEQ_TODO:` line with `BLOCKED(b)`.
- `tests/notesgraph-local/e2e/blocksuite/database/task-type.spec.ts`: the `#type` badge on a card and setting it from the card's menu.
- `tests/notesgraph-local/e2e/blocksuite/database/epic-cards.spec.ts`: child tasks inside an epic's card.
- `packages/backend/server/src/plugins/registry/__tests__/task-status.spec.ts`: the server's status reading and writing.

## Related specs

- `agents/task-claims`: how the server and the app mark a run's tasks queued, in progress and back to to-do, and the server's own status reading.
- `notes/projects-and-boards`: a project's board and Task List, and the project scope of a task query.
- `notes/journal`: the "Scheduled" list of a day and the Task Lists of a day's sections.
- `notes/dashboards`: charts of tasks.
- `mcp/mcp-write`: `update_task` and `file_task`, which write statuses and stamps from the server.
- `agents/agent-memory-and-rules`: goals, the task lines tagged `#goal`.
- `inherited/databases-and-views`: the table, kanban, list and Gantt views these boards are shown in.
- `inherited/block-editor`: the slash menu and the other typing rules.
- `platform/search-index-and-embeddings`: the index the task fields are kept in.
- `automations/automations`: triggers on a task's status.

## Requirements with no test

- Only known words are typed statuses on a board: the lane-name case and the project board dropping a plain bullet. The keyword list is tested.
- Status texts are shown under three labels.
- Typing a status keyword at the start of a line makes a chip.
- The status chip changes or removes the status: "Remove status" and the read-only case. Picking Done is tested.
- Dates are written as org stamps.
- A stamp the app writes is one chip at the end of the line: de-duplication, updating in place, clearing, "Remove date".
- Chips are exported as their org text.
- Hash tokens on a line are tags and properties: the token rules and typing `#goal`.
- The index keeps a task's status, dates and place.
- Tasks are found by status scope, tags and properties: the three status scopes, the exact tag and property check, the order. The done flag is tested.
- A task query joins the device's index and the server's: the 1000 hit limit, the union, an index that errors.
- A query board shows the tasks that match its scope: the slash items other than Query Board, cancelling, and deleting a row. Query Board and the empty-task rule are tested.
- A list can be mirrored as a table or a kanban: moving and deleting a row. Mirroring and adding a row are tested.
- A task nested under a task is shown inside its parent: the `CLOSED` stamp and the checkbox after a child is clicked. The card, the count and the list view's kept parent are tested.
- A list view ticks tasks and opens them where they are written: ticking, unticking, opening a row. Grouping under the note is tested.
- A query board can be narrowed by status and by deadline.
- A query board loads at most 200 tasks.
- Date columns are the line's stamps, by column name.
- A task's timeline bar is worked out from its stamps: writing the start and the end. The computed bar is tested.
- A block can be scheduled on a date.
- A block or a note can repeat.
- A repeat rule gives the days it falls on.
- The occurrences of a range come from blocks, repeating notes and dated notes.

## Open questions

- Four readers decide what a typed first word is, each with its own rule: boards (a known keyword or a lane name), the search index and the server (any word of 2 to 25 capitals), and the app's task claim (its own keyword list, see `agents/task-claims`). So a bullet "API docs" is indexed as a task with status `api`, and only project boards drop it again; a plain query board on tags can still show it.
- Typing makes a chip only for TODO, DONE, DOING, WIP and STRT. The other known keywords (WAITING, BLOCKED, ...) stay typed text until a board rewrites them.
- The status chip's menu offers only Todo, In Progress and Done, so a custom status can be set from a board lane but not from the chip.
- Unticking a row in a list view looks for a lane whose role is `todo`. Lane roles are start, progress, blocked and done, so none is found and the status is removed instead of going back to Todo; the `CLOSED` stamp and a to-do item's ticked checkbox are left, so such an item still reads as done. `blocksuite/notesgraph/blocks/database/src/org-task-rows-data-source.ts` says the removal is for a board with no such lane; whether `start` was meant is not recorded.
- A card's type can be set from the desktop kanban's card menu only. The mobile kanban shows the badge and the child tasks but has no way to set a type.
- Scheduling a date on a block that repeats replaces the repeat, and choosing a repeat drops the block's time; the code says so, the menus do not.
- A scheduled block keeps the text it had when it was scheduled. Editing the block later does not update the title shown in the "Scheduled" list.
- `packages/frontend/core/src/components/schedule/doc-repeat-menu.tsx` says full weekday choice "lives on the Schedule page", and the slash menu says a scheduled block shows on "the Schedule page". There is no such page or route today; occurrences show only on journals.
- `packages/frontend/core/src/modules/schedule/services/schedule.ts` can make an editable instance of one occurrence of a repeating note (`materializeOccurrence`). Nothing calls it, so the "instance stands in for the occurrence" rule only applies to notes that already carry `scheduleInstance`.
- `packages/frontend/core/src/blocksuite/view-extensions/schedule/schedule-block-widget.ts` notes that the chip's placement was checked by typecheck only, not in the editor.
- Stamps are written and read in the device's local time with no zone, so a time stamped on one device reads as the same wall-clock time on a device in another zone.
- Every note with a `journal` date counts as an occurrence of that date, but the journal's "Scheduled" list and calendar dots leave those out.
