# projects-and-boards Specification

## Purpose

A project is a named group of notes in a workspace. Projects can be nested, and on a server workspace a project has members: a note in a project is open to its members only. Each project has a board note that shows the project's tasks as a kanban and as a Gantt chart. This spec covers the server's project operations, the same rules on a workspace kept on the device, the project controls in the sidebar and the page menu, and which tasks count as a project's.

## Requirements

### Requirement: A workspace's projects can be read by anyone who can read the workspace

The GraphQL field `workspace.projects` SHALL return every project of the workspace, oldest first, to a caller with the `Workspace.Read` permission. Each project carries `id`, `workspaceId`, `name`, `createdBy`, `createdAt`, `parentId` (null for a top-level project), `members` (each with `userId`, `role` and `createdAt`) and `docIds`. The query `project(id)` SHALL return one project under the same permission, and null when no project has that id.

#### Scenario: Unknown project id

- **WHEN** `project(id)` is asked with an id no project has
- **THEN** the answer is null and no permission is checked

#### Scenario: A reader lists projects

- **WHEN** a member with `Workspace.Read` asks `workspace.projects` in a workspace with two projects
- **THEN** both projects come back in the order they were made, each with its members and note ids

### Requirement: Creating a project makes its creator the project's admin

The mutation `createProject` SHALL take `workspaceId`, `name` and an optional `parentId`, and SHALL require the `Workspace.CreateDoc` permission in that workspace. The new project MUST have the caller as a member with the role `admin`. A `parentId` MUST name an existing project of the same workspace: an unknown one fails with `Project <id> not found`, one of another workspace with `The parent project belongs to another workspace`.

#### Scenario: Top-level project

- **WHEN** a collaborator calls `createProject` with a name and no `parentId`
- **THEN** a project is made with `parentId` null and one member, the caller, with role `admin`

#### Scenario: Parent in another workspace

- **WHEN** `createProject` names a `parentId` that belongs to another workspace
- **THEN** the call fails with `The parent project belongs to another workspace` and no project is made

### Requirement: Only a project admin or a workspace user manager may change a project

`renameProject`, `deleteProject`, `setProjectParent`, `addProjectMember`, `removeProjectMember`, `assignDocToProject` and `removeDocFromProject` SHALL be allowed only for a caller who is a member of the project with the role `admin`, or who has the `Workspace.Users.Manage` permission in the project's workspace (workspace admins and owners). A call that names an unknown project MUST fail with `Project <id> not found`.

#### Scenario: Plain project member renames

- **WHEN** a project member with role `member`, who is a workspace collaborator, calls `renameProject`
- **THEN** the call is refused and the name is unchanged

#### Scenario: Workspace admin who is not a member

- **WHEN** a workspace admin who is not in the project calls `renameProject`
- **THEN** the project is renamed

### Requirement: A project can be nested under another project of the same workspace

`setProjectParent` SHALL set the project's parent, or make it top level when `parentId` is null or left out. It MUST refuse the project itself as parent (`A project cannot be its own parent`), a parent of another workspace (`The parent project belongs to another workspace`), and a parent that is one of the project's own descendants (`A project cannot be moved into one of its own sub-projects`). Nesting has no depth limit.

#### Scenario: Moving a project into its own child

- **WHEN** project B is nested under A and `setProjectParent` is called for A with parent B
- **THEN** the call fails with `A project cannot be moved into one of its own sub-projects`

#### Scenario: Back to top level

- **WHEN** `setProjectParent` is called for a nested project with `parentId` null
- **THEN** the project's `parentId` is null

### Requirement: Project members get a role on every note of the project

`addProjectMember` SHALL add a user to the project with the role `member` (the default) or `admin`; adding a user who is already a member SHALL set the given role. For every note already in the project the user MUST be granted the note role Editor (role `member`) or Manager (role `admin`). `removeProjectMember` SHALL take the user out of the project and remove their grant on each of its notes. A grant held by the note's owner MUST NOT be changed or removed by either call.

#### Scenario: Member added to a project with notes

