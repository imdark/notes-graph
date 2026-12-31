# doc-organization Specification

## Purpose
The ways a person files and finds notes in a workspace: the All docs list, folders, tags, collections, favorites and the trash. This is inherited code specified coarsely; the tags the app puts on the notes it makes itself were added by this project. Which sidebar sections are shown, and the note tree built from links, are specified elsewhere.

## Requirements

### Requirement: All docs lists every note that is not in the trash

The `/all` page SHALL list the workspace's notes, leaving out notes in the trash and empty journal pages. It SHALL offer `list`, `grid` and `masonry` views, each ordered by last update, newest first, by default; the list view SHALL also group by last update. A person SHALL be able to narrow the list with filters, change what is shown, grouped and ordered, and create a note from the page.

#### Scenario: a new note appears

- **WHEN** a note is created and titled `this is a new page to favorite`, and All docs is opened
- **THEN** the list has a row with that title

### Requirement: Notes are selected in bulk and deleted together

Shift-clicking a row in a notes list SHALL start selection mode with that row selected, and a floating toolbar SHALL show how many notes are selected as "N doc(s) selected". Deleting from the toolbar SHALL ask "Delete N docs?" and, once confirmed, move every selected note to the trash and close the toolbar. Pressing Escape SHALL leave selection mode with nothing selected.

#### Scenario: two notes

- **WHEN** the first row is shift-clicked, the second row is clicked, and delete is chosen and confirmed in the "Delete 2 docs?" dialog
- **THEN** the list has two notes fewer and the toolbar is gone

#### Scenario: a range

- **WHEN** Shift is held while the first and the third rows are clicked
- **THEN** the toolbar reads "3 doc(s) selected"

### Requirement: Deleting a note moves it to the trash

Deleting a note from its menu, from a list, or by dragging it onto Trash in the sidebar SHALL ask "Delete doc?" and, once confirmed, mark the note as trashed with the time. The note SHALL stay in the workspace with its content. It SHALL no longer be listed in All docs or in any collection, and SHALL be listed on the `/trash` page.

#### Scenario: delete from All docs

- **WHEN** the note `this is a new page to delete` is deleted from its row menu and "Delete" is confirmed
- **THEN** the Trash page lists `this is a new page to delete`

#### Scenario: drag to Trash

- **WHEN** a row is dragged from All docs onto Trash in the sidebar and "Delete" is confirmed
- **THEN** the note is no longer in All docs and is in the trash list

### Requirement: The trash restores a note or deletes it for good

The `/trash` page SHALL list trashed notes by last update, newest first, and SHALL show "Deleted docs will appear here." when there are none. Restoring a note SHALL clear its trashed mark and leave the person on the Trash page. Deleting a note there SHALL ask "Delete permanently?" and, once confirmed, remove the note from the workspace.

#### Scenario: restore

- **WHEN** `this is a new page to restore` is trashed and then restored from the Trash page
- **THEN** the address stays on the Trash page and All docs lists the note again

#### Scenario: delete for good

- **WHEN** the only trashed note is deleted from the Trash page and "Delete" is confirmed
- **THEN** the page shows "Deleted docs will appear here."

### Requirement: Restore and permanent delete on the Trash page need permission

Each row of the `/trash` page SHALL show the restore and the permanent delete button to everyone, and SHALL act only for a person allowed to delete that note; anyone else SHALL see "You don't have permission to do this" and the note SHALL stay in the trash. For several selected rows, restore and permanent delete SHALL be offered only to the workspace's owner and admins.

#### Scenario: a person who may not delete the note

- **WHEN** a person who is not allowed to delete a note presses restore on its row
- **THEN** "You don't have permission to do this" is shown and the note stays in the trash

#### Scenario: a member selects rows

- **WHEN** a member who is neither owner nor admin selects two rows on the Trash page
- **THEN** the toolbar shows the count and offers neither restore nor delete

### Requirement: A trashed note opens read-only

Opening a note that is in the trash SHALL show it read-only, with a footer that offers to restore it or to delete it permanently.

#### Scenario: open from the trash

- **WHEN** a trashed note is opened
- **THEN** its text cannot be edited and the footer shows the restore and delete buttons

### Requirement: Folders hold folders and links to notes, tags and collections

