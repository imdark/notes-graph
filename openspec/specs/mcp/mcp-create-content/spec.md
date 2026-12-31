# mcp-create-content Specification

## Purpose
The MCP tools that put more than plain text into the notes. `create_diagram`, `create_widget`, `attach_file` and `create_flashcards` each add one kind of block to the end of a note or to a new note. `read_canvas`, `capture_canvas` and `draw_on_canvas` read, picture and draw on a note's canvas (its whiteboard view). `create_plugin` and `list_plugins` save and read plugins an agent writes for the app. The endpoint, the write gate, the secret guard and the "Edited via MCP" stamp are specified in `mcp/mcp-server`; tools that edit a note's text are in `mcp/mcp-write`.

## Requirements

### Requirement: Canvas reading is always offered and the creating tools need the write tools

The workspace MCP server SHALL list `read_canvas` and `capture_canvas` for every caller, and SHALL list `create_diagram`, `create_widget`, `attach_file`, `create_flashcards`, `draw_on_canvas`, `create_plugin` and `list_plugins` only where the MCP write tools are on (see `mcp/mcp-server`).

#### Scenario: write tools are on

- **WHEN** the server runs with `NOTESGRAPH_MCP_WRITE_TOOLS=true` and a client lists the tools
- **THEN** all nine tools are listed

#### Scenario: write tools are off

- **WHEN** a server runs without `NOTESGRAPH_MCP_WRITE_TOOLS=true`, `NODE_ENV=development` or `NOTESGRAPH_ENV=dev`, and a client lists the tools
- **THEN** `read_canvas` and `capture_canvas` are listed and the other seven are not

### Requirement: A block-adding tool writes to a named note or to a new one

`create_diagram`, `create_widget`, `attach_file` and `create_flashcards` SHALL, with `docId`, add their block after everything else in that note. Without `docId` they SHALL create a note titled `title` (line breaks made spaces) and put the block in it. The answer SHALL carry `success: true` and the note's `docId`. Without `docId` and with a blank `title` the call is refused with "Give a title for the new document, or a docId to add <what> to." and nothing is written.

#### Scenario: a widget for an existing note

- **WHEN** `create_widget` is called with `docId: "d1"` and `html: "<button>+1</button>"`
- **THEN** the widget is added to `d1` and the answer's `docId` is `d1`

#### Scenario: a widget with a title and no note

- **WHEN** `create_widget` is called with `title: "Quiz"`, `html: "<p>x</p>"` and no `docId`
- **THEN** a new note is created, the widget is added to it, and the answer's `docId` is the new note's id

#### Scenario: neither a note nor a title

- **WHEN** `create_widget`, `create_diagram`, `attach_file` or `create_flashcards` is called with no `docId` and no `title`
- **THEN** the result is an error and nothing is written

### Requirement: Adding to a note needs the right to edit it, and a new note the right to create one

With `docId`, the four block-adding tools SHALL refuse with "Doc with id <docId> not found." unless the calling user has `Doc.Update` on that note; the message is the same for a note that does not exist. Without `docId`, the calling user MUST have `Workspace.CreateDoc`; without it the call fails with the tool's own failure message and no note is created.

#### Scenario: a note the user cannot edit

- **WHEN** `create_widget`, `create_diagram` or `attach_file` is called with `docId: "nope"`, a note the user cannot edit
- **THEN** the error says the doc was not found and nothing is written

### Requirement: A write that fails is answered with the tool's own message

When writing the note or saving the plugin fails, the tool SHALL answer an error made of its own opening and the reason: "Failed to add diagram: " ("Failed to create diagram: " for a new note), "Failed to add widget: ", "Failed to attach file: ", "Failed to add flashcards: ", "Failed to draw on canvas: ", "Failed to save plugin: " or "Failed to list plugins: ".

#### Scenario: a user who may not create notes

- **WHEN** a user without `Workspace.CreateDoc` calls `create_widget` with `title: "Quiz"` and no `docId`
- **THEN** the error starts "Failed to add widget: " and no note is created

#### Scenario: drawing on a note with no stored content

- **WHEN** `draw_on_canvas` is called for a note the user may edit that has no stored content
- **THEN** the error starts "Failed to draw on canvas: " and nothing is drawn

### Requirement: The block-adding tools stamp the note with the agent's name

Each of the four block-adding tools SHALL leave the "Edited via MCP by <agent>" stamp of `mcp/mcp-server` on the note it writes to, with `AI agent` when `agent` is absent. `create_widget`, `attach_file` and `create_flashcards` stamp the note first (an existing note is rewritten with the stamp, a new one is created holding only the stamp) and then add the block below it. `create_diagram` puts the stamp below the diagram, moving this agent's own stamp there when the note already ends with it.

