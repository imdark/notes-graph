# note-graph Specification

## Purpose
The Graph page of the desktop and web app, at the workbench path `/graph`. It draws every note of the workspace as a node and every link between two notes as an edge, on one canvas, as rings around the Home note. From the page a person can search, select, open, link, pin, page, create and trash notes. The layout a person makes (pins, pan and zoom, child pages, child order) is kept for that person. The sidebar entry that leads here is specified in `notes/sidebar-layout`.

## Requirements

### Requirement: One node per note and one edge per link

The graph SHALL have one node for every note that is not in the trash and one edge for each ordered pair of such notes where a block of the first links to the second, so links in both directions make two edges. A link from a note to itself, and a link to a note that is missing or in the trash, MUST NOT make an edge. Links are read from the search index, at most 10,000 linking blocks, and the graph follows the index and the trash live.

#### Scenario: two blocks of one note link the same note

- **WHEN** note A links note B from two blocks
- **THEN** the graph has one edge from A to B

#### Scenario: a linked note goes to the trash

- **WHEN** note B, which A links, is moved to the trash
- **THEN** B's node and the edge from A disappear

### Requirement: The header counts notes and links

The page header SHALL show "<n> docs · <m> links", where n is the number of notes in the graph and m the number of edges. The count includes notes that are in the graph but on a page of children that is not shown, and MUST NOT include the dashed lines to the centre.

#### Scenario: a note is trashed

- **WHEN** the header reads "3 docs · 2 links" and a note with one link is moved to the trash
- **THEN** the header reads "2 docs · 1 links"

### Requirement: At most 1,500 notes are drawn

When the workspace has more than 1,500 notes outside the trash, the graph SHALL keep only the 1,500 with the most links, SHALL drop every edge that touches a note left out, and SHALL show the notice "Showing the 1500 most-linked docs of <total>.".

#### Scenario: a workspace of 2,000 notes

- **WHEN** the Graph page opens on a workspace with 2,000 notes outside the trash
- **THEN** the graph has 1,500 nodes and the notice reads "Showing the 1500 most-linked docs of 2000."

### Requirement: A node shows the note's title and emoji

A node SHALL be labelled with the note's title, or "Untitled" when it has none; a label longer than 28 characters is cut to 27 and "…". A note's emoji icon, or else an emoji that starts its title (then left out of the label), SHALL be drawn in place of the dot once the node's radius on screen is at least 5 pixels. Labels SHALL show for every node when the zoom is above 1.3, and otherwise only for selected nodes and for nodes lit by hover or search.

#### Scenario: a title that starts with an emoji

- **WHEN** a note with no icon of its own is titled "🚀 Launch plan"
- **THEN** its node is drawn as 🚀 and labelled "Launch plan"

#### Scenario: a long title

- **WHEN** a note's title has 40 characters
- **THEN** its label is the first 27 characters followed by "…"

### Requirement: A node's size follows its number of links

A node's radius SHALL be 4 units plus 1.6 times the square root of the number of edges that touch the note, the added part being at most 10, multiplied by the zoom.

#### Scenario: a note with four links

- **WHEN** four edges touch a note and the zoom is 1
- **THEN** its node has a radius of 7.2 pixels

#### Scenario: a note with a hundred links

- **WHEN** a hundred edges touch a note and the zoom is 1
- **THEN** its node has a radius of 14 pixels

### Requirement: Notes sit on rings around the Home note

The graph SHALL put the workspace's Home note at the centre, or the most-linked note when the Home note is not among the nodes, and every note joined to the centre by links, in either direction, on the ring of its shortest link distance from the centre, one ring per step. A note already placed MUST NOT be placed again.

#### Scenario: every note links the hub and the next note

- **WHEN** the centre is `hub` and the links are hub–a, a–b, hub–b, b–c, hub–c, c–d, hub–d
- **THEN** a, b, c and d are all on the first ring

#### Scenario: a note reachable two ways

- **WHEN** the centre is `r`, with links r–a, r–b, a–a1, a–a2, b–b1 and a2–b1
- **THEN** a and b are on ring 1, and a1, a2 and b1 on ring 2, each once

### Requirement: The Home note is found or made

Opening the Graph page SHALL, once the note list has loaded, make sure the workspace has a Home note. When the device has none saved under `notesgraph:home-doc:<workspace id>`, the oldest note outside the trash titled exactly "Home" is adopted, or else a note titled "Home" is created, and its id is saved there. When the saved note is missing or in the trash, the app SHALL wait up to 10 seconds for it to arrive before adopting or creating one.

#### Scenario: a new workspace

- **WHEN** the Graph page opens on a workspace with no note titled "Home" and no saved Home note
- **THEN** a note titled "Home" is created and becomes the centre

#### Scenario: the Home note synced from another device

- **WHEN** this device has no saved Home note and the workspace has two notes titled "Home"
- **THEN** the older one is taken as the Home note and no note is created

### Requirement: Notes with no path to the centre hang from it by a dashed line

