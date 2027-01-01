# sidebar-layout Specification

## Purpose

The desktop sidebar is arranged by a layout: the links at its top and an ordered list of sections below them. A person edits the layout in Settings, Appearance: reorder, remove and add links, pages and sections, and make sections of their own. This spec covers the layout's shape, its default, how it is stored and cleaned, the editor's operations, and how the sidebar draws it.

## Requirements

### Requirement: The sidebar is drawn from a layout of top links and sections

The layout SHALL hold `links`, an ordered list for the top of the sidebar, and `sections`, an ordered list drawn below it. An item is an app link (`graph`, `discover`, `journals`, `agents`, `automations`, `deployments`, `specs`, `monitoring`, `secrets`) or a page. A section is a built-in panel (`notes`, `favorites`, `tags`, `collections`, `projects`) or a custom section with a title and items. What the layout leaves out MUST NOT be shown, except a link newer than the layout.

#### Scenario: A panel left out

- **WHEN** the layout's sections are `tags` and `projects`
- **THEN** the sidebar shows the Tags and Projects panels and no Notes, Favorites or Collections panel

#### Scenario: Hidden links

- **WHEN** the layout shows every link except `discover` and `secrets`
- **THEN** those two are the hidden links the editor offers to add back

### Requirement: The saved layout names its entries by type and kind

The saved value SHALL be an object with the lists `links` and `sections`. An entry of `links` is `{type: "link", id}` for an app link, `{type: "doc", id}` for a page by its note id, or `{type: "section", id, title, items}` for a section among the top links. An entry of `sections` is `{kind: "panel", id}` for a built-in panel or `{kind: "custom", id, title, items}`. The `items` of a section hold `link` and `doc` entries only.

#### Scenario: The default layout, once saved

- **WHEN** a person with the default switches moves the `operations` section down one place and back up
- **THEN** the saved `links` are the `link` entries `graph`, `discover`, `journals`, and the saved `sections` are a `custom` entry `operations` titled `Operations` with six `link` items, then the `panel` entries `notes` and `projects`

### Requirement: With no saved layout the sidebar is what the old switches describe

Until a layout is saved, the layout SHALL be built from the device's sidebar switches: the top links are `graph`, `discover`, `journals` without the hidden ones; a custom section `operations` titled `Operations` holds the shown ones of `agents`, `automations`, `deployments`, `specs`, `monitoring`, `secrets` when the Operations switch is on and at least one is shown, otherwise those links join the top links; then the switched-on panels in the order notes, favorites, tags, collections, projects.

#### Scenario: Default switches

- **WHEN** nothing was ever changed (Notes, Projects and Operations on; Favorites, Tags and Collections off; no hidden button)
- **THEN** the top links are `graph`, `discover`, `journals` and the sections are `operations` (with its six links), `notes`, `projects`

#### Scenario: Operations off, two buttons hidden

- **WHEN** Operations and Notes are off, Tags is on, and `discover` and `secrets` are hidden
- **THEN** the top links are `graph`, `journals`, `agents`, `automations`, `deployments`, `specs`, `monitoring` and the sections are `tags`, `projects`

#### Scenario: Every operations button hidden

- **WHEN** Operations is on and its six buttons are all hidden
- **THEN** there is no `operations` section; the sections are `notes`, `projects`

### Requirement: A saved layout is kept per person and workspace and synced

An edit that changes the layout SHALL save the whole layout under the key `sidebarLayout` in the person's settings for the workspace, which sync with the workspace's other user data, so the layout survives a reload and reaches the person's other devices. An edit that changes nothing MUST NOT save. `Reset to default`, shown only while a layout is saved, SHALL delete the saved layout, and the sidebar goes back to what the switches describe.

#### Scenario: First edit

- **WHEN** a person who never saved a layout moves a section in the editor
- **THEN** a layout is saved and `Reset to default` appears

#### Scenario: Reset

- **WHEN** `Reset to default` is pressed
- **THEN** the saved layout is gone and the sidebar shows the layout built from the switches

### Requirement: A stored layout is cleaned when read

