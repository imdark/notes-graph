# quick-search Specification

## Purpose
The palette that opens on Cmd/Ctrl+K: it finds notes by title and content, runs commands, creates a note from what was typed, and opens tags, collections and other items by name. The palette is inherited; the query filters, the exact phrase search, the "did you mean" titles, the `?` ask mode, the commands on a selection and the return of focus to the editor were added by this project. The search index the palette asks is specified elsewhere.

## Requirements

### Requirement: Cmd/Ctrl+K opens and closes the palette

Inside a workspace, pressing Cmd+K on macOS or Ctrl+K elsewhere SHALL open the palette (`cmdk-quick-search`) with its text box focused and the placeholder "Search docs or paste link...", and pressing it again SHALL close it. Escape or a click outside SHALL close it without running anything. Outside a workspace the key SHALL do nothing.

#### Scenario: open, then Escape

- **WHEN** Cmd/Ctrl+K is pressed in a note and then Escape is pressed
- **THEN** the palette is shown with its text box focused, and then hidden

#### Scenario: the not-found page

- **WHEN** Cmd/Ctrl+K is pressed on the `/404` page
- **THEN** no palette is shown

### Requirement: An empty palette lists recent notes and commands

With nothing typed, the palette SHALL list the notes opened most recently on this device, newest first, at most 3 and none from the trash, followed by the commands that apply. Once text is typed the recent list SHALL be hidden.

#### Scenario: three recent notes

- **WHEN** notes titled `sgtokidoki`, `theliquidhorse` and `battlekot` are opened in that order and the palette is opened
- **THEN** its first three rows are `battlekot`, `theliquidhorse`, `sgtokidoki`

### Requirement: Typed text searches note titles and content

The palette SHALL search the workspace's notes for the typed text, at most once every 500 ms while typing, and SHALL list at most 50 matching notes in a group named `Search for "<text>"`, each with its title and the matching text. Picking a result SHALL open the note; when the match is in a block, the note SHALL open scrolled to that block with the block highlighted.

#### Scenario: a match deep in a note

- **WHEN** a note holds `123456` after 30 empty lines, `123456` is typed in the palette and the first result is picked
- **THEN** the note opens with the `123456` block in view and highlighted

#### Scenario: a match on the title

- **WHEN** a note titled `test123456` exists and `test123456` is typed and Enter is pressed
- **THEN** the note titled `test123456` is opened

### Requirement: A quoted query matches the exact phrase

When the typed text, after any filters are taken out, starts and ends with a double quote and is at least 2 characters long, the palette SHALL keep only notes whose title or matching text contains the words between the quotes exactly, ignoring case.

#### Scenario: a phrase

- **WHEN** `"release notes"` is typed, one note is titled `Release notes` and another only holds the text `notes on the release`
- **THEN** the first note is listed and the second is not

### Requirement: Filter words narrow the search

The palette SHALL take these words out of the query and use them as filters: `tag:<tag>`, `prop:<key>:<value>`, `doc:<title or id>`, `dt` or `ct` followed by `>=`, `<=`, `>`, `<` or `=` and a `YYYY-MM-DD` day (updated or created, whole UTC days), `+<word>` and `-<word>` (must or must not contain), and `is:<kind>` and `-is:<kind>`. Values MAY be quoted to hold spaces. A malformed filter SHALL stay search text. With filters and no text, the notes that pass SHALL be listed, newest update first.

#### Scenario: every filter

- **WHEN** the query is `deploy steps tag:Work prop:status:Done doc:"Weekly notes" dt>=2026-01-01 ct<2026-02-01 -staging`
- **THEN** the search text is `deploy steps`, the tag is `work`, the property is `status:done`, the note is `Weekly notes`, the dates are updated on or after 2026-01-01 and created before 2026-02-01, and `staging` must not appear

#### Scenario: words only

- **WHEN** the query is `-draft +"q3"`
- **THEN** there is no search text, `q3` must appear and `draft` must not

#### Scenario: malformed filters

- **WHEN** the query is `tag: prop:novalue dt>=2026-02-31 dt>=yesterday - + c++`
- **THEN** the whole query is search text and there are no filters

### Requirement: Search uses the server index when there is one, with a local fallback

In a cloud workspace whose server offers an index, the palette SHALL search on the server and add a "Search locally" row, which repeats the search on this device's index. When the server returns nothing or fails, the palette SHALL search locally. A local workspace, or a server with no index, SHALL always search locally. Results from this device's index SHALL be grouped as `Search for "<text>" (locally)`. The "Search locally" row SHALL be left out while the flag `enable_battery_save_mode` is on.

#### Scenario: a local workspace

- **WHEN** text is typed in a local workspace
- **THEN** results come from this device's index, in a group marked "(locally)", and no "Search locally" row is shown

### Requirement: A query with no match offers the closest titles