- **WHEN** a user is added with no role given to a project that holds two notes owned by someone else
- **THEN** the user is a `member` of the project and holds the Editor role on both notes

#### Scenario: The owner of a note is a member

- **WHEN** a user who owns one of the project's notes is added as a `member` and later removed
- **THEN** their owner grant on that note is the same before and after

### Requirement: A note in a project is open only to the project's members

`assignDocToProject` SHALL also require the `Doc.Update` permission on the note. It SHALL put the note in the project, set the note's default role to None, and grant every project member their role on the note, leaving the note owner's grant alone. A note belongs to at most one project: a note that is in another project MUST be taken out of that one first, and assigning a note to the project it is already in SHALL change nothing.

#### Scenario: Note moved between projects

- **WHEN** a note in project A is assigned to project B
- **THEN** the note is listed only in B, the members of A who do not own it lose their grant, and the members of B hold their role on it

#### Scenario: Assigned twice

- **WHEN** a note is assigned to the project it is already in
- **THEN** no grant and no default role is written

### Requirement: Taking a note out of a project makes it a personal note again

`removeDocFromProject` SHALL remove the grants the project's members hold on the note, except the note owner's, set the note's default role back to Manager, and drop the note from the project. For a note that is not in the project it SHALL do nothing and still answer true.

#### Scenario: Note removed

- **WHEN** a note is removed from a project with two members who do not own it
- **THEN** neither member holds a grant on the note, its default role is Manager, and the project's `docIds` no longer hold it

### Requirement: Deleting a project releases its notes and its sub-projects

`deleteProject` SHALL, for every note of the project, remove the members' grants (except the note owner's) and set the default role back to Manager, and then delete the project with its member list and its note list. The notes themselves MUST be kept. Projects nested directly under the deleted one SHALL become top level.

#### Scenario: Project with a child and a note

- **WHEN** a project that holds one note and has one nested project is deleted
- **THEN** the note still exists with default role Manager, and the nested project has `parentId` null

### Requirement: A note and its related notes can be turned into a project in one call

`convertDocToProject` SHALL take `workspaceId`, `name`, `docId` and `relatedDocIds`. It SHALL require `Workspace.CreateDoc` in the workspace and `Doc.Update` on the note and on every related note, and MUST fail before making anything when one of them is missing. It SHALL make a top-level project with the caller as admin and put the note and the related notes in it, each once, under the rules for assigning a note.

#### Scenario: One related note cannot be edited

- **WHEN** `convertDocToProject` lists a related note the caller cannot update
- **THEN** the call is refused and no project is made

#### Scenario: The note is listed among its related notes

- **WHEN** `relatedDocIds` holds the same id as `docId`
- **THEN** the new project holds that note once

### Requirement: A workspace kept on the device has projects without members

In a local workspace, or when the workspace has no server, the app SHALL keep projects in the workspace's own data on the device: name, note ids, created time and parent. Such a project has no members. The same rules MUST hold there: a note assigned to a project is dropped from every other project, a project cannot be moved into itself or a descendant (`A project cannot be moved into itself or one of its sub-projects`), and the direct children of a deleted project become top level.

#### Scenario: Local project made

- **WHEN** a project is made in a local workspace
- **THEN** it has no members, an empty note list, and no request is sent to a server

#### Scenario: Local cycle

- **WHEN** in a local workspace project A is moved into its own child B
- **THEN** the move fails with `A project cannot be moved into itself or one of its sub-projects`

### Requirement: The sidebar lists projects as a tree

The sidebar's `Projects` section SHALL list the top-level projects, and a project whose parent is not in the list the user gets SHALL also be shown at the top level. An expanded project SHALL show, in this order: its board row, the projects nested under it, and its notes. The section's add button (`navigation-panel-bar-add-project-button`) SHALL ask for a name, offering `New project`, and make a project with it. With no projects the section says `No projects`.

#### Scenario: Adding a project from the sidebar

- **WHEN** the add button is clicked, `Rocket` is typed and Enter is pressed
- **THEN** a project named `Rocket` appears in the Projects section