For every group of linked notes that no chain of links joins to the centre, the group's most-linked note SHALL be drawn as a child of the centre, with the rest of the group on the rings beyond it. A note with no links at all is likewise a child of the centre. The line from the centre to such a child SHALL be dashed and fainter than a link, and MUST NOT count in the header's link total.

#### Scenario: a note nothing links

- **WHEN** a note has no links in or out and falls on the centre's current page of children
- **THEN** it is on the first ring, joined to the centre by a dashed line, and the link total is unchanged

### Requirement: A node's children are ordered by sort key

A node's children SHALL be ordered by their saved sort key, lowest first, a note without one counting as its creation time. The notes that hang from the centre by a dashed line SHALL come after the centre's linked children, the most-linked first, whatever their sort keys.

#### Scenario: no saved sort keys

- **WHEN** a node's children have no saved sort key
- **THEN** they are ordered oldest first by creation time

#### Scenario: an unlinked note under the centre

- **WHEN** the centre has 12 linked children and the workspace has one note with no links
- **THEN** the unlinked note is the centre's 13th child, on its second page

### Requirement: Children are shown 12 at a time

A node with more than 12 children SHALL show 12 of them, with "<page>/<pages>" above it, "◀" beside it when there is an earlier page and "▶" when there is a later one; the children on other pages, and everything under them, are not drawn. Changing the page SHALL be saved for the person. A pinned note is drawn whatever the page.

#### Scenario: thirty children

- **WHEN** a node has 30 children and the person clicks "▶"
- **THEN** children 13 to 24 are drawn, the label reads "2/3", both buttons show, and the page is kept for the next visit

### Requirement: Search and hover light part of the graph

Text typed in the "Search docs" box SHALL keep the nodes whose label contains it, without regard to case, at full strength, draw the others faint, and light the edges that touch a match. Hovering a node SHALL light that node, the nodes joined to it and its edges instead, and takes precedence over the search.

#### Scenario: searching for a word

- **WHEN** the person types "plan" in the search box
- **THEN** the nodes titled "Launch plan" and "Planning" stay bright with their labels shown and the rest are faint

### Requirement: Pan and zoom

Dragging empty canvas SHALL pan the graph, and the wheel or a pinch SHALL zoom around the pointer, in proportion to the scroll distance, between 0.1 and 8 times; one wheel event changes the zoom by a factor of at most about 1.2. A graph with no saved view SHALL be fitted to the page with 80 pixels of margin and a zoom of at most 1.6, and fitted again whenever the number of nodes or edges changes, until the person pans or zooms.

#### Scenario: links arrive after the notes

- **WHEN** the page opens with no saved view and the links load a moment after the notes
- **THEN** the graph is fitted again to the wider layout

#### Scenario: the person has zoomed

- **WHEN** the person zooms in and a new note is then created
- **THEN** the view stays where the person left it

### Requirement: The view is saved and restored

The pan and zoom SHALL be saved for the person 400 ms after the last change, and at once when the page is left with a save pending. On the next visit the graph SHALL open at the saved view and MUST NOT fit itself to the page.

#### Scenario: coming back to the page

- **WHEN** the person pans and zooms, leaves the page and opens it again
- **THEN** the graph shows the same part at the same zoom

### Requirement: Click selects and double-click opens

A mouse click on a node SHALL select only that node, and a click on empty canvas SHALL clear the selection. With Shift held, a click SHALL add the node to the selection or take it out, and a drag of more than 3 pixels SHALL draw a box and add every drawn node whose centre is inside. A double-click, or a tap with touch or pen, SHALL open the note in a peek view, or in a new tab when Cmd or Ctrl is held. While nodes are selected the page shows "<n> selected · Enter to open · ⌫ to trash".

#### Scenario: a box around three nodes

- **WHEN** the person holds Shift and drags a box over three nodes with one node already selected
- **THEN** four nodes are selected and the hint reads "4 selected · Enter to open · ⌫ to trash"

### Requirement: Enter opens the selection and Backspace trashes it

With the graph focused and at least one node selected, Enter SHALL open every selected note in a new tab, and Backspace or Delete SHALL ask "Move <n> docs to trash?" ("doc" for one) and, on confirming, move each selected note to the trash and show "Moved <n> docs to trash". Cancelling MUST leave the notes and the selection as they were. The keys do nothing while the search box has the focus. The Home note is trashed like any other selected note.

#### Scenario: trashing two notes

- **WHEN** two nodes are selected, the person presses Backspace and confirms
- **THEN** both notes are in the trash, their nodes are gone and the notice reads "Moved 2 docs to trash"

#### Scenario: trashing one note

- **WHEN** one node is selected and the person presses Delete
- **THEN** the question reads "Move 1 doc to trash?"

### Requirement: Dragging a node pins it

A node dragged more than 3 pixels and dropped on empty canvas SHALL be pinned: its position is saved for the person, it stays there through later layouts, and it carries a 📌 badge. Dragging one node of a selection of several SHALL move and pin them all, and never links. Clicking the badge, or Alt-clicking the pinned node, SHALL remove the pin so the node returns to its ring.

#### Scenario: pin and unpin

