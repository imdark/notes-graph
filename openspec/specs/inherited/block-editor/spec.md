# block-editor Specification

## Purpose
Editing a page: the blocks a page is made of, Markdown shortcuts while typing, inline formatting, the slash menu, and the keys that split, join, indent and collapse blocks. The editor is inherited from the upstream block editor and is specified coarsely here; what this project changed (pasted links, the collapsed-block pill, triple-click, Go boards, 3D models, jumping to a block) is specified in more detail. Task lines, dashboards, data views and the canvas have their own specs.

## Requirements

### Requirement: A page is a tree of typed blocks

A page SHALL be a tree of blocks under one `notesgraph:page` root. Text blocks SHALL be `notesgraph:paragraph` (type `text`, `quote` or `h1` to `h6`) and `notesgraph:list` (type `bulleted`, `numbered` or `todo`, with a `checked` state), and either MAY hold child blocks. Other content SHALL be a block of its own flavour, among them `code`, `divider`, `callout`, `table`, `image`, `attachment`, `bookmark` and `latex`, each prefixed `notesgraph:`.

#### Scenario: a new paragraph

- **WHEN** a paragraph block is added with no properties
- **THEN** its type is `text`, it is not collapsed and it has empty text

#### Scenario: a new list item

- **WHEN** a list block is added with no properties
- **THEN** its type is `bulleted`, it is unchecked and it is not collapsed

### Requirement: Markdown typed at the start of a line converts the block

When a line starts with a Markdown marker and the person types a space or presses Enter, the editor SHALL remove the marker and convert the block: `#` to `######` to a heading `h1` to `h6`, `>` to a quote, `-` or `*` to a bulleted item, digits and a dot to a numbered item starting at that number, `[]` or `[ ]` to an unchecked to-do, and `[x]` to a checked to-do. List markers SHALL convert paragraphs only; a heading or quote marker SHALL also convert a list item.

#### Scenario: a checked to-do

- **WHEN** `[x] ` is typed at the start of an empty paragraph
- **THEN** the block becomes a `notesgraph:list` of type `todo` with `checked` true

#### Scenario: a heading and a quote

- **WHEN** `# ` is typed at the start of one paragraph and `> ` at the start of another
- **THEN** the first becomes a paragraph of type `h1` and the second a paragraph of type `quote`

### Requirement: Markdown typed at the start of a line makes a divider or a code block

When a line starts with three or more `-`, `*` or `_` and the person types a space or presses Enter, the editor SHALL remove the marker, add a divider above the paragraph and leave the caret in the paragraph. When a line starts with three backticks and an optional language name of letters and digits, it SHALL replace the block with a code block in that language, keeping any text after the marker in a paragraph below it. Neither SHALL happen in a quote.

#### Scenario: a divider in a quote

- **WHEN** `---` and a space are typed at the start of a quote
- **THEN** no divider is made

#### Scenario: a code block with a language

- **WHEN** three backticks, `ts` and a space are typed at the start of a paragraph
- **THEN** the block becomes a `notesgraph:code` block whose language is `typescript`

### Requirement: Inline Markdown formats text as it is typed

When the person types a closing inline marker and then a space or Enter, the editor SHALL remove the markers and that space and format the text between them: `**text**` bold, `*text*` italic, `***text***` bold and italic, `~~text~~` strikethrough, `~text~` underline, `` `text` `` inline code, and `[text](url)` a link to `url`. Text with a space just inside a style marker SHALL be left as typed.

#### Scenario: bold, code and a link

- **WHEN** `**bold** `, `` `code` `` followed by a space, and `[NotesGraph](https://example.com) ` are typed in three paragraphs
- **THEN** the paragraphs read `bold`, `code` and `NotesGraph`, formatted bold, as code, and as a link to `https://example.com`

#### Scenario: a space inside the marker

- **WHEN** `*** test*** ` is typed
- **THEN** the text is left as typed and nothing is formatted

### Requirement: Selected text is formatted with keys or the toolbar

With text selected in an editable page, the editor SHALL toggle bold on Mod+B, italic on Mod+I, underline on Mod+U, strikethrough on Mod+Shift+S and inline code on Mod+E, where Mod is Cmd on macOS and Ctrl elsewhere, and SHALL show a formatting toolbar over the selection that offers the same styles and a link. There SHALL be no key for a link: Mod+K opens the command palette. None of these SHALL act in a read-only page.

