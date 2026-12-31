# projects-and-boards: sources

## Code

- `packages/backend/server/src/core/projects/resolvers/project.ts`: the GraphQL operations (`ProjectResolver`, `WorkspaceProjectsResolver`) and their permission checks (`assertProjectManage`).
- `packages/backend/server/src/core/projects/service.ts`: `ProjectService`: nesting rules, the note grants written when members or notes change, delete, convert.
- `packages/backend/server/src/core/projects/types.ts`: the GraphQL types and inputs, the `ProjectMemberRole` values `member` and `admin`.
- `packages/backend/server/src/core/projects/index.ts`: the server module.
- `packages/backend/server/src/models/project.ts`: `ProjectModel`: the rows of projects, members and project notes; the creator added as admin; list order.
- `packages/backend/server/schema.prisma`: the tables `projects`, `project_members`, `project_docs`, and the parent link that is set to null on delete.
- `packages/backend/server/src/schema.gql`: the published GraphQL schema with the project fields and mutations.
- `packages/common/graphql/src/graphql/set-project-parent.gql`: one of the client's project documents; the others sit beside it.
- `packages/frontend/core/src/modules/projects/stores/projects.ts`: `ProjectsStore`: server calls for a cloud workspace, the device table for a local one, with the same rules.
- `packages/frontend/core/src/modules/projects/services/projects.ts`: `ProjectsService`: the operations the app calls, each followed by a re-read of the list.
- `packages/frontend/core/src/modules/projects/entities/projects.ts`: `Projects`: the live project list.
- `packages/frontend/core/src/modules/projects/services/project-board.ts`: `ProjectBoardService`: making, retitling and trashing a project's board note.
- `packages/frontend/core/src/modules/projects/utils/project-board-seed.ts`: the board note's id, title and first content as a fixed update.
- `packages/frontend/core/src/modules/projects/index.ts`: registers the module.
- `packages/frontend/core/src/modules/db/schema/schema.ts`: the device table `projects` (name, docIds, createdAt, parentId).
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/projects/index.tsx`: the sidebar's Projects section and its add button.
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/projects/empty.tsx`: the "No projects" placeholder.
- `packages/frontend/core/src/desktop/components/navigation-panel/nodes/project/index.tsx`: a project in the tree: its menu, the board row, nested projects and notes.
- `packages/frontend/core/src/desktop/components/navigation-panel/sections/notes/index.tsx`: the Notes section: projects as roots, project notes and boards kept out of Inbox.
- `packages/frontend/core/src/mobile/components/navigation/sections/projects/index.tsx`: the Projects section on mobile.
- `packages/frontend/core/src/desktop/dialogs/project-members/index.tsx`: the members dialog.
- `packages/frontend/core/src/modules/permissions/entities/members.ts`: the workspace member list the dialog reads, one page of 8 (`PAGE_SIZE`).
- `packages/frontend/core/src/desktop/dialogs/add-to-project/index.tsx`: the project picker.
- `packages/frontend/core/src/desktop/dialogs/convert-to-project/index.tsx`: the convert dialog with related notes.
- `packages/frontend/core/src/desktop/dialogs/link-visibility-confirm/index.tsx`: the dialog for a link that crosses a project boundary.
- `packages/frontend/core/src/blocksuite/block-suite-editor/use-doc-project-link-guard.ts`: watches a page's new links and opens that dialog.
- `packages/frontend/core/src/blocksuite/block-suite-editor/lit-adaper.tsx`: turns the link watch on for editable pages of a workspace that is not local.
- `packages/frontend/core/src/blocksuite/block-suite-header/menu/index.tsx`: the page menu's "Move to project", "Copy to project" and "Convert to project".
- `packages/frontend/core/src/desktop/components/navigation-panel/nodes/doc/operations.tsx`: "Convert to project" in a note's sidebar menu.
- `packages/frontend/core/src/mobile/pages/workspace/detail/page-header-more-button.tsx`: "Convert to project" in the mobile page menu.
- `packages/frontend/core/src/blocksuite/view-extensions/editor-view/projects-service.ts`: gives the editor's blocks the project list (id, name, note ids).
- `blocksuite/notesgraph/blocks/database/src/query-data-source.ts`: the project and no-project scope, plain bullets left out, `withStatusLanes`, note order, `addProjectBoardBlock`.
- `blocksuite/notesgraph/blocks/database/src/database-block.ts`: the scope line, the empty-project hint, and the collapsed default.
- `packages/frontend/core/src/blocksuite/view-extensions/editor-view/block-task-index-service.ts`: applies the note scope and the section-name scope to the task hits.
- `blocksuite/notesgraph/shared/src/services/block-task-index-service.ts`: `trailSections` and `trailHasSection`, the match of a section name.
- `packages/frontend/core/src/modules/feature-flag/constant.ts`: the flag `enable_project_board`.
- `packages/frontend/i18n/src/resources/en.json`: the texts of the menus and dialogs.
- `.claude/skills/verify-notes-graph/features/projects.md`: how to drive projects and boards in the real app.