A stored value that is not an object with a `links` list and a `sections` list SHALL be ignored, as if nothing were saved. Otherwise unknown links and unknown panels MUST be dropped; a link keeps only its first place in the whole layout; a page keeps its first place within one list; a section id is used once across the top and below and cannot be `top`; and a section inside a section is dropped.

#### Scenario: Not a layout

- **WHEN** the stored value is missing, the text `x`, or an object with only `links`
- **THEN** it is ignored

#### Scenario: Unknown entries and repeats

- **WHEN** the top links hold `graph`, an unknown link `nope`, `graph` again and the page `d1` twice, and the sections hold `notes` twice, an unknown panel, a custom section `s1` with `graph`, `agents` and `d1`, and a custom section with the id `top`
- **THEN** the top links are `graph` and `d1`, and the sections are `notes` and `s1` holding `agents` and `d1`

#### Scenario: A top section with wrong entries

- **WHEN** a top section `t1` holds `graph` (already a top link), `journals`, a nested section and the page `d1`, and is followed by a second section `t1`, a section with a number for an id, and a section `t1` below
- **THEN** one section `t1` remains, holding `journals` and `d1`, and there are no sections below

### Requirement: A link added by a later release is shown in a saved layout

A saved layout SHALL record, as `known`, every link the app has at that time. A link that is neither in `known` nor in the layout SHALL be shown; one that is in `known` and left out of the layout stays hidden. A layout with no `known` SHALL count as knowing every link except `specs`.

#### Scenario: A layout saved before Specs existed

- **WHEN** the saved layout has no `known` and a section among the top links with `agents`, `automations`, `deployments` and `monitoring`
- **THEN** the section shows `specs` between `deployments` and `monitoring`, and `secrets` stays hidden

#### Scenario: The new link is removed

- **WHEN** a person removes `specs` in the editor and reloads the app
- **THEN** `specs` stays hidden, and `Add link` offers it

### Requirement: A new link is placed beside its neighbour

A link shown because the saved layout did not know it SHALL come right after the nearest shown link before it in the app's order, wherever that one was moved to. With none before it, it SHALL come right before the nearest one after it, and with none at all, last among the top links. Only links of its own group count: the operations links, or the others.

#### Scenario: Its neighbours were moved

- **WHEN** a section holds `secrets` and then `monitoring`, no other operations link is shown, and `specs` is new
- **THEN** the section shows `secrets`, `specs`, `monitoring`

#### Scenario: No operations link is shown

- **WHEN** the only link shown is `graph` and `specs` is new
- **THEN** the top links are `graph`, `specs`

### Requirement: The layout editor can be switched off

With the flag `enable_sidebar_layout_editor` on (the default), Settings, Appearance SHALL show the `Sidebar layout` editor (`sidebar-layout-editor`). With it off, a saved layout MUST be ignored, Appearance SHALL show the old switches instead (one per panel and for Operations, and one per link), and the `operations` section SHALL be drawn in the top part of the sidebar that does not scroll.

#### Scenario: Flag off with a saved layout

- **WHEN** a person with a saved layout has `enable_sidebar_layout_editor` off
- **THEN** the sidebar shows the layout built from the switches and Appearance shows the switches, not the editor

### Requirement: The old switches are kept on the device

The switches SHALL be stored on the device, not in the workspace, under keys that start with `app-sidebar-state:`: `showNotes`, `showProjects` and `showOperations` (on when unset), `showFavorites`, `showTags` and `showCollections` (off when unset), and `hiddenButtons`, the list of links turned off (empty when unset). Turning a link off twice MUST list it once.

#### Scenario: Defaults

- **WHEN** nothing is stored
- **THEN** the Operations switch is on and no button is hidden

#### Scenario: Hiding and showing buttons

- **WHEN** `agents` is hidden, `graph` is hidden twice, and `agents` is shown again
- **THEN** the hidden buttons are `agents`, `graph` after the first three steps and `graph` at the end

### Requirement: Sections are reordered in the editor

Each section below the top links SHALL be a card with `Move up` and `Move down` buttons, disabled at the first and last place, and a grip to drag it by. Dropping a card on another card puts it before or after that card, by the half of the card the pointer is in. A move to a place that does not exist, or to its own place, SHALL change nothing.