#### Scenario: text is selected

- **WHEN** text is selected with the mouse or the keyboard
- **THEN** the formatting toolbar appears, and it hides again when the person types

#### Scenario: a read-only page

- **WHEN** text is selected in a read-only page
- **THEN** the formatting toolbar is not shown

### Requirement: Typing a slash opens a menu of blocks and actions

Typing `/` in a text block SHALL open a menu of items in named groups (among them Basic, List, Style, Page, Content & Media, Date, Database and Actions), except in a code block, a table or a database. Text typed after the slash SHALL filter the items by fuzzy match on their names and aliases, best match first. The Up and Down arrows, Tab and Shift+Tab, and Ctrl/Cmd+N and Ctrl/Cmd+P SHALL move the highlight; Enter or a click SHALL remove the slash and the typed filter and run the item.

#### Scenario: the menu opens

- **WHEN** `/` is typed in an empty paragraph
- **THEN** the slash menu is shown

#### Scenario: filtering

- **WHEN** `/co` is typed, and then `p`
- **THEN** the first list has `Copy` highlighted first and includes `Code Block` and `Callout`, and after `p` only `Copy` is left

#### Scenario: an alias

- **WHEN** `/database` is typed
- **THEN** the data view items are listed, `Table View` first

#### Scenario: a code block

- **WHEN** `/` is typed inside a code block
- **THEN** no menu is shown

### Requirement: The slash menu closes without acting

The slash menu SHALL close, leaving the typed text in place, when the person presses Escape, clicks outside it or deletes the slash. It SHALL hide when the person types a space or text that matches no item; pressing Backspace straight after SHALL show it again. Typing a second `/` SHALL replace the open menu with a new one.

#### Scenario: a space

- **WHEN** `/` and then a space are typed
- **THEN** the menu hides and the line reads `/ `, and Backspace shows the menu again

#### Scenario: no match

- **WHEN** `/_` is typed
- **THEN** the menu hides and the line reads `/_`

### Requirement: Slash menu items insert dates and move, copy or delete the line

The slash menu SHALL offer `Today`, `Tomorrow` and `Yesterday`, which insert that date as `YYYY-MM-DD` in local time, and `Now`, which inserts `YYYY-MM-DD HH:mm`. It SHALL offer `Move Up` and `Move Down`, which swap the line with its neighbour, `Copy`, which copies the line and shows "Copied to clipboard", `Duplicate`, and `Delete`, which removes the line and its children.

#### Scenario: moving a line

- **WHEN** `Move Down` is run on the first of two paragraphs, then `Move Up` on the same paragraph
- **THEN** the paragraph is second after the first action and first again after the second

#### Scenario: today's date

- **WHEN** `Today` is run in a paragraph
- **THEN** the paragraph's text holds a date in the form `YYYY-MM-DD`

### Requirement: Enter splits a block; Tab and Shift+Tab indent and outdent it

In a paragraph, Enter SHALL add a new paragraph below when the caret is at the end and split the paragraph at the caret otherwise; in a list item that has text it SHALL split the item. In a quote, Enter SHALL NOT split the block; at the end of a quote that ends in a blank line it SHALL remove that blank line and add a new paragraph below. Tab SHALL indent a paragraph or list item under the block above it and Shift+Tab SHALL outdent it.

#### Scenario: Enter in the middle of a paragraph

- **WHEN** Enter is pressed with the caret in the middle of a paragraph
- **THEN** the text after the caret moves to a new paragraph below

### Requirement: Enter in an empty list item ends the list

When Enter is pressed in a list item with no text, the editor SHALL NOT add an item. A top-level item SHALL become an empty paragraph that keeps the item's children. A nested item SHALL be outdented one level.

#### Scenario: an empty top-level item

- **WHEN** Enter is pressed in an empty bulleted item that is not nested
- **THEN** the item is replaced by an empty paragraph

#### Scenario: an empty nested item

- **WHEN** Enter is pressed in an empty item nested under another item
- **THEN** the item moves out one level and stays a list item

### Requirement: Backspace at the start of a block undoes its type

With the caret at the start of a block, Backspace SHALL turn a heading or quote into plain text, keeping its text; SHALL turn a list item into a paragraph that keeps its text and children; and SHALL join a plain paragraph to the block above or, when it cannot, outdent it.

