# on-device-ai Specification

## Purpose

AI that runs in the browser instead of on the server: a small chat model on WebGPU that answers the chat and the inline AI actions, an index of the workspace's notes kept in the browser for retrieval, related notes and near-duplicate scoring, and experimental image generation, image captioning and a Go board reader. Nothing in this capability sends note text to the server.

## Requirements

### Requirement: AI backend choice

The app SHALL keep one AI backend choice per browser profile, `cloud` or `local`, under the global-state key `ai-local:backend`, and MUST treat a missing value as `cloud`. The "On-device AI" settings section changes it with the switch "Run AI on this device", which MUST be disabled while the browser reports no usable WebGPU adapter. The rows for the local model, the document index, the image model, image understanding and the Go board reader show only while the backend is `local`.

#### Scenario: Nothing was chosen yet

- **WHEN** the key `ai-local:backend` holds no value
- **THEN** the backend is `cloud`

#### Scenario: A browser without WebGPU

- **WHEN** the settings section opens in a browser that has no `navigator.gpu`
- **THEN** the switch is disabled and the WebGPU row reads "WebGPU is not supported here"

#### Scenario: Backend is cloud

- **WHEN** the settings section shows with the backend set to `cloud`
- **THEN** it has no "Local model" or "Document index" row

### Requirement: Local backend answers without the server

While the backend is `local`, chat and inline AI actions SHALL be answered by the model in the browser, and MUST NOT call the server's chat GraphQL operations or event streams. Chat sessions then live in memory only: the lists of past sessions and histories are empty, and updating a session returns its id without a request. A page chat handed to a device is the one exception and is specified with the cloud chat.

#### Scenario: Binding a session to a note

- **WHEN** the local backend is asked to update session `s1` with a doc id
- **THEN** it answers `s1` and no GraphQL request is made

### Requirement: Chat model download and unload

The local chat model SHALL be `Llama-3.2-1B-Instruct-q4f16_1-MLC` (about 0.9 GB on first download), loaded through WebLLM with a context window of 8,192 tokens. Loading reports `loading` with a progress fraction and text, then `ready`, or `error` with the reason. Only one load runs at a time, loading a different model unloads the previous one first, and unloading returns the status to `idle`.

#### Scenario: Download from settings

- **WHEN** the backend is `local` and the user presses Download on the "Local model" row
- **THEN** the row shows "Downloading… N% — <text>" and then "Ready (Llama-3.2-1B-Instruct-q4f16_1-MLC)"

#### Scenario: Unload

- **WHEN** the user presses Unload while the model is ready
- **THEN** the status is `idle` and the row offers the download again

### Requirement: Instructions per AI action

The local backend SHALL give the model its own instruction for each named action (among them Summary, Translate to, Change tone to, Improve writing for it, Fix spelling for it, Make it longer, Make it shorter, Continue writing, Explain this, Explain this code, Explain this image, Write outline, Generate to-do list), and MUST fall back to its general assistant instruction for a name it does not know. Text and number parameters of the request are put before the message as `(key: value, …)`.

#### Scenario: Translate with a language

- **WHEN** the "Translate to" action runs with the parameter `language: French` on the text "Hello"
- **THEN** the model's user turn is "(language: French)" followed by "Hello" on the next line

#### Scenario: An unknown action name

- **WHEN** a session is created for a prompt name that has no on-device instruction
- **THEN** the general assistant instruction is used

### Requirement: The open note is the chat's context

When a page chat message names the note it sits beside, the local backend SHALL put that note in the newest user turn sent to the model: `I am looking at my note "<title or Untitled>".`, then its markdown cut at 6,000 characters with the mark "[the rest of the note is cut]", a `---` line and the question. It MUST NOT send the note's id as text or search the notes index for that turn, and the kept history holds only the question. A note that cannot be read falls back to the index search.

#### Scenario: Summarise this page

- **WHEN** the user asks "summarise this page" beside a note titled "RTX 5090 desktop deal research" whose text is "A prebuilt is the way under $6,000."
- **THEN** the model's last user turn contains the quoted title and the text, ends with "summarise this page", and contains neither "currentDocId" nor the note's id

#### Scenario: A second question

- **WHEN** the user then asks "and the cheapest?" in the same session
- **THEN** the first user turn in what the model receives is exactly "summarise this page"

#### Scenario: The note cannot be read

- **WHEN** reading the open note gives nothing and the notes index holds chunks
- **THEN** the turn is built from the index excerpts instead

### Requirement: Chat uses the notes index

On the workspace chat page and in the page chat, when a turn has no readable open note and the browser's notes index holds at least one chunk, the local backend SHALL search the index with the user's message, take the 5 best chunks, and send the model "Use these excerpts from my notes if relevant:", the chunks numbered `[1]`, `[2]`…, a `---` line and the question. With an empty index, no match or a failed search, the question is sent as it is. Inline AI actions MUST NOT search the index.

