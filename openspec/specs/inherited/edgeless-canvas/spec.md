# edgeless-canvas Specification

## Purpose
The whiteboard ("Edgeless"): a second way to view and edit a note, as an endless canvas of shapes, connectors, pen strokes, text, frames, mind maps and note cards. The canvas itself is inherited from the upstream editor and is specified coarsely. What this project changed is how it is offered: it is a built-in plugin that is off by default, and while it is off no part of the app offers the canvas. Plugins in general are specified in `apps/plugin-platform`.

## Requirements

### Requirement: The canvas is a built-in plugin that is off by default

At app start the app SHALL register a built-in plugin with id `com.notesgraph.edgeless`, name `Edgeless` and the single permission `docModes`, disabled unless the person turned it on before. The choice made with the plugin's switch in Settings SHALL be kept in the app's global state under `plugin:builtin-enabled:com.notesgraph.edgeless` (in a browser, the localStorage item `global-state:` plus that key) and SHALL be applied again at the next start.

#### Scenario: a first start

- **WHEN** the app starts with nothing stored under `plugin:builtin-enabled:com.notesgraph.edgeless`
- **THEN** the Edgeless plugin is listed as a built-in plugin with status `disabled` and the only document mode is `page`

#### Scenario: the choice was stored

- **WHEN** the app starts with `true` stored under `plugin:builtin-enabled:com.notesgraph.edgeless`
- **THEN** the plugin is activated and the `edgeless` mode is available

### Requirement: Turning the plugin on adds the edgeless document mode

When the plugin is activated the app SHALL register a document mode with id `edgeless`, listed after `page`, that can be used for new notes. When the plugin is turned off the mode SHALL be removed again, and every surface that lists modes SHALL follow without a restart.

#### Scenario: the plugin is turned on

- **WHEN** the Edgeless plugin's switch is turned on
- **THEN** the document modes are `page` then `edgeless`, and the note header shows the page and canvas switch

#### Scenario: the plugin is turned off

- **WHEN** the Edgeless plugin's switch is turned off
- **THEN** the only document mode is `page` and the switch is no longer shown

### Requirement: Nothing offers the canvas while the plugin is off

While the `edgeless` mode is not registered the app SHALL NOT show: the page and canvas switch in a note's header, the "New Edgeless" entries of the new-note menus and of the command list, the create-as-edgeless item of quick search, the "Edgeless" choice on an empty note, the option to make edgeless a note's default mode, the "Convert to edgeless" command, or the primary-mode and edgeless-theme rows of a note's properties.

#### Scenario: the new-note menu

- **WHEN** the new-note menu of the All docs page is opened while the plugin is off
- **THEN** it has no "New Edgeless" item

#### Scenario: a note's properties

- **WHEN** a note's properties are shown while only the `page` mode is registered
- **THEN** the primary-mode and edgeless-theme properties are not shown

### Requirement: A note saved in canvas mode opens as a page while the plugin is off

When a note is opened in a mode that is not registered, the app SHALL show it in page mode with the page editor. The note's canvas content SHALL be kept.

#### Scenario: a canvas note with the plugin off

- **WHEN** a note whose mode is `edgeless` is opened while the plugin is off
- **THEN** the page editor is shown for it

### Requirement: The mode switch changes a note between page and canvas

With two modes registered, the note header SHALL show one button per mode (`switch-page-mode-button`, `switch-edgeless-mode-button`), and Alt+S SHALL switch the note in the active view to the next mode. A note in the trash SHALL show only its current mode and SHALL NOT be switched.

#### Scenario: switching with the key

- **WHEN** Alt+S is pressed on a note shown in page mode with the plugin on
- **THEN** the note is shown in canvas mode

#### Scenario: a note in the trash

- **WHEN** a trashed note is open in page mode
- **THEN** the switch shows only the page button and Alt+S does nothing

### Requirement: The canvas has tools chosen from a toolbar or by key

The canvas toolbar SHALL offer tools for selecting, panning, shapes, connectors, pen and highlighter, eraser, text, note cards, frames, mind maps, links and templates. With nothing being edited, these keys SHALL choose a tool: `V` select, `T` text, `S` shape, `C` connector, `H` pan, `N` note, `P` pen, Shift+`P` highlighter, `E` eraser, and `F` frame when nothing is selected. With the shape tool active, `S` SHALL move to the next shape and Shift+`S` to the previous one.

#### Scenario: F with a selection

- **WHEN** `F` is pressed while elements are selected and none is being edited
- **THEN** a frame is made around the selected elements and the view fits it

#### Scenario: tool keys

- **WHEN** `s`, `p`, `h` and `c` are pressed in turn on the canvas
- **THEN** the shape, pen, pan and connector tools become active in turn

#### Scenario: cycling shapes

- **WHEN** `s` is pressed repeatedly with the shape tool active, starting from a rectangle
- **THEN** the shape goes ellipse, diamond, triangle, rounded rectangle, rectangle, and round again

#### Scenario: typing in a shape

- **WHEN** Shift+`S` is pressed while text in a shape is being edited
- **THEN** the shape tool's shape does not change

### Requirement: The canvas zooms between 10% and 600%

The canvas SHALL keep its zoom between 10% and 600%. Mod+`=` SHALL zoom in and Mod+`-` SHALL zoom out by 25 percentage points, Alt+`0` SHALL reset to 100%, Alt+`1` SHALL fit the content to the screen, and Alt+`2` SHALL zoom to the selection and show "Zoom to selection". The zoom and position of a canvas SHALL be remembered when the note is switched to page mode and back.

#### Scenario: zooming out and in

- **WHEN** the zoom is reset and zoom out is pressed twice
- **THEN** the zoom reads 75% and then 50%

#### Scenario: zooming in

- **WHEN** the zoom is reset and zoom in is pressed twice
- **THEN** the zoom reads 125% and then 150%

### Requirement: Selected elements move, group and delete with keys

With elements selected and nothing being edited, the arrow keys SHALL move the selection by 1 px and Shift+arrow by 10 px; Backspace or Delete SHALL delete it; Escape SHALL clear the selection. Mod+A SHALL select every element that is not inside a group, leaving out note cards that are shown only in page mode. Mod+G SHALL group two or more selected elements and Shift+Mod+G SHALL ungroup a selected group.

#### Scenario: arrow keys

- **WHEN** a 100 by 100 rectangle at (100, 100) is selected and Right is pressed 10 times, then Up 10 times
- **THEN** the rectangle is at (110, 90)

#### Scenario: arrow keys with Shift

- **WHEN** the same rectangle is selected and, with Shift held, Left is pressed 10 times and Down 10 times
- **THEN** the rectangle is at (0, 200)

### Requirement: A locked element cannot be changed

A locked element SHALL still be selectable by a click, but SHALL NOT be moved, resized, rotated or deleted, and its descendants SHALL NOT be selectable, until it is unlocked. Locking several elements at once SHALL put them in one locked group. A copy of a locked element SHALL be unlocked.

#### Scenario: deleting a locked element

- **WHEN** a locked element is selected and Delete is pressed
- **THEN** the element is still there

#### Scenario: locking several elements

- **WHEN** several elements are selected and locked
- **THEN** they become one locked group, and unlocking the group releases them

### Requirement: Frames can be presented

The canvas SHALL have a presentation mode that shows the frames one at a time in their presentation order, which the person can change, and Escape SHALL leave it.

#### Scenario: leaving the presentation

- **WHEN** Escape is pressed in presentation mode
- **THEN** the canvas returns to normal editing