#### Scenario: Backspace at the start of a heading

- **WHEN** the caret is at the start of an `h1` paragraph and Backspace is pressed
- **THEN** the paragraph's type becomes `text` and its text is unchanged

#### Scenario: Backspace at the start of a list item

- **WHEN** the caret is at the start of a list item and Backspace is pressed
- **THEN** the item is replaced, in the same place, by a paragraph with the same text and children

### Requirement: Headings and list items collapse

A list item with children and a heading with blocks under it SHALL have a toggle that collapses and expands it. A collapsed list item SHALL hide its children. A collapsed heading SHALL hide the blocks after it up to the next heading of the same or a higher level. A heading that is turned into another type SHALL stop being collapsed.

#### Scenario: Enter at the end of a collapsed heading

- **WHEN** Enter is pressed at the end of a collapsed heading
- **THEN** a new heading of the same level is added after the blocks the heading hides, and the heading stays collapsed

### Requirement: A collapsed block shows a pill that expands it

A collapsed heading or list item SHALL show a "…" pill after the end of its last line of text. The pill SHALL NOT be part of the text, the caret positions or what is copied. A click on the pill SHALL expand the block; a click further right on the line SHALL only put the caret at the end of the line.

#### Scenario: a click on the blank part of the line

- **WHEN** a collapsed block's line is clicked to the right of where the pill is drawn
- **THEN** the block stays collapsed

### Requirement: Indent and outdent open a collapsed item they move blocks into

When indenting a list item makes it the child of a collapsed item, the editor SHALL expand that item so the moved item stays visible. When outdenting a collapsed list item makes the items below it its children, the editor SHALL expand it; when it takes in no items it SHALL stay collapsed.

#### Scenario: indent under a collapsed item

- **WHEN** to-dos `alpha`, `bravo` (collapsed over one child), `charlie` and `delta` are in a note and `charlie` is indented
- **THEN** `charlie` is `bravo`'s last child, `bravo` is expanded, `charlie` is visible and the caret is still in `charlie`

#### Scenario: outdent a collapsed item with items below it

- **WHEN** `bravo` (collapsed) and `charlie` are children of `alpha` and `bravo` is outdented
- **THEN** `bravo` follows `alpha`, `charlie` is `bravo`'s child and visible, and `bravo` is expanded

#### Scenario: outdent a collapsed item with nothing below it

- **WHEN** `bravo` (collapsed) is the only child of `alpha` and is outdented
- **THEN** `bravo` stays collapsed

### Requirement: A link pasted into text becomes a link

A single `http` or `https` URL pasted at a caret in a paragraph or a table cell SHALL be inserted as a link to itself with the caret after it; pasted over text selected in one block it SHALL link that text and insert nothing. In a paragraph, a URL of a note in this workspace SHALL take the normal paste instead.

#### Scenario: a link pasted in the middle of a line

- **WHEN** `https://example.com/page` is pasted at index 8 of a paragraph reading `Welcome to NotesGraph`
- **THEN** the text reads `Welcome https://example.com/pageto NotesGraph` and the caret is just after the link

### Requirement: Links pasted on an empty paragraph become cards

When the pasted text is only `http` or `https` URLs, one per line, none of them a note in this workspace, and the target is an empty paragraph, the editor SHALL add one card per URL: an embed where the URL has one, otherwise a bookmark. With a caret on the line the cards SHALL go above it and the caret SHALL stay on it. With the line block-selected the cards SHALL replace it and the last card SHALL be selected.

#### Scenario: a link pasted on an empty line

- **WHEN** `https://example.com/page` is pasted with the caret on an empty paragraph
- **THEN** a card for that URL is added above the paragraph and the caret stays on the paragraph at index 0

#### Scenario: a link pasted on a block-selected empty line

- **WHEN** `https://example.com/page` is pasted while an empty paragraph is block-selected
- **THEN** the paragraph is removed, a card for that URL takes its place and the card is the block selection

### Requirement: Triple-click selects the whole block

A triple-click in a text block SHALL select all of the block's text, including every line of a block that has line breaks. In a code block it SHALL select only the clicked line.

#### Scenario: a block with three lines

- **WHEN** the second line of a block reading `abc`, `abc abc abc`, `abc` is triple-clicked
- **THEN** the selection starts at index 0 and covers the whole text