#### Scenario: First section moved to the end

- **WHEN** `operations`, the first of the three default sections, is moved to the last place
- **THEN** the sections are `notes`, `projects`, `operations`

#### Scenario: Dragged below the last card

- **WHEN** the first of three sections is dropped in the gap after the last
- **THEN** it lands at the last place, as taking it out moves the later gaps up by one

#### Scenario: No such place

- **WHEN** a move names section number 5 of 3
- **THEN** the layout is unchanged

### Requirement: Links and pages move within and between lists

A link or page row SHALL move up or down in its list with `Move up` and `Move down`, and by dragging into any list of items: the top links, a section among them, or a custom section below. A page MUST NOT be moved into another list that already holds that page; such a move changes nothing.

#### Scenario: Within the top links

- **WHEN** `journals`, the third top link, is moved to the first place
- **THEN** the top links are `journals`, `graph`, `discover`

#### Scenario: From a section to the top links

- **WHEN** `agents` is moved from the Operations section to the second place of the top links
- **THEN** the top links hold `agents` second and Operations holds `automations`, `deployments`, `specs`, `monitoring`, `secrets`

#### Scenario: A page the target already has

- **WHEN** the page `d1` is in the section `s1` and in Operations, and the one in Operations is moved to `s1`
- **THEN** nothing changes

### Requirement: A link shows at most once and can be removed and added back

A row's remove button (`Remove from sidebar`) SHALL take the link or page out of its list. A removed link becomes hidden. While any link is hidden, each list of items SHALL offer `Add link`, a menu of the hidden links; choosing one adds it at the end of that list. A link that is already shown anywhere MUST NOT be added again.

#### Scenario: Removed, then added to a section

- **WHEN** `graph` is removed from the top links and added to the custom section `s1`
- **THEN** `graph` is the last item of `s1` and is no longer a top link

#### Scenario: Already shown

- **WHEN** `agents`, shown in Operations, is added to the top links
- **THEN** nothing changes

### Requirement: Pages are picked into a list

`Pages…` on a list of items SHALL open the page picker with the list's pages ticked. On confirm, pages still ticked keep their places, unticked ones are removed, and newly ticked ones are added at the end; the list's links and, in the top links, its sections are untouched. In the editor a page that no longer exists reads `Deleted page`. In the sidebar a page that does not exist or is in the trash is not shown.

#### Scenario: Changing a section's pages

- **WHEN** the section `s1` holds the pages `a` and `b` and the link `graph` after them, and its pages are set to `b` and `c`
- **THEN** its items are `b`, `graph`, `c`

#### Scenario: A page in the top links

- **WHEN** the page `d1` is picked for the top links, which hold three links and the section `t1`
- **THEN** the top links are `graph`, `discover`, `journals`, `t1`, `d1`

### Requirement: People make, name and remove their own sections

`New section` under the cards SHALL add a custom section titled `Untitled section` at the end, with a new id that no other section has. A custom section's title is a field that takes a new name on Enter or when left; a blank or unchanged name is put back. An empty section's list reads `Nothing here yet. Add pages or links, or drag an item in.`. Removing a custom section deletes it, and the links it held become hidden.

#### Scenario: Add, rename, remove

- **WHEN** a section `s1` is added and renamed `To read`, the link `graph` is removed from the top links and added to it, and the section is removed
- **THEN** the section is gone and `graph` is a hidden link

#### Scenario: Id in use

- **WHEN** a section is added with the id of an existing section, or with the id `top`
- **THEN** nothing changes

### Requirement: Built-in panels can be removed and shown again

A built-in panel's card SHALL show the panel's name and `Built-in`, with no list of items. Removing it hides the panel. While a panel is hidden the editor SHALL offer `Show a built-in section`, a menu of the hidden panels; choosing one adds it at the end. A panel that is shown MUST NOT be added again.

#### Scenario: Notes removed and added back

- **WHEN** the `notes` panel is removed from the default layout and then shown again
- **THEN** the sections are `operations`, `projects`, `notes`

### Requirement: The top links can hold sections of their own