#### Scenario: A question on the chat page

- **WHEN** the user asks a question on the workspace chat page with indexed notes
- **THEN** the turn the model receives starts with "Use these excerpts from my notes if relevant:" and ends with the question

#### Scenario: An inline action

- **WHEN** "Summary" runs on selected text with the local backend and indexed notes
- **THEN** the model receives the selected text with no excerpts

### Requirement: Images in a local chat message

The local chat model takes text only. For images sent in the page chat or an inline action, the local backend SHALL caption each image in the browser with `Xenova/vit-gpt2-image-captioning` (about 250 MB) and add "Image description: <captions>" to the message. When captioning fails or gives nothing, and always on the workspace chat page, which has no caption model, it MUST add a note telling the model that on-device AI cannot analyze images and that this needs Cloud AI, so the reply says so.

#### Scenario: Explain this image with captioning

- **WHEN** "Explain this image" runs on one image and the caption model returns a caption
- **THEN** the message sent to the model ends with "Image description: " and that caption

#### Scenario: Captioning fails

- **WHEN** the caption model throws
- **THEN** the message carries the note that image understanding needs Cloud AI (Settings → AI)

#### Scenario: An image on the workspace chat page

- **WHEN** a message with an image is sent on the workspace chat page with the local backend
- **THEN** no caption is made and the message carries the same note

### Requirement: Fitting a conversation to the context window

Before each reply the local backend SHALL fit the conversation to 8,192 tokens less 1,024 kept for the reply, counting 3 characters per token. It MUST drop the turns between the opening (system text and first message) and the newest turn, oldest first, then cut the middle of the longest message with the mark "[… cut to fit the on-device model …]", and cut the system text last. The messages it was given are not changed.

#### Scenario: Middle turns are dropped first

- **WHEN** a six-message conversation is fitted to 130 characters at 1 character per token
- **THEN** the result is the system text, the first message, the last reply and "question?", with the two middle turns gone

#### Scenario: One record is too long

- **WHEN** a message "START …5,000 characters… END" is fitted to 1,000 characters
- **THEN** it still starts with "START", ends with "END" and contains "cut to fit", and the question after it is whole

### Requirement: One retry when the model reports a full context window

When the model refuses a prompt with an error saying the prompt tokens exceed the context window, and no text was produced yet, the local backend SHALL retry once with the conversation fitted at 2 characters per token. Any other error, or the same error after text was produced, MUST end the reply as a failure.

#### Scenario: WebLLM's context error

- **WHEN** the model fails with "Prompt tokens exceed context window size: number of prompt tokens: 4625; context window size: 4096" before any text
- **THEN** the turn is sent once more, fitted more tightly

### Requirement: A failed local reply is an error with status 500

When the local model fails while answering, the chat SHALL receive an error carrying status 500 and the failure's message ("AI error" when the failure has none), in the same shape the server's stream uses, so the chat shows it like a server failure. Asking for a reply while no model is loaded and loading fails MUST surface that failure the same way.

#### Scenario: The model throws

- **WHEN** the model throws "out of memory" during a reply
- **THEN** the chat receives an error whose data is `{"status": 500, "message": "out of memory"}`

### Requirement: Added context is accepted but not read

With the local backend, a note or a file added to a chat as context SHALL be accepted and listed back with status `finished` at once, and the embedding status SHALL report 0 of 0. The local model does not receive that added context.

#### Scenario: A note added as context

- **WHEN** a note is added as context to a local chat and the context is listed
- **THEN** the note is listed with status `finished`

#### Scenario: A file added as context

- **WHEN** a file is added as context to a local chat
- **THEN** the answer has status `finished` at once, with no upload

### Requirement: Notes index kept in the browser

The notes index SHALL live in the browser database `notesgraph-ai-vec:<workspaceId>` with the stores `chunks` and `docMeta`. Each note is embedded as its markdown, with "# <title>" in front when it has a title, in chunks of at most 1,000 characters overlapping by 150, with `Xenova/all-MiniLM-L6-v2` (384 numbers per chunk, about 30 MB). A note in the trash or with no content MUST be removed from the index.

#### Scenario: A long note

- **WHEN** a note of 2,500 characters is indexed
- **THEN** it is stored as several chunks of at most 1,000 characters, each sharing 150 characters with the one before

#### Scenario: A note moved to the trash

- **WHEN** the index runs after a note was moved to the trash
- **THEN** that note's chunks are gone from `chunks` and its row from `docMeta`

### Requirement: A note is re-embedded only when it changed