#### Scenario: a code block

- **WHEN** the second line of the same text is triple-clicked in a code block
- **THEN** the selection starts at index 4 and is 11 characters long

### Requirement: Typing @ or [[ opens the note link menu

Typing `@`, `[[` or `【【` in a text block SHALL open a menu for linking a note, and `[[` and `【【` SHALL be replaced by `@` when it opens. It SHALL NOT open in a code block. With text selected in one block that is not a code block, typing `[` SHALL wrap the selection in `[` and `]`, and typing `[` again SHALL create a new note titled with the selected text and replace the bracketed text with a link to it.

#### Scenario: double brackets

- **WHEN** `[[` is typed in an empty paragraph
- **THEN** the text becomes `@` and the note link menu is shown, and Escape hides it

#### Scenario: brackets around a selection

- **WHEN** `2` is selected in a paragraph reading `1234` and `[` is typed twice
- **THEN** the text reads `1[2]34` after the first `[`, and after the second a new note titled `2` exists and a link to it takes the place of `[2]`

#### Scenario: a code block

- **WHEN** `@` is typed inside a code block
- **THEN** no note link menu is shown

### Requirement: An sgf code block shows a Go board

With the `enable_sgf_go_board` flag on, a code block whose language is `sgf` SHALL show its game record as a Go board by default, in a sandboxed frame, with the code and preview switch going back to the text. An edit made on the board in an editable page SHALL replace the block's text with the new game record, and a change to the text SHALL redraw the board 400 ms after typing stops. With the flag off the block SHALL show highlighted text.

#### Scenario: the board is edited

- **WHEN** a move is added on the board of an `sgf` code block in an editable page
- **THEN** the block's text becomes the game record with that move

#### Scenario: the flag is off

- **WHEN** `enable_sgf_go_board` is off and a page holds an `sgf` code block
- **THEN** the block shows its text, highlighted, and no board

### Requirement: A small .sgf file added to a page becomes a code block

A file named `*.sgf` (any case) or of type `application/x-go-sgf`, of at most 512 KiB, that is dropped on a page or added through the attachment items SHALL be added as a code block with language `sgf` holding the file's trimmed text, not as an attachment. A larger file SHALL be added as an attachment. This SHALL NOT depend on the `enable_sgf_go_board` flag.

#### Scenario: a game record is dropped on a page

- **WHEN** a 10 KiB file named `game.sgf` is dropped on a page
- **THEN** a code block with language `sgf` holding the file's trimmed text is added, and no attachment block

#### Scenario: a large game record

- **WHEN** a `.sgf` file larger than 512 KiB is dropped on a page
- **THEN** it is added as an attachment

### Requirement: A glTF attachment can be shown in a 3D viewer

An attachment SHALL be offered an embedded 3D viewer when its name ends in `.glb` or `.gltf` (any case) or its type is `model/gltf-binary` or `model/gltf+json`, and its size is within the workspace's file size limit. Other model formats SHALL keep the file card.

#### Scenario: the browser left the type blank

- **WHEN** an attachment is named `Box.glb`, `scene.gltf` or `CHAIR.GLB` with an empty type
- **THEN** it counts as a glTF model

#### Scenario: other files

- **WHEN** an attachment is `part.stl` of type `model/stl`, `mesh.obj`, or `Box.glb.zip`
- **THEN** it does not count as a glTF model

### Requirement: Opening a page at a block scrolls to it, waiting if it is not there yet

When a page is opened at a block, the editor SHALL scroll the block to the centre of the view, and SHALL highlight it when the request asks for a highlight. When the block is not in the page or not drawn yet, the editor SHALL wait for it to be added and drawn, then scroll to it, unless a newer target was set or the person pressed on the page in the meantime. A press on the page SHALL clear the highlight.

#### Scenario: a block far down the page

- **WHEN** a note holds `123456` after 30 empty lines and is opened at that block with a highlight
- **THEN** the block is in view and highlighted

#### Scenario: the block arrives by sync after the page opens

- **WHEN** a page is opened at a block that is added to the page only after it opens
- **THEN** the editor scrolls to the block once it is drawn

#### Scenario: the person clicks while waiting

- **WHEN** the person presses on the page before the awaited block arrives
- **THEN** the editor does not scroll when the block arrives