- **WHEN** the person drags a node aside, reloads the page, and then clicks its 📌 badge
- **THEN** the node is where it was dropped after the reload, and back on its ring after the click

### Requirement: Dropping a node on another links the two

A single node dragged onto another node SHALL add, as the last line of the first content block of the note it was dropped on, a line that links the dragged note, and show "Link added"; the dragged node is not pinned. Nothing checks for a link that is already there, so a repeat adds a second line. When the link cannot be added the page SHALL show "Couldn't add link". The new edge appears once the index has read the change.

#### Scenario: linking by drag

- **WHEN** the person drags note B's node onto note A's node
- **THEN** note A ends with a line linking B, and "Link added" is shown

#### Scenario: linking the same pair twice

- **WHEN** the person drags note B's node onto note A's node a second time
- **THEN** note A has two lines linking B and the graph still has one edge from A to B

### Requirement: The X badge trashes one note and keeps its children joined

A hovered or selected node, other than the Home note, SHALL show a red X badge. Clicking it SHALL ask "Move this doc to trash?" and, on confirming, move the note to the trash and show "Moved doc to trash". When the node has a parent in the layout and children, the question SHALL read "Move this doc to trash? Its <n> children will be linked to its parent." ("child" for one) and confirming SHALL first add to the parent note a line linking each child, those on pages not shown included.

#### Scenario: a note with two children

- **WHEN** the person clicks the X of a node that has a parent and two children, and confirms
- **THEN** the parent note gains two lines linking the children and the note is in the trash

#### Scenario: the Home note

- **WHEN** the person hovers the Home note's node
- **THEN** no X badge is shown

### Requirement: The plus button makes a note and asks where it goes

The "+" button SHALL create a note and open it in a peek view with the title focused. When the peek closes, the new node SHALL follow the pointer with a dashed line to the node under it; the next click SHALL link the new note from the note clicked, or from the centre note when the click is on empty canvas, and show "Link added". The new note SHALL get a sort key that puts it first on its parent's current page, saved for the person.

#### Scenario: placing a new note under a node

- **WHEN** the person presses "+", titles the note, closes the peek and clicks node A
- **THEN** note A gains a line linking the new note, and the new node is the first child on A's current page

#### Scenario: placing on empty canvas

- **WHEN** the person closes the peek and clicks empty canvas
- **THEN** the centre note gains a line linking the new note

#### Scenario: the new note is the centre

- **WHEN** the new note is the only node, so it is the centre itself, and the person clicks empty canvas
- **THEN** the note is kept, no link is added and no sort key is saved

### Requirement: Layout state is kept per person

Pins, the view, child pages and sort keys SHALL be stored in the person's own data for the workspace, in the tables `graphNodePosition`, `graphViewport` (one row, `default`), `graphNodePage` (page 1 is not stored) and `graphNodeSort`, so another member's graph is not changed by them. The graph MUST NOT be drawn until the saved view, pages and sort keys have been read, and a page or sort key the person changed in this visit MUST NOT be overwritten by a later read.

#### Scenario: two members

- **WHEN** one member pins a node and pages a node's children
- **THEN** the other member's graph shows neither change

#### Scenario: back to the first page

- **WHEN** the person pages a node's children to page 2 and then back to page 1
- **THEN** the node has no row in `graphNodePage`

### Requirement: Similar notes panel with the on-device AI

When the AI backend is set to `local`, the page SHALL show a "Similar notes" panel with a Scan button, and MUST NOT show it otherwise. A scan lists at most 15 pairs of similar notes, the most similar first, each with "<n>% similar", the two titles ("Untitled" for a note with none; a click opens the note in a peek view) and a Merge button. A scan that finds no pair, or that fails, SHALL read "No similar notes found. Index your documents in Settings → On-device AI.".

#### Scenario: the cloud backend

- **WHEN** the AI backend is not `local`
- **THEN** the panel is not shown

#### Scenario: before the first scan

- **WHEN** the AI backend is `local` and Scan has not been pressed
- **THEN** the panel shows its title and the Scan button, and no list or message

### Requirement: Merging a similar pair from the graph

Merge on a listed pair SHALL ask "Merge notes?", saying the second note will be appended into the first and moved to the trash, with the buttons "Cancel" and "Merge". Confirming SHALL merge the second note into the first, drop every listed pair that names the merged note and show `Merged "<second>" into "<first>"`. A merge that fails SHALL show "Merge failed — see console for details" and leave the list as it was.

#### Scenario: merging a pair

- **WHEN** a scan lists A ↔ B and A ↔ C, and the person merges A ↔ B
- **THEN** B is merged into A, the pair A ↔ B leaves the list and A ↔ C stays

### Requirement: Empty graph message and controls legend

With no nodes the page SHALL show "No documents yet. Create and link some docs to see the graph.". With at least one node it SHALL show a "Controls" legend naming click, Shift, double-click, ⌘, drag, Alt-click, Enter, ⌫ and the page buttons.

#### Scenario: a graph with notes

- **WHEN** the graph has at least one node
- **THEN** the legend is shown and the empty message is not