#### Scenario: a widget added by bot

- **WHEN** note `d1` reads "Intro." and `create_widget` is called on it with `agent: "bot"`
- **THEN** the note is first rewritten as "Intro.", a blank line and a line starting "> Edited via MCP by bot — ", and then the widget is added

#### Scenario: a widget in a new note

- **WHEN** `create_widget` is called with `title: "Quiz"` and no `docId`
- **THEN** the note is created first, holding only the stamp, and the widget is then added to it

#### Scenario: a diagram for a note that ends with the agent's stamp

- **WHEN** a note ends with a line "> Edited via MCP by bot — 2026-01-01 00:00" and `create_diagram` is called on it with `agent: "bot"`
- **THEN** the note holds its text, then the diagram, then one stamp by bot, and "Edited via MCP" appears once

### Requirement: create_diagram accepts only Mermaid source that names a diagram type

`create_diagram` SHALL trim `mermaid` and take off a surrounding ```` ```mermaid ```` fence. It SHALL refuse, writing nothing, empty source, source that still holds a ```` ``` ```` line, and source whose first word, after any `---` front matter and `%%` lines, is not one of: `graph`, `flowchart`, `sequenceDiagram`, `classDiagram`, `stateDiagram`, `stateDiagram-v2`, `erDiagram`, `gantt`, `pie`, `mindmap`, `timeline`, `journey`, `quadrantChart`, `gitGraph`, `xychart-beta`.

#### Scenario: source wrapped in its fence

- **WHEN** `mermaid` is a ```` ```mermaid ```` fence around "sequenceDiagram" and "  A->>B: hi"
- **THEN** the source used is "sequenceDiagram" and "  A->>B: hi", without the fence

#### Scenario: a directive before the diagram type

- **WHEN** `mermaid` starts with a `%%{init: {"theme": "dark"}}%%` line followed by "pie title Pets"
- **THEN** the source is accepted as written

#### Scenario: prose

- **WHEN** `create_diagram` is called with `mermaid: "A goes to B"`
- **THEN** the result is an error that says the source must start with a diagram type and that it starts with "A", and nothing is written

#### Scenario: a fence inside the source

- **WHEN** `mermaid` is "graph TD", a ```` ``` ```` line, then "A-->B"
- **THEN** the result is an error about the fence

#### Scenario: only spaces

- **WHEN** `mermaid` is two spaces
- **THEN** the error is "The Mermaid source is empty."

### Requirement: create_diagram writes the diagram as a mermaid code block

`create_diagram {mermaid, docId?, title?, caption?, agent?}` SHALL write the checked source as a fenced `mermaid` code block, which the app shows as the drawing. A non-blank `caption` SHALL be written as one line of text above it, with its line breaks made spaces. The answer's `message` is "Diagram added to the end of the document" or `Diagram created in new document "<title>"`.

#### Scenario: a flowchart with a caption

- **WHEN** `create_diagram` is called on a note reading "Intro paragraph." with a flowchart "A --> B" and `caption: "The flow"`
- **THEN** the note reads "Intro paragraph.", then "The flow", then the `mermaid` code block holding "flowchart TD" and "  A --> B"

#### Scenario: a pie chart in a new note

- **WHEN** `create_diagram` is called with `title: "Pets"` and a pie chart and no `docId`
- **THEN** a note is created whose content starts with the `mermaid` code block

### Requirement: create_widget adds an HTML page as a live widget

`create_widget {html, docId?, title?, caption?, agent?}` SHALL add an HTML embed block holding `html` as given, with `caption` (line breaks made spaces, trimmed; none when blank). `html` MUST be 1 to 100,000 characters. The answer's `message` is "Widget added to the end of the document" or "Widget created in a new document".

#### Scenario: a counter with a caption

- **WHEN** `create_widget` is called with `html: "<button>+1</button>"` and `caption: "Counter\n"`
- **THEN** the block holds that HTML and the caption "Counter"

### Requirement: attach_file takes the key of a file already stored in the workspace

`attach_file {key, docId?, title?, name?, caption?, embed?, agent?}` SHALL look `key` up in the workspace's blob storage and SHALL refuse with "No file with key <key> in this workspace: upload it with setBlob first." when there is no such blob, it is deleted, or its upload is not complete. The tool takes no file bytes. The refusal comes before the note is looked at, and nothing is written.

#### Scenario: a missing, pending or deleted file

- **WHEN** `attach_file` is called with a key that is not stored, one whose upload status is `pending`, or one that is deleted
- **THEN** each call is an error and nothing is written