The index SHALL keep, per note, the version it was embedded at (the note's updated date, else its created date) and the embedding model. A note MUST be skipped when both match, and embedded again when either differs. Notes that no longer exist are pruned at the end of a full run.

#### Scenario: Version and model

- **WHEN** a note was embedded at version 7 with model-a
- **THEN** it is up to date for version 7 and model-a, and not for version 8, for model-b, or for a note never embedded

### Requirement: When the index runs

The index SHALL run when the user presses Index or Re-index on the "Document index" settings row, and by itself 4 seconds after the workspace's list of notes changes or the embedding model finishes loading, but only while that model is loaded in this tab. Only one run happens at a time, and a note that fails to embed MUST NOT stop the run. The row shows "Indexing… done/total docs", then "Indexed N docs (M chunks)", or "Error: <reason>".

#### Scenario: The model was never loaded

- **WHEN** a note is created in a tab where the embedding model was not loaded
- **THEN** no indexing starts and nothing is downloaded

#### Scenario: A manual run

- **WHEN** the user presses Index
- **THEN** the row counts docs up and ends with "Indexed N docs (M chunks) — semantic search and doc-aware chat are enabled."

#### Scenario: The model becomes ready

- **WHEN** the embedding model finishes loading in a tab
- **THEN** an index run starts 4 seconds later without a press

### Requirement: Index search compares only like vectors

A search of the index SHALL score every stored chunk against the query by dot product and return the best ones, 5 unless asked otherwise. A chunk whose vector has a different length from the query's MUST be left out, and comparing two vectors of different lengths directly MUST fail with "Can't compare vectors of different lengths (<a> and <b>)".

#### Scenario: A chunk left by another model

- **WHEN** the index holds a chunk with vector [0.6, 0.8] and one with [1, 0, 0], and the query is [1, 0]
- **THEN** only the note of the first chunk is returned

#### Scenario: Unequal lengths

- **WHEN** vectors of lengths 2 and 3 are compared
- **THEN** it fails with a message containing "2 and 3"

### Requirement: Related notes tab

While the backend is `local`, a note's sidebar SHALL offer a "Related notes" tab listing up to 8 other notes, each scored by its best-matching chunk against the open note's chunks, best first, with a Refresh button. An open note that is not in the index yet is compared using its first 4 chunks embedded on the spot. With nothing to show it reads "No related notes found. Make sure your documents are indexed in Settings → On-device AI → Document index."

#### Scenario: Backend is cloud

- **WHEN** the backend is `cloud`
- **THEN** the note's sidebar has no "Related notes" tab

#### Scenario: Nothing indexed

- **WHEN** the tab opens and the index is empty
- **THEN** the empty text about indexing is shown

### Requirement: Similarity score of two notes

The similarity of two notes SHALL be 0.3 times the title similarity plus 0.7 times the body similarity. When both bodies are empty the title decides alone, when both titles are empty the body decides alone, a side where only one of the two is empty counts as 0, and with neither titles nor bodies there MUST be no score.

#### Scenario: Same title, different bodies

- **WHEN** two notes have identical titles and unrelated bodies
- **THEN** the score is about 0.3

#### Scenario: Same body

- **WHEN** two notes have unrelated titles and identical bodies
- **THEN** the score is about 0.7

#### Scenario: Two empty stubs with the same title

- **WHEN** both bodies are empty and the titles are identical
- **THEN** the score is 1

### Requirement: Finding pairs of notes worth merging

The search for mergeable pairs SHALL shortlist, for each indexed note, its 3 most related notes scoring at least the lower of the threshold and 0.7, count each pair once, re-score each pair with the title and body rule, keep pairs at or above the threshold (0.82 unless given), and return them best first, 15 at most unless a limit is given.

#### Scenario: Default call

- **WHEN** the search runs with no threshold and no limit
- **THEN** every returned pair scores at least 0.82, no pair appears twice, and there are at most 15

### Requirement: Merging one note into another

Merging SHALL add to the kept note a divider, a heading with the merged note's title ("Untitled" when it has none) and the merged note's body, and then move the merged note to the trash. It MUST fail with "Doc to merge not found" (checked first), "Doc to keep not found" or "Doc to keep has no page block" when that is the case, leaving both notes as they were.

#### Scenario: Merge

- **WHEN** note B titled "Plan" is merged into note A
- **THEN** note A ends with a divider, the heading "Plan" and B's text, and B is in the trash

#### Scenario: The kept note is missing

- **WHEN** the note to keep does not exist
- **THEN** the merge fails with "Doc to keep not found" and nothing is moved to the trash

### Requirement: Image generation in the browser

The image model SHALL be `aislamov/lcm-dreamshaper-v7-onnx` (about 1.5 GB) run on WebGPU, producing a PNG of 512×512 in 8 steps unless a size or step count is given. Its status goes `loading`, `generating` with step and total, then `ready`, or `error`. The command `notesgraph:local-ai-generate-image` ("Generate an image (AI)") asks for a description and appends the image to the note that was open when it started; a failure MUST show "Image generation failed" with the reason.

#### Scenario: Generate from the command palette

- **WHEN** the user runs "Generate an image (AI)" on an open note and types a description
- **THEN** the notice "Generating image… first run downloads ~1.5 GB and can be slow" shows, and afterwards "Image inserted into the document"

#### Scenario: No note is open

- **WHEN** the command runs with no open note
- **THEN** the notice is "Open a document first" and nothing is generated

### Requirement: Generated banners and icons for a note

Where the browser has WebGPU, a note's header SHALL offer AI-made banner and icon images from the on-device image model: banners at 1152×384 in 12 steps and icons at 512×512 in 8 steps, 3 candidates each. The command `notesgraph:local-ai-generate-icon` asks the local chat model for an emoji from the note's title and its first 500 characters and sets it as the note's icon.

#### Scenario: Emoji icon

- **WHEN** the user runs "Generate an icon for this document" on an open note
- **THEN** the notice "Generating icon…" shows, then "Icon set to <emoji>", or "Could not generate an icon" when the model gives none

### Requirement: Go board reader

The command `notesgraph:local-ai-read-go-board` ("Read Go board from image") SHALL read a picked image in a worker and return a board of 9, 13 or 19 lines with each point empty, black or white, its SGF text and a confidence between 0 and 1. The image is scaled down to at most 1,280 pixels on its long side first, and when no grid is found the board is taken as 19 lines spanning the image. If the reader is not ready within 45 seconds the read MUST fail and the worker is discarded.

#### Scenario: A confident read

- **WHEN** a board is read with confidence 0.9
- **THEN** the notice is "Inserted a 19×19 board — edit it in the widget"

#### Scenario: A doubtful read

- **WHEN** the confidence is below 0.85
- **THEN** the notice says "low confidence, double-check the stones in the editor"

#### Scenario: The read fails

- **WHEN** the reader throws
- **THEN** the notice is "Could not read the Go board: <reason>" and the note is unchanged

### Requirement: A read Go board is inserted as a preview and its SGF

After a read, the app SHALL append to the open note an `html` code block holding a self-contained board editor shown as a preview, and a `text` code block holding the position as SGF in the form `(;GM[1]FF[4]CA[UTF-8]SZ[<size>]AB[..]AW[..])`. Edits made in the preview are not written back to the SGF block.

#### Scenario: A two-line board

- **WHEN** a 2×2 board with a black stone top left and a white stone bottom right is turned into SGF
- **THEN** the text is `(;GM[1]FF[4]CA[UTF-8]SZ[2]AB[aa]AW[bb])`

#### Scenario: A board with no stones

- **WHEN** a 9×9 board with no stones is turned into SGF
- **THEN** the text is `(;GM[1]FF[4]CA[UTF-8]SZ[9])`

### Requirement: Voice commands use the browser's speech

The commands `notesgraph:local-ai-read-aloud`, `notesgraph:local-ai-stop-reading` and `notesgraph:local-ai-dictate` SHALL use the browser's own speech synthesis and recognition. Reading speaks the open note with its markdown marks removed. Dictating creates and opens a new note, listens until the command runs again, and puts the heard text in the note. A browser without the feature MUST get a notice instead. All `notesgraph:local-ai-*` commands are offered whatever the backend choice.

#### Scenario: No speech synthesis

- **WHEN** "Read this document aloud" runs in a browser without speech synthesis
- **THEN** the notice is "Text-to-speech is not supported in this browser"

#### Scenario: Dictation starts

- **WHEN** "Dictate a new note (voice to text)" runs in a browser with speech recognition
- **THEN** a new note opens and the notice is "Listening… speak now, then run the command again to stop"

### Requirement: Model picker with the local backend

While the backend is `local`, the chat's model list SHALL hold one entry, "Llama 3.2 1B", marked as on-device, in place of the server's models.

#### Scenario: Opening the model menu

- **WHEN** the user opens the chat's model menu with the backend set to `local`
- **THEN** the only model listed is "Llama 3.2 1B"

### Requirement: Topic suggestions from the local model

For a note that nothing links to, the suggested new topics SHALL come from the local chat model when that model is already loaded, or when the backend is `local` and WebGPU is available, in which case the model is loaded for it. The model is given the note's title only, and up to 3 of its topics that are not already note titles replace the word-based suggestions. When the model cannot run, fails or gives nothing usable, the word-based suggestions MUST stay.

#### Scenario: Backend is cloud and no model is loaded

- **WHEN** an unlinked note is opened with the backend set to `cloud` and the local model not loaded
- **THEN** the model is not loaded and the word-based suggestions are shown

#### Scenario: The model fails

- **WHEN** the local model throws while suggesting topics
- **THEN** the word-based suggestions stay and no error is shown