### Requirement: A project's notes are listed under the project, not in Inbox

The sidebar's Notes section SHALL list every project as a root of its own, with the same rows as in the Projects section. A note that is in a project, and a project's board note, MUST NOT be listed as a root of that section's Inbox.

#### Scenario: A note is moved to a project

- **WHEN** a note that no note links to is assigned to the project `Rocket`
- **THEN** the note is listed under `Rocket` and no longer in Inbox

### Requirement: The mobile sidebar adds a project without asking for a name

On mobile the Projects section SHALL list every project at the root, nested ones too, and its `New project` row (`navigation-panel-bar-add-project-button`) SHALL make a project named `New project` at once, with no name dialog.

#### Scenario: Two taps

- **WHEN** the `New project` row is tapped twice
- **THEN** there are two projects named `New project`

### Requirement: A project's menu renames, nests and deletes it

A project's menu SHALL offer `Rename`, `Move into project`, and `Delete`; `Move to top level` only when the project is nested; and `Manage members` only when the workspace is not local. `Move into project` SHALL list every project except the project itself, its descendants and its current parent, and say `No other projects` when there is none. A move that fails SHALL show the error's text as a toast. `Delete` SHALL delete the project, with no confirmation, and show `Project deleted` at once.

#### Scenario: A project with one child and no others

- **WHEN** the menu of a project is opened in a workspace whose only other project is nested under it
- **THEN** `Move into project` shows `No other projects`

#### Scenario: Local workspace

- **WHEN** a project's menu is opened in a local workspace
- **THEN** `Manage members` is not in the menu

### Requirement: Members are managed from a list of the workspace's members

`Manage members` SHALL open a dialog titled `<project name> members` that lists the first 8 members of the workspace by name (or email when the name is empty), each with one button: `Add` for a user who is not in the project, `Remove` for one who is. `Add` SHALL add the user with the role `member`. The dialog has no way to show more members or to pick the role `admin`.

#### Scenario: Adding a workspace member

- **WHEN** `Add` is clicked beside a workspace member who is not in the project
- **THEN** the user is added to the project as `member` and the button reads `Remove` once the list is read again

#### Scenario: A workspace of 12 members

- **WHEN** the dialog is opened in a workspace with 12 members
- **THEN** 8 members are listed and the other 4 cannot be added from it

### Requirement: A note is put in a project from the page menu

The page menu SHALL offer `Move to project`, `Copy to project` and `Convert to project`. `Move to project` SHALL open a picker titled `Add to project` that lists every project; picking one assigns the note to it. With no projects the picker says `No projects yet — create one from the sidebar first.`. `Copy to project` SHALL first duplicate the note, open the copy, and then open the picker for the copy.

#### Scenario: Copying to a project

- **WHEN** `Copy to project` is chosen on a note and a project is picked
- **THEN** a copy of the note is open and is in the picked project, and the first note is where it was

### Requirement: Converting a note to a project offers its linked notes

`Convert to project` SHALL open a dialog with a project name, first set to the note's title, and the notes the note links to and is linked from, each ticked. With none it says `No linked or backlinked notes found.`. `Create project` MUST be disabled while the name is blank, and SHALL make a project from the note and the ticked notes with the trimmed name. On failure the dialog stays open and shows `Failed to convert note to project`.

#### Scenario: A note with two links, one unticked

- **WHEN** a note titled `Launch` links to two notes, one is unticked and `Create project` is pressed
- **THEN** a project named `Launch` is made that holds the note and the one ticked note

### Requirement: A new link that crosses a project boundary asks first

In a workspace that is not local, on a note open in page mode that is editable and not a shared view, a link added after the note was opened SHALL open the dialog `This link changes note visibility` when one of the two notes is in a project and the other is in none or in a different one. It SHALL offer `Undo link`, `Change project` and `Add to project`. The note offered is the linking note when only the linked note is in a project; otherwise the linked note, for the linking note's project.

#### Scenario: Linking from a project note to a note outside

- **WHEN** a note in project `Rocket` gets a new link to a note in no project
- **THEN** the dialog offers to add the linked note to `Rocket`