A workspace SHALL have a tree of named folders shared by its members. A folder SHALL hold other folders and links to notes, tags and collections; the top level SHALL hold folders only. Folders SHALL be created, renamed, reordered and moved, but never into themselves or into a folder below them. Deleting a folder SHALL delete the folders and links under it and SHALL NOT delete the notes, tags or collections they point to.

#### Scenario: a sub folder

- **WHEN** a folder `Parent Folder` is created and `Child Folder` is created from its menu
- **THEN** `Child Folder` is shown inside `Parent Folder`

#### Scenario: a rename

- **WHEN** the folder `Test Folder` is renamed by adding ` Renamed`
- **THEN** a folder `Test Folder Renamed` is shown and `Test Folder` is not

### Requirement: Tags label notes

A workspace SHALL have one list of tags, each with a name and a colour, stored with the workspace. A note SHALL carry any number of tags. The `/tag` page SHALL list the tags and `/tag/:tagId` the notes that carry one. Deleting a tag SHALL ask for confirmation and then remove it from the list and from every note.

#### Scenario: create and delete a tag

- **WHEN** a tag `test-tag` is created on the tags page, and then deleted from its menu and "Delete" is confirmed
- **THEN** the tag is listed after it is created and is not listed after it is deleted

### Requirement: A collection is a saved set of notes

A collection SHALL have a name, a list of filter rules and a list of notes added by hand. It SHALL show the notes that match its rules plus the notes added by hand, and never trashed notes or empty journal pages. Collections SHALL be stored with the workspace, listed on `/collection`, opened at `/collection/:collectionId`, and renamed and deleted from their menu. Deleting a collection SHALL NOT delete its notes.

#### Scenario: a note added to a collection

- **WHEN** a collection `test collection` is created from the sidebar and a note `test page` is added to it
- **THEN** the sidebar shows `test collection` with `test page` under it

#### Scenario: the note is trashed

- **WHEN** `test page` is moved to the trash from the collection in the sidebar
- **THEN** the collection shows no notes

### Requirement: Filters on All docs are saved as a pinned collection

On All docs, adding a filter SHALL go back to the full list and show the filter with Cancel and Save. Save SHALL ask for a name, create a collection with those filters, pin it to the bar on All docs and select it. Selecting a pinned collection SHALL show its notes in place of the full list. Unpinning a collection from the bar SHALL select the pinned collection before it, or the full list when there is none. When the selected collection is deleted, All docs SHALL show the full list.

#### Scenario: saving filters

- **WHEN** a filter is set on All docs, save is chosen and a name is confirmed
- **THEN** a collection with that name and filter is pinned on All docs and is the one shown

#### Scenario: the first pinned collection is unpinned

- **WHEN** the only pinned collection is selected and is unpinned from the bar
- **THEN** All docs shows the full list

### Requirement: Favorites are a personal, ordered list

A person SHALL be able to mark notes, collections, tags and folders as favorites and to unmark them. Favorites SHALL be kept per user, not shared with the workspace's other members. A new favorite SHALL go to the top of the list, and the list SHALL be reordered by dragging.

#### Scenario: a note is favorited

- **WHEN** `this is a new page to favorite` is opened and Favorite is chosen in its menu
- **THEN** the Favorites section of the sidebar lists the note

#### Scenario: a collection is favorited

- **WHEN** the collection `test collection` is dragged onto Favorites
- **THEN** Favorites lists the collection

### Requirement: Notes the app makes get a special tag once

While the flag `enable_special_tags` is on (the default), the app SHALL tag each journal page, agent conversation, calendar event note and captured idea it recognises with the tag `Journal`, `AI conversation`, `Calendar event` or `Captured idea`, creating the tag when missing, and SHALL record on the note that it did so. It SHALL NOT tag a note in the trash, and SHALL NOT put a tag back after the person removes it. While the flag is off it SHALL tag nothing.

#### Scenario: each kind is tagged

- **WHEN** a workspace holds a journal page, a calendar event note, two agent conversations, a captured idea and a plain note, and 2.5 seconds pass
- **THEN** each of the first five carries its kind's tag and the plain note keeps only its own tag

#### Scenario: a removed tag stays removed

- **WHEN** a conversation was tagged before and its tag was removed
- **THEN** it is not tagged again

#### Scenario: the flag is off

- **WHEN** `enable_special_tags` is off
- **THEN** no note is tagged
