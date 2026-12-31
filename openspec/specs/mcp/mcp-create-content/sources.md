# mcp-create-content: sources

## Code

- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: the nine tools, `mermaidSource` (the diagram check), `appendTarget` (the note a block-adding tool writes to), the limits (`MAX_WIDGET_HTML`, `MAX_FLASHCARDS`, `MAX_PLUGIN_CODE`, `AGENT_PLUGIN_PERMISSIONS`, `AGENT_PLUGIN_ID_RE`) and the write gate.
- `packages/backend/server/src/plugins/copilot/mcp/canvas.ts`: reading the canvas (`readCanvas`, `describeItem`, `intersects`), the picture (`canvasSvg`, `svgToPng`) and drawing (`drawOnCanvas`, `CanvasError`).
- `packages/backend/server/src/core/doc/writer.ts`: `appendHtmlEmbed`, `appendAttachment`, `appendFlashcards`, `editDoc`, `createDoc` and `updateDoc`, which the tools write through.
- `packages/backend/server/src/core/doc/blocksuite-headless.ts`: the blocks as stored: `appendEmbedHtmlBlock`, `appendAttachmentBlock`, `appendFlashcards` and `appendToNote`.
- `packages/backend/server/src/plugins/copilot/mcp/attribution.ts`: the "Edited via MCP" stamp and `stampPrefix`, which `create_diagram` uses to move the agent's own stamp.
- `packages/backend/server/src/plugins/copilot/mcp/secret-guard.ts`: `guardSecrets`.
- `packages/backend/server/src/models/agent-plugin.ts`: how a plugin is saved and listed (newest change first), its version (`nextPatchVersion`) and its manifest.

## Tests

- `packages/backend/server/src/__tests__/copilot/mermaid-source.spec.ts`: `create_diagram` on an existing and a new note, the stamp moved below the diagram, and the source check.
- `packages/backend/server/src/__tests__/copilot/mcp-widget.spec.ts`: `create_widget` and `create_flashcards`: the stamp, a new note, unknown notes, secrets, flattened cards, blank cards.
- `packages/backend/server/src/__tests__/copilot/mcp-attach.spec.ts`: `attach_file`: a video, file cards, glTF models, a new note, keys that are not stored live files, a note that cannot be written.
- `packages/backend/server/src/__tests__/copilot/mcp-canvas.spec.ts`: reading, picturing and drawing on a canvas, both the helpers and the three tools.
- `packages/backend/server/src/__tests__/copilot/mcp-plugin.spec.ts`: `create_plugin` (versions, refusals, the admin check) and `list_plugins`.
- `packages/backend/server/src/core/doc/__tests__/blocksuite-headless.spec.ts`: the stored blocks: the HTML embed, the attachment with and without a caption, and a flashcard as a collapsed list item with the answer inside.

## Related specs

- `mcp/mcp-server`: the endpoint, the write gate, the secret guard, the "Edited via MCP" stamp and its run links, the write-target check, and the refusal of unknown and invalid arguments.
- `mcp/mcp-write`: `create_document`, `update_document` and the other tools that write a note's text, including images as `blob://` links.
- `apps/plugin-platform`: how an agent-made plugin is listed in the app, installed, served and loaded, and what each permission gives it.
- `inherited/edgeless-canvas`: the canvas in the app.
- `inherited/blob-storage-and-quota`: uploading a file (`setBlob`) and the blob's status, size and type that `attach_file` reads.
- `inherited/block-editor`: how the app shows a mermaid code block, an HTML embed, an attachment and a collapsed list item.

## Requirements with no test

- Canvas reading is always offered and the creating tools need the write tools: every test turns the write tools on.
- Adding to a note needs the right to edit it, and a new note the right to create one: the `Workspace.CreateDoc` failure. Unknown notes are tested for the widget, the diagram and the file, not for flashcards.
- A write that fails is answered with the tool's own message.
- The block-adding tools stamp the note with the agent's name: `attach_file` is tested only for writing the note before the attachment, not for the stamp's text; the `AI agent` default is not tested here.
- create_diagram writes the diagram as a mermaid code block: the answer's `message`.
- create_widget adds an HTML page as a live widget: the 100,000 character limit and the answer's `message`.
- attach_file adds the stored file as an attachment block: the answer's `size` and `message`, and a blank `name`.
- create_flashcards adds each card as a collapsed list item: the 200 card limit and the answer's `message`. The stored block is tested on the helper.
- Text that looks like a credential is refused before anything is written: tested for `create_widget` and `create_plugin` only.
- read_canvas describes each item by its box and text, not its ink: `pointCount`, the rounding and the 400 character cut.
- capture_canvas returns a picture of the canvas with a caption: how blocks, images, groups and mind maps are drawn.
- capture_canvas shows a region or the whole canvas, never larger than 1:1: the 40 unit margin, the empty canvas and the bounds of `maxSize`.
- Reading a canvas needs the right to read the note: tested for `read_canvas` only.
- draw_on_canvas adds items on top of what is there: the 200 item limit and the `Doc.Update` refusal.
- draw_on_canvas draws strokes, shapes, text and connectors: the defaults and upper limits; only the one-point stroke is tested as refused.
- A connector's ends are points, existing elements or items drawn earlier in the call: tested on the helper, not through the tool; an `[x, y]` end is tested only beside an unknown one.
- draw_on_canvas refuses a note that has no canvas: tested on the helper, not through the tool.
- create_plugin checks the plugin's id, name and permissions: the length limits of `id`, `name` and `description`, and line breaks made spaces.
- Plugin code must be a module with a default export: the 200,000 character limit.
- list_plugins lists the workspace's agent-made plugins and returns one with its code: the order and the manifest's fields (the test stubs the model).

## Open questions

- `draw_on_canvas` accepts `agent` and ignores it: a drawing leaves no "Edited via MCP" stamp and nothing in the note says an agent drew it. Should a drawing be attributed?
- `create_widget`, `attach_file` and `create_flashcards` stamp the note before adding the block, so the new block ends up below the stamp, while `create_diagram` keeps the stamp last. If adding the block then fails, the note is left stamped (or, for a new note, created) with nothing added. Which order is wanted, and should the stamp be undone on failure?
- `list_plugins` only reads, yet it is listed only where the write tools are on. Should it be listed with the read tools?
- The `create_diagram` description names ten diagram types, the check accepts fifteen first words, and its error message lists the first twelve. Which list is the intended one?
- `capture_canvas` loads the rasteriser `@resvg/resvg-js` if it is installed, and the server does not depend on it directly. Which deployments return PNG and which SVG?