#### Scenario: Links already on the page

- **WHEN** a page that already links across a project boundary is opened
- **THEN** no dialog opens

### Requirement: Each project has a board note

With the flag `enable_project_board` on (the default), the first row under a project SHALL be `Board and Gantt chart` (`project-board-<projectId>`). Opening it SHALL open the note with the id `project-board-<projectId>`, making it on the first open with the title `<project name> board` and full page width, and taking it out of the trash when it is there. The board note is shown only under its project, not among the unfiled notes.

#### Scenario: Opening a project's board

- **WHEN** the project `Rocket` is expanded and its board row is clicked
- **THEN** a note titled `Rocket board` opens

#### Scenario: Not in Inbox

- **WHEN** the board of project `Garden` has been made
- **THEN** the sidebar's Inbox of notes does not list `Garden board`

### Requirement: A board note holds one task block with a kanban and a Gantt chart

A new board note SHALL hold one database block titled `Tasks`, scoped to the project, with two views: `Board`, a kanban grouped by Status that shows empty lanes and hides the lane for no status, and `Gantt chart`, sorted by start, zoomed to weeks, with bars coloured by status. Its columns are Status, Scheduled, Deadline, Timeline start, Timeline end, Depends on and Parent. The content MUST be the same whenever and wherever it is made, so two devices that each make it end with one block.

#### Scenario: The first content

- **WHEN** the board of the project `notes graph` (id `p-ng`) is made
- **THEN** the note is titled `notes graph board` and holds one block scoped to `p-ng` with a kanban view and a Gantt view, in that order

#### Scenario: Made on two devices

- **WHEN** a phone and a laptop each make the board before syncing, and then sync
- **THEN** the note holds one board and one page, titled `notes graph board`

#### Scenario: Made at two times

- **WHEN** the board is made on 2026-12-24 09:00 and again on 2027-03-01 18:30
- **THEN** both give the same bytes

### Requirement: The board follows its project's name and goes when the project is deleted

Renaming a project from the sidebar SHALL retitle its board note to `<new name> board`, but only when the note still has the title `<old name> board`. Deleting a project from the sidebar SHALL move its board note to the trash.

#### Scenario: Rename, then delete

- **WHEN** the project `Garden` with an open board is renamed `Yard` and then deleted
- **THEN** the note's title becomes `Yard board`, and after the delete `Yard board` is in the trash

### Requirement: A project's tasks are those in its notes and under its name

A task block scoped to a project SHALL show the tasks written in the project's notes, and also the tasks that sit under a heading or line whose text is the project's name, compared without case, in any note. This is how a to-do under the project's heading in a journal joins the project. A scope that names a project the app does not know (not loaded yet, or deleted) SHALL show nothing.

#### Scenario: To-dos under project headings in a journal

- **WHEN** a journal has four to-dos under the heading `Rocket` and one under `Garden`
- **THEN** the board of `Rocket` shows four cards and the board of `Garden` shows one, `secure the hose`

#### Scenario: A to-do typed later

- **WHEN** `prune the lemon tree` is typed as a new to-do after `secure the hose` under `Garden`
- **THEN** the board of `Garden` lists both in its `Todo` lane

### Requirement: The no-project scope leaves out everything a project claims

A task block with the no-project scope SHALL show tasks from notes that are in no project, and MUST leave out a task that sits under a heading or line named as any project, compared without case. The block's scope line reads `no project`; a project-scoped block's reads `project: <name>`.

#### Scenario: Journal task under a project heading

- **WHEN** a journal that is in no project has a to-do under the heading `Rocket`, and `Rocket` is a project
- **THEN** the no-project task list does not show that to-do

### Requirement: A project board shows only lines that are tasks

A project-scoped task block MUST leave out a line that has no status: not a to-do item, no status chip, and no known status word typed first. A to-do item whose text starts with a capitalised word that is not a status SHALL be shown with its checkbox's status, and moving its card MUST keep that word in the text.

#### Scenario: Tasks and a plain bullet