With the flag `enable_sidebar_top_sections` on (the default), the `Top links` card SHALL offer `New section`, which adds an empty section titled `Untitled section` at the end of the top links. Such a section holds links and pages and no sections. It SHALL move among the top links like a row, and MUST NOT be moved into another section.

#### Scenario: A top section filled from the top links

- **WHEN** the section `t1` is added to the top links, `journals` is moved into it, the page `d1` is picked for it and it is renamed `Today`
- **THEN** the top links are `graph`, `discover` and the section `Today` holding `journals` and `d1`, and `journals` is not hidden

#### Scenario: Into another section

- **WHEN** the top section `t1` is moved into the top section `t2`, or into Operations
- **THEN** nothing changes

#### Scenario: Removing it

- **WHEN** the section `t1` holding `journals` is removed
- **THEN** the top links are `graph`, `discover` and `journals` is hidden

### Requirement: A custom section moves between the top links and below

Dragging a custom section's card from below into the top links SHALL make it a section among them, at the place it was dropped, with its title and items. Dragging a section out of the top links onto the cards below SHALL make it a custom section there. A built-in panel MUST stay below.

#### Scenario: Operations into the top links and back

- **WHEN** Operations is moved to the second place of the top links, and then to the second place below
- **THEN** first the top links are `graph`, Operations, `discover`, `journals`, the sections are `notes`, `projects` and no link is hidden; then the top links are `graph`, `discover`, `journals` and the sections are `notes`, Operations, `projects`

#### Scenario: A panel dragged up

- **WHEN** the `notes` panel is moved into the top links
- **THEN** nothing changes

### Requirement: The sidebar draws the layout in two parts

The sidebar SHALL draw the top links after `All docs`, in the part that does not scroll, and the sections below in the part that scrolls, in the layout's order. A custom section (`sidebar-section-<id>`) and a section among the top links (`sidebar-top-section-<id>`) are groups titled with the section's title that open and close, open at first. A panel entry shows that panel. A page shows the note's icon and title and opens the note.

#### Scenario: A top section

- **WHEN** the layout has the section `Today` among the top links
- **THEN** the sidebar shows a group `Today` in the part that does not scroll, open, with its links and pages

### Requirement: The Sessions section follows the Agents link

With the flag `enable_sidebar_sessions` on (the default), the sidebar's Sessions section SHALL be shown above the layout's sections only while the `agents` link is somewhere in the layout: in the top links, in a section among them, or in a custom section below.

#### Scenario: Agents link removed

- **WHEN** the `agents` link is removed from the layout
- **THEN** the Sessions section is not shown

#### Scenario: Agents link in a section

- **WHEN** the `agents` link is in the Operations section
- **THEN** the Sessions section is shown

### Requirement: The sidebar's width and open state are kept on the device

The sidebar SHALL be open and 248 px wide until changed, and its open state and width SHALL be kept in the app's device state as `app-sidebar-state:open` and `app-sidebar-state:width`. Its width can be dragged between 248 px and 480 px. A closed sidebar that is shown on hover SHALL float over the page until the pointer moves more than 20 px past its width, unless a menu is open.

#### Scenario: Defaults

- **WHEN** nothing is stored
- **THEN** the sidebar is open and 248 px wide

#### Scenario: Closed and resized

- **WHEN** the sidebar is closed, toggled, and its width set to 260
- **THEN** the stored open state is false, then true, and the stored width is 260

### Requirement: A narrow window closes or floats the sidebar

When the window is resized from wider than 540 px to 540 px or less, the sidebar SHALL be closed. In the web app, not the desktop app, a window resized from wider than 768 px to 768 px or less SHALL make an open sidebar float over a mask (`app-sidebar-float-mask`), a click on the mask SHALL close the sidebar, and hovering no longer shows a closed one; resizing back to 768 px or more ends this. The mobile edition MUST ignore both rules.

#### Scenario: A browser window narrowed to 700 px

- **WHEN** a browser window 1200 px wide with the sidebar open is narrowed to 700 px, and the mask is clicked
- **THEN** the sidebar first floats over the mask and is then closed