### Requirement: attach_file adds the stored file as an attachment block

`attach_file` SHALL add an attachment block with the blob's key, its stored size and type (`application/octet-stream` when none is stored), the shown name (`name` with line breaks made spaces, or the key when `name` is absent or blank) and the caption (line breaks made spaces, trimmed; none when blank). The answer adds `type` and `size`, and its `message` is "File added to the end of the document" or "File added in a new document".

#### Scenario: a stored video

- **WHEN** blob `run.mp4` is a completed `video/mp4` of 38458428 bytes and `attach_file` is called with that key, `docId: "d1"` and `caption: "Side camera\n"`
- **THEN** the attachment has name `run.mp4`, that size, type `video/mp4`, `embed: true` and caption "Side camera", and the answer's `type` is `video/mp4`

### Requirement: An attached file plays in the note when it can

The attachment SHALL be shown as a player or viewer when `embed` is true, and as a file card when `embed` is false. When `embed` is not given, it SHALL be a player or viewer for a `video/*` or `audio/*` type, a `model/gltf*` type, or a shown name ending `.glb` or `.gltf` in any case, and a file card otherwise.

#### Scenario: a PDF

- **WHEN** a completed `application/pdf` blob is attached with `name: "Plan.pdf"`, and again with no name and `embed: true`
- **THEN** the first is a file card named `Plan.pdf` and the second is embedded and named by its key

#### Scenario: glTF models

- **WHEN** an `application/octet-stream` blob is attached as `Box.glb`, a blob with key `scene.gltf` is attached with no name, a `model/gltf-binary` blob is attached, `BOX.GLB` is attached with `embed: false`, the octet-stream blob is attached with no name, and a `model/stl` blob is attached as `part.stl`
- **THEN** the first three are embedded and the last three are not

### Requirement: create_flashcards adds each card as a collapsed list item

`create_flashcards {cards, docId?, title?, agent?}` SHALL add, for each card, a collapsed bulleted list item holding the question, with the answer as a paragraph inside it. `cards` MUST hold 1 to 200 cards whose `question` and `answer` are not blank; line breaks inside either become one space. The answer adds `cards`, the number added, and its `message` is "Flashcards added to the end of the document" or "Flashcards created in a new document".

#### Scenario: two cards for an existing note

- **WHEN** `create_flashcards` is called on `d1` with the cards "Capital of\nFrance?" / "Paris" and "2 + 2?" / "4"
- **THEN** two cards are added, the first with the question "Capital of France?", and the answer has `cards: 2`

#### Scenario: a card with a blank answer

- **WHEN** `create_flashcards` is called with `title: "Deck"` and a card whose answer is a single space
- **THEN** the result is an error and nothing is written

### Requirement: Text that looks like a credential is refused before anything is written

Before any lookup or write, the tools SHALL pass these arguments through the secret guard of `mcp/mcp-server` and refuse with its message when one looks like a credential: `create_widget` its `html`, `caption`, `title` and `agent`; `attach_file` its `caption`, `title`, `agent` and `name`; `create_flashcards` its `title`, `agent` and every question and answer; `draw_on_canvas` the `text` of its items; `create_plugin` its `code`, `name` and `description`.

#### Scenario: a widget whose script holds an API key

- **WHEN** `create_widget` is called with `html` holding a script with what looks like an `sk-ant-` API key
- **THEN** the result is an error and nothing is written

#### Scenario: plugin code that holds an API key

- **WHEN** `create_plugin` is called with `code` that holds what looks like an `sk-ant-` API key
- **THEN** the result is an error and no plugin is saved

### Requirement: read_canvas lists what is on a note's canvas, back to front

`read_canvas {docId, region?}` SHALL answer `{docId, hasCanvas, count, items}`, with `region` echoed when one was given. `items` are the canvas elements (strokes, shapes, text, connectors and others) and the blocks placed on the canvas (notes, images, frames), ordered back to front. `hasCanvas` is false for a note that has no canvas surface. With `region` (`x`, `y`, and positive `w` and `h`, in canvas coordinates) only items whose box touches it are listed.

#### Scenario: a shape drawn in front of a note

- **WHEN** a canvas holds a note block at the back and an ellipse with the text "Idea" in front of it
- **THEN** the items are the note, then the shape

#### Scenario: a region around one shape

- **WHEN** a shape was drawn at x 600, y 0, 50 wide and 50 high, and `read_canvas` is called with `region: {x: 590, y: -10, w: 100, h: 100}`
- **THEN** `count` is 1 and the one item is that shape

### Requirement: read_canvas describes each item by its box and text, not its ink