## Tests

- `packages/frontend/core/src/modules/projects/utils/project-board-seed.spec.ts`: the board's first content, the same at any time, merged from two devices, made under two names.
- `packages/frontend/core/src/modules/projects/__tests__/project-board.spec.ts`: added lanes and their order, which tasks load first, plain bullets left out, note order, a moved card and bar, nothing written on read, no row to add.
- `tests/notesgraph-local/e2e/project-board.spec.ts`: adding projects, boards by status, Gantt bars, a card and a bar moved, a to-do typed in the journal, the empty hint, rename and delete.
- `packages/frontend/core/src/__tests__/task-trail-sections.spec.ts`: splitting a task's trail and matching a section by name.
- `packages/frontend/core/src/modules/doc/__tests__/journal-sections.spec.ts`: the per-project and no-project task lists a journal gets.

## Related specs

- `notes/task-lines`: task statuses, stamps, the timeline of a task, and the query boards a project scope is added to.
- `notes/journal`: the project sections and task lists of a day.
- `inherited/databases-and-views`: the kanban and Gantt views themselves.
- `inherited/accounts-workspaces-sharing`: workspace roles, note roles and default roles that the project grants are written with.
- `inherited/doc-organization`: the sidebar's note tree and Inbox.
- `notes/sidebar-layout`: where the Projects section sits in the sidebar.
- `capture/web-clipper`: clipping a page into a project.
- `mcp/mcp-write`: filing a task under a project's section from an agent.
- `agents/agent-memory-and-rules`: rules that apply by the project of a note.
- `platform/feature-flags`: how `enable_project_board` is turned on and off.

## Requirements with no test

- A workspace's projects can be read by anyone who can read the workspace.
- Creating a project makes its creator the project's admin.
- Only a project admin or a workspace user manager may change a project.
- A project can be nested under another project of the same workspace.
- Project members get a role on every note of the project.
- A note in a project is open only to the project's members.
- Taking a note out of a project makes it a personal note again.
- Deleting a project releases its notes and its sub-projects.
- A note and its related notes can be turned into a project in one call.
- A workspace kept on the device has projects without members.
- The sidebar lists projects as a tree: nesting and the empty text. Adding a project is tested.
- A project's notes are listed under the project, not in Inbox: a note of a project. The board note is tested.
- The mobile sidebar adds a project without asking for a name.
- A project's menu renames, nests and deletes it: the move items and "Manage members". Rename and Delete are tested.
- Members are managed from a list of the workspace's members.
- A note is put in a project from the page menu.
- Converting a note to a project offers its linked notes.
- A new link that crosses a project boundary asks first.
- The no-project scope leaves out everything a project claims: only the journal's block is tested, not which tasks it shows.
- A task block scoped by project starts collapsed.

## Open questions

- `assignDocToProject` takes `workspaceId` from the caller and does not compare it with the project's workspace.
- A project name is not checked on the server: empty, or the same as another project's. Since tasks are claimed by name, two projects with one name both claim the tasks under that heading.
- A project's scope holds its own notes only. Tasks in the notes of a nested project do not show on the parent's board.
- The app never passes `parentId` when it makes a project, so a nested project is made at the top level and then moved.
- The Notes section and the mobile Projects section list every project at the root, so a nested project shows there both at the root and inside its parent. Only the desktop Projects section filters them.
- `.claude/skills/verify-notes-graph/features/projects.md` notes that Rename in the menu of a collapsed project does nothing, because the name dialog is only mounted while the project is expanded.
- The board note is trashed and retitled by the device that deletes or renames the project in the sidebar. A project deleted or renamed elsewhere (another device, the API) leaves the board note as it was.
- With `enable_project_board` off the board row is hidden, but a board note already made stays, and it is still kept out of Inbox.
- On mobile the add row makes a project named `New project` at once, with no name dialog, so two taps make two projects of one name. Is a name prompt meant there too?
- The members dialog reads one page of 8 workspace members and has no pager or search, so in a larger workspace the rest cannot be added from the app. It also cannot give the role `admin`, which only the API can.
- The sidebar shows `Project deleted` as soon as Delete is clicked, before the server answers; a refused delete is only logged to the console.
- The sidebar hides "Manage members" by the workspace's kind (local or not), while the store also treats a workspace with no server as local. On such a workspace the item would show and the dialog's calls fail with `No Server`.
- The link dialog is opened by the page-mode editor only; a link added in edgeless mode does not ask.
- The model declares the events `project.created` and `project.deleted`; nothing emits them.
- The server comments call the per-member grants an "MVP fan-out" until group grants exist. A user who joins the workspace later gets nothing until added to the project.