- **WHEN** a note has the to-dos `plan the launch`, `pick a name` (ticked), `BLOCKED sign the lease` and `API docs`, and the bullet `API is a word`
- **THEN** the board lists the four to-dos in the lanes `Todo`, `Done`, `Blocked` and `Todo`, and not the bullet

#### Scenario: Moving a card with a capitalised first word

- **WHEN** the card `API docs` is moved to `In Progress`
- **THEN** the line still holds `API docs` and the card is in `In Progress`

### Requirement: A project board has a lane for every status its tasks use

On a project-scoped block the Status column SHALL offer its own options plus one lane for each other status the shown tasks have. Added lanes are named from the status with a capital first letter and are worked out when read: showing a board MUST NOT write to the note. With lanes added, the order is Todo, Queued, In progress, Blocked, Committed, Merged, Deployed, then other statuses by name, then Done. With none added, the column's own order is kept.

#### Scenario: Statuses beyond the three

- **WHEN** the column has Todo, In Progress and Done and the tasks have the statuses `MERGED`, `[ ]`, `BLOCKED`, `CANCELLED` and `DONE`
- **THEN** the lanes are Todo, In Progress, Blocked, Merged, Cancelled, Done

#### Scenario: Nothing missing

- **WHEN** the column's options are Done, In Progress, Todo in that order and the tasks have only `[X]` and `[-]`
- **THEN** the lanes are the column's own, in that order

#### Scenario: Looking writes nothing

- **WHEN** a lane and a timeline date of a task are read on a board
- **THEN** no change is written to the note

### Requirement: A project board lists tasks in the order of their notes

A project-scoped block SHALL list tasks of the most recently created note first, and the tasks of one note in the order the note has them, whatever order the search index returns. Moving a line in the note SHALL move it in the list.

#### Scenario: Index order reversed

- **WHEN** the index returns a note's four tasks in reverse
- **THEN** the board lists them in the note's order

#### Scenario: A line moved to the top

- **WHEN** the line `API docs` is moved above the first task in its note
- **THEN** it is the first row of the board

### Requirement: An empty project board says where tasks come from

When a project-scoped block has no tasks and every index has answered, its kanban and Gantt views SHALL show a line (`project-board-hint`) that reads `No tasks yet. Add a to-do to a note in <name>, or under a heading called <name> in any note, and it shows up here.`. The list view does not show it. A board has no way to add a row.

#### Scenario: New project

- **WHEN** the board of a new project `Boat` is opened
- **THEN** the hint with `No tasks yet` is shown

#### Scenario: Once a task exists

- **WHEN** the project's first to-do is written under its heading
- **THEN** the hint is gone

### Requirement: Changing a card or a bar changes the task where it is written

Moving a card to another lane on a project board SHALL change the status of the task's line in its own note, and moving a bar on the Gantt chart SHALL write the task's scheduled and deadline dates there. A bar's label is the task's text without its status and dates.

#### Scenario: Card moved to In Progress

- **WHEN** the card `plan the launch` is dragged from `Todo` to `In Progress`
- **THEN** the to-do in the journal holds the status `[-]` and a `STARTED` stamp of today, and the board still shows four lanes

#### Scenario: Bar moved two days

- **WHEN** the bar of a task scheduled tomorrow with a deadline in four days is dragged two days later
- **THEN** the task's `SCHEDULED` stamp is three days from today and its `DEADLINE` stamp six days from today

#### Scenario: Bar label

- **WHEN** a task's line is `BLOCKED sign the lease`
- **THEN** its bar is labelled `sign the lease`

### Requirement: A task block scoped by project starts collapsed

A task block with a project scope or the no-project scope SHALL be shown collapsed until a reader expands or collapses it, after which it keeps the state the reader chose. The block of a board note is made expanded.

#### Scenario: A journal's task list

- **WHEN** a journal with a project's task list that nobody has toggled is opened
- **THEN** the list is collapsed

#### Scenario: A board note

- **WHEN** a project's board note is opened for the first time
- **THEN** its task block is expanded