Each item SHALL have `id`, `type` (the element type, or the block's flavour without the `notesgraph:` prefix), `kind` (`element` or `block`), and `x`, `y`, `w`, `h` rounded to one decimal, plus `text`, `shapeType`, `color`, `fill`, `strokeWidth`, `fontSize`, `source` and `target` where the item has them. A stroke SHALL give `pointCount` in place of its points. A block's `text` is its own and its descendants' text, cut at 400 characters.

#### Scenario: an ellipse and a note block

- **WHEN** a canvas holds an ellipse at 100, 100 of 200 by 80 with the text "Idea" and stroke colour `#000`, and a note block holding the paragraph "Hello canvas"
- **THEN** the shape reads `type: "shape"`, `kind: "element"`, `shapeType: "ellipse"`, that box, `text: "Idea"` and `color: "#000"`, and the note reads `type: "note"`, `kind: "block"` and `text: "Hello canvas"`

### Requirement: capture_canvas returns a picture of the canvas with a caption

`capture_canvas {docId, region?, maxSize?}` SHALL return a JSON caption `{docId, region, width, height, items, format}` and then the picture: a PNG image, or the SVG as text with `format: "svg"` when the server cannot rasterise. The picture is drawn from the stored canvas on a white background: strokes, shapes, text and connectors as stored, blocks placed on the canvas as boxes with their text (an image as "[image]"), groups and mind maps not at all.

#### Scenario: a canvas with three items

- **WHEN** `capture_canvas` is called for a note whose canvas holds three items
- **THEN** the caption has `items: 3`, and the second part is a PNG image or text starting `<svg`

### Requirement: capture_canvas shows a region or the whole canvas, never larger than 1:1

With `region`, the picture SHALL show exactly that region and only the items that touch it. Without, it SHALL show the box around every item with 40 units of margin, or 800 by 600 from the origin when the canvas is empty. `maxSize` is the picture's longest side in pixels, a whole number from 100 to 4000 with default 1600; the canvas is scaled down to fit it and never scaled up.

#### Scenario: a region that leaves a shape out

- **WHEN** a canvas has an ellipse near the top and a note block lower down, and the region is `{x: 0, y: 380, w: 600, h: 200}`
- **THEN** the picture holds the note's text and no ellipse, and the caption's `region` is that region

#### Scenario: a region wider than maxSize

- **WHEN** the region is 4000 by 2000 and `maxSize` is 1000
- **THEN** the picture is 1000 pixels wide

### Requirement: Reading a canvas needs the right to read the note

`read_canvas` and `capture_canvas` SHALL refuse with "Doc with id <docId> not found." unless the calling user has `Doc.Read` on the note, and also when the note has no stored content.

#### Scenario: an unknown note

- **WHEN** `read_canvas` is called with `docId: "nope"`
- **THEN** the error says the doc was not found

### Requirement: draw_on_canvas adds items on top of what is there

`draw_on_canvas {docId, items, agent?}` SHALL add 1 to 200 items to the note's canvas, each in front of everything already there and in the order given, without moving or removing anything, and SHALL answer `{success: true, docId, ids}` with the new elements' ids in that order. The calling user MUST have `Doc.Update` on the note; otherwise the call is refused with "Doc with id <docId> not found."

#### Scenario: four items on a canvas that has two

- **WHEN** a stroke, a shape, a text and a connector are drawn on a canvas holding two items
- **THEN** the canvas holds six items, and the last four, back to front, are the new ones in the order given

### Requirement: draw_on_canvas draws strokes, shapes, text and connectors

An item's `type` MUST be `stroke` (2 to 5000 `points` of `[x, y]` or `[x, y, pressure]`; `width` up to 100, default 4), `shape` (`rect` by default, or `ellipse`, `diamond`, `triangle`; `x`, `y`, positive `w` and `h`; optional `text` and `fill`, unfilled by default), `text` (`x`, `y`, non-empty `text`; `fontSize` up to 400, default 24) or `connector` (`from`, `to`). `color` defaults to `#1e1e1e`. An item outside these limits is refused as invalid arguments and nothing is drawn.

#### Scenario: a stroke through two points

- **WHEN** a stroke is drawn through `[10, 20]` and `[30, 60]` with `width: 4` and `color: "#d14"`
- **THEN** the canvas has a brush element at x 8, y 18, 24 wide and 44 high, in `#d14`, whose points read back as `[10, 20]` and `[30, 60]`

#### Scenario: a stroke with one point

- **WHEN** `draw_on_canvas` is called with a stroke whose `points` is `[[0, 0]]`
- **THEN** the result is an error

### Requirement: A connector's ends are points, existing elements or items drawn earlier in the call

Each end of a `connector` SHALL be an `[x, y]` point, the id of an item already on the canvas, or the `key` given to an item earlier in the same call. The connector is a straight line with an arrowhead at its `to` end, attached to the items it names. An end that is none of these SHALL be refused with `Connector end "<end>" is not an element on this canvas or a key drawn earlier in this call.` and nothing from the call is drawn.

#### Scenario: from an existing shape to a new one

- **WHEN** a call draws a shape with `key: "box"` and then a connector with `from: "s1"` (a shape already there) and `to: "box"`
- **THEN** the connector's source is `s1` and its target is the new shape's id

#### Scenario: an unknown end

- **WHEN** a connector is drawn with `from: "nope"` and `to: [0, 0]`
- **THEN** the call is refused, saying the end is not an element on the canvas

### Requirement: draw_on_canvas refuses a note that has no canvas

`draw_on_canvas` SHALL refuse a note that has no canvas surface with "This document has no canvas (no surface block); open it in edgeless mode once in the app, then try again." and draw nothing.

#### Scenario: a note never opened as a canvas

- **WHEN** a text item is drawn on a note that has no surface block
- **THEN** the call is refused with the "no canvas" message

### Requirement: create_plugin saves a plugin's code for the workspace and versions it

`create_plugin {id, name, code, description?, permissions?, agent?}` SHALL save the plugin for the workspace under `id`. The first save is version `1.0.0`; saving the same `id` again replaces the code and raises the patch number. It SHALL answer `{success: true, id, version, message}`. Saving does not install the plugin: installing and loading it are specified in `apps/plugin-platform`.

#### Scenario: a plugin saved twice

- **WHEN** `create_plugin` is called with `id: "agent.hello"` and then again with the same id
- **THEN** the first answer has `version: "1.0.0"` and a `message` starting "Plugin saved.", and the second has `version: "1.0.1"` and a `message` starting "Plugin updated."

### Requirement: create_plugin checks the plugin's id, name and permissions

`id` MUST be reverse-DNS in lower case: two or more dot-separated parts of letters, digits and hyphens, each starting with a letter or digit, at most 100 characters in all. `name` MUST be 1 to 100 characters and `description` at most 500; line breaks in either are stored as spaces. `permissions` MUST come from `docs`, `workspace`, `ui`, `hooks`, `commands`, `storage`, `net`, `agents`, and is stored without repeats. A call outside these is refused and saves nothing.

#### Scenario: an id with no dot

- **WHEN** `create_plugin` is called with `id: "hello"`
- **THEN** the result is an error and nothing is saved

#### Scenario: a permission agents may not ask for

- **WHEN** `create_plugin` is called with `permissions: ["native"]`
- **THEN** the result is an error and nothing is saved

#### Scenario: a permission named twice

- **WHEN** `create_plugin` is called with `permissions: ["ui", "ui"]`
- **THEN** the plugin is saved with the permissions `["ui"]`

### Requirement: Plugin code must be a module with a default export

`code` MUST be 1 to 200,000 characters. `create_plugin` SHALL refuse code that does not hold the words `export default` with "The code needs a default export: `export default { activate(ctx) { ... } }`." and save nothing. The code is not parsed or run by the server.

#### Scenario: code with no default export

- **WHEN** `create_plugin` is called with `code: "alert(1)"`
- **THEN** the error mentions the default export and nothing is saved

### Requirement: Only a user who may change workspace settings can save a plugin

`create_plugin` SHALL refuse with "Only a workspace owner or admin can add plugins to this workspace." unless the calling user has `Workspace.Settings.Update`, and save nothing.

#### Scenario: a member who is not an admin

- **WHEN** a user without `Workspace.Settings.Update` calls `create_plugin`
- **THEN** the error says only an owner or admin can add plugins, and nothing is saved

### Requirement: list_plugins lists the workspace's agent-made plugins and returns one with its code

`list_plugins {id?}` SHALL, without `id`, answer `{plugins}` with each of the workspace's agent-made plugins as `manifest`, `agent` and `updatedAt` and no code, the most recently saved first. With `id` it SHALL answer that plugin's `manifest`, `agent`, `updatedAt` and `code`, or refuse with "No plugin with id <id>." The `manifest` holds the plugin's `id`, `name`, `version` and `permissions`; `agent` is the name given when it was last saved.

#### Scenario: one saved plugin

- **WHEN** plugin `agent.hello` is saved and `list_plugins` is called with no arguments, then with `id: "agent.hello"`, then with `id: "agent.nope"`
- **THEN** the first answer lists one plugin without `code`, the second has its code, and the third is an error
