# Projects and their boards

Works signed out. The sidebar lists projects twice, under Notes and under
Projects; scope a selector to `navigation-panel-projects` to get one.

- Add a project: `navigation-panel-bar-add-project-button`, type the name into
  `rename-modal-input`, Enter.
- Expand it by clicking its name. "Board and Gantt chart"
  (`project-board-<projectId>`) is its first row and opens
  `@/project-board-<projectId>`, a note made on that first click. Flag:
  `enable_project_board`, on by default.
- The note has one block with two tabs, Board and Gantt chart. It holds the
  to-dos of the project's notes and those under a heading with the project's
  name in any note. A journal made after the project has that heading.
- An empty project shows `project-board-hint` above the tabs.

`tests/notesgraph-local/e2e/project-board.spec.ts` drives all of it, headless
(checked 2026-12-24).

Known, and not from boards: Rename in the menu of a collapsed project does
nothing, as its dialog is only mounted while the project is expanded.

In `verify-app.sh eval`, a debug Chrome window behind others counts as hidden
and its timers slow down, so a script with many short waits can take minutes.