When a query of at least 3 characters, with no filters and no quotes, matches no note, the palette SHALL list under "Did you mean" at most 3 notes outside the trash whose title, or for a one-word query one word of the title, is within 0.4 edits per character of the query, closest first.

#### Scenario: a typo

- **WHEN** `anelizing` is typed and the only close note is titled `analyzing networks`
- **THEN** "Did you mean" lists `analyzing networks`

### Requirement: The palette creates a note from the typed text

When text is typed, the palette SHALL offer `New "<text>" page`, ranked below the matching notes, and picking it SHALL create a note titled with the text and open it. It SHALL offer `New "<text>" edgeless` only while the edgeless document mode is registered.

#### Scenario: a note named after the query

- **WHEN** `"test123456"` is typed and the `New ""test123456"" page` row is picked
- **THEN** a note titled `"test123456"` is opened

### Requirement: The palette runs commands

The palette SHALL list the app's commands that apply to what is open (any view, a page, a canvas, or a command's own condition), match the typed text against their titles and subtitles, show each command's key binding, and run the picked command.

#### Scenario: a command by keyboard

- **WHEN** the palette is opened and `Go to Settings` is selected
- **THEN** the settings dialog opens

#### Scenario: commands follow the note's state

- **WHEN** `Move to trash` is run from the palette and confirmed, and the palette is opened again
- **THEN** `Move to trash` is not listed and `Restore from trash` is

### Requirement: A selection puts its commands at the top

When the palette opens while text or blocks are selected in the editor, a `Selection` group SHALL be listed above every other group, with the commands that act on the selection: inline formats (for selected text), `Turn selection into <type>`, alignment, `Delete selected blocks`, and the actions of the selection toolbar. A picked command SHALL act on the selection as it was when the palette opened. With no selection these commands SHALL NOT be listed.

#### Scenario: two blocks become headings

- **WHEN** two paragraphs `Alpha` and `Beta` are selected as blocks, the palette is opened and `Turn selection into Heading 1` is picked
- **THEN** both are level 1 headings

#### Scenario: no selection

- **WHEN** the palette is opened with only a caret in the note and `turn selection into heading` is typed
- **THEN** `Turn selection into Heading 1` is not listed

### Requirement: Closing the palette gives the editor its selection back

When the palette closes, by Escape or after a command, the editor that had the keys SHALL get its text selection, caret or block selection back, so typing continues where it was. It SHALL NOT take the focus back when the command moved it elsewhere, such as to a dialog or a new note's title.

#### Scenario: Escape

- **WHEN** the text `Beta` is selected, the palette is opened and Escape is pressed
- **THEN** `Beta` is selected as before

#### Scenario: a new note takes the focus

- **WHEN** `Gamma` is typed in the palette, `New "Gamma" page` is picked and `zzz` is typed
- **THEN** the new note is open and `zzz` is not added to the earlier note

### Requirement: A pasted note link offers the note

When the typed text is a link to a note in the current workspace that is not in the trash, the palette SHALL list that note, and picking it SHALL open it at the block, element and mode the link names.

#### Scenario: a link to a note

- **WHEN** a link to a note of this workspace is pasted into the palette
- **THEN** the note is listed and picking it opens it

### Requirement: Tags, collections and virtual view items are found by name

The palette SHALL list tags and collections whose name contains the typed text, and picking one SHALL open the tag's or the collection's page. It SHALL list at most 20 virtual view items whose title contains the text, ignoring case, and picking one SHALL open it in the app when its view can, and otherwise open its address in a popup window.

#### Scenario: a tag

- **WHEN** a tag `work` exists and `work` is typed
- **THEN** the tag is listed and picking it opens its page

### Requirement: A query starting with ? asks the graph

When the query starts with `?` and at least 2 characters of text follow, the palette SHALL list up to 8 matching notes that carry the tag `learning`, `learnings`, `lesson` or `til`, then up to 8 other matching notes not already listed. Above them it SHALL show an "Ask the agent" row when the flags `enable_ai` and `enable_cmdk_ask_agent` are on and the server offers AI chat; picking it SHALL open `/chat` with the question waiting to be sent. Without the `?` this mode SHALL add nothing.

#### Scenario: the agent row comes first

- **WHEN** `? how do I deploy` is typed with the flags on and AI chat available
- **THEN** the first row is "Ask the agent" and the found notes follow

#### Scenario: picking the agent row

- **WHEN** the "Ask the agent" row for `? how do I deploy` is picked
- **THEN** `/chat` opens with the question `how do I deploy` pending

#### Scenario: no AI chat or the flag off

- **WHEN** `? how do I deploy` is typed while the server has no AI chat or `enable_cmdk_ask_agent` is off
- **THEN** only the found notes are listed

#### Scenario: no prefix

- **WHEN** `how do I deploy` is typed
- **THEN** the ask mode lists nothing
