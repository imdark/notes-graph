# ai-chat Specification

## Purpose

Chat with an AI model in the app and the inline AI actions on selected text, code and images. The server keeps chat sessions, takes a message, and streams the reply over server-sent events, with tools that read and search the workspace's notes and the web. It meters use against a per-user quota unless the workspace brings its own provider key (BYOK). The same module transcribes audio. The MCP endpoint and embeddings that live in the same server module are specified elsewhere.

## Requirements

### Requirement: Who may use AI in a workspace

Session operations SHALL require the `Doc.Update` permission on the note when a note is named, and the `Workspace.Copilot` permission on the workspace when none is; reading `histories` or `chats` of a note needs `Doc.Read`. The lists `histories`, `chats` and `sessions` MUST hold only the caller's own sessions, and with no workspace id they are empty instead of failing.

#### Scenario: Not a member

- **WHEN** a user who is not a member of the workspace asks for its chat histories
- **THEN** the request fails

#### Scenario: Another member's chats

- **WHEN** one member has chatted on a note and another member lists the workspace's histories
- **THEN** the second member's list is empty

#### Scenario: No workspace id

- **WHEN** `currentUser.copilot` is read with no workspace id and `chats` is asked for
- **THEN** the page is empty with a total of 0

### Requirement: Listing chats

`currentUser.copilot(workspaceId).chats` SHALL return the caller's sessions in pages (`pagination` with `first` and `offset`), with a total count, optionally for one note (`docId`) and filtered by `action`, `fork`, `pinned` or `sessionId`. Messages are included only with `withMessages`, the prompt's own messages only with `withPrompt`, and messages with neither text nor attachments are left out. `histories` and `sessions` are deprecated forms of the same list.

#### Scenario: Listing without messages

- **WHEN** `chats` is asked for without `withMessages`
- **THEN** each session comes with an empty message list

#### Scenario: Action sessions

- **WHEN** a user has a session for the prompt "Generate image" and asks for `chats` with a page of 10
- **THEN** that session is listed with its prompt name and no messages

### Requirement: Looking up one session by id

`currentUser.copilot(workspaceId).session(sessionId)` SHALL return one session's id, note, pinned state, title, prompt name and model. It MUST fail with "Workspace not found" when no workspace id is given and with "Session not found" for an unknown id. The caller needs `Workspace.Copilot` on the named workspace; the session's owner and workspace are not compared with the caller's.

#### Scenario: An action session

- **WHEN** the owner of an action session asks for it by id
- **THEN** its id and prompt name are returned

#### Scenario: Unknown id

- **WHEN** `session` is asked for an id that does not exist
- **THEN** it fails with "Session not found"

### Requirement: Creating a chat session

`createCopilotSessionWithHistory` SHALL create a session for a named prompt, optionally bound to a note or pinned, and return it with its messages; the deprecated `createCopilotSession` returns only the id. An unknown prompt MUST fail with a prompt-not-found error. Unless `reuseLatestChat` is false or the prompt is an action, a chat session the user already has for the same workspace and note, neither action nor fork, is reused; if that one was deleted, the call fails as session-deleted.

#### Scenario: Unknown prompt

- **WHEN** a session is created with a prompt name the server does not have
- **THEN** it fails with the prompt-not-found error naming that prompt

#### Scenario: A second create for the same note

- **WHEN** a chat session exists for a note and the same user creates another for that note and workspace
- **THEN** the existing session's id is returned

#### Scenario: Reuse switched off

- **WHEN** the same create is made with `reuseLatestChat: false`
- **THEN** a new session id is returned

### Requirement: Session kinds and the pinned session

A session SHALL be one of three kinds: `workspace` (no note), `doc` (bound to a note) or `pinned`. A user has at most one pinned session per workspace: creating a pinned session or pinning one MUST unpin the other. A workspace or pinned session MUST NOT use an action prompt; trying fails with the prompt-invalid error "<prompt> are not allowed for <kind> sessions".

#### Scenario: A second pinned session

- **WHEN** a user with a pinned session in a workspace creates another pinned session there
- **THEN** the first is no longer pinned

#### Scenario: An action prompt in a workspace session

- **WHEN** a session with no note is created for an action prompt
- **THEN** it fails saying the prompt is not allowed for workspace sessions

### Requirement: One session change at a time

Creating, updating, forking and cleaning up sessions SHALL take a lock per user and workspace, creating a message a lock per user and session, and each change to a chat context a lock per context. A request that cannot take its lock MUST fail with a too-many-requests error reading "Server is busy".

#### Scenario: Two creates at once

- **WHEN** a second session create arrives for the same user and workspace while the first holds the lock
- **THEN** the second fails with "Server is busy"

### Requirement: Updating a session

`updateCopilotSession` SHALL change a session's prompt, its pinned state or the note it is bound to, checking the caller's permission on the new note when the note changes. A call that names none of the three MUST fail with "No valid fields to update in the session", and an unknown session with the session-not-found error. It MUST refuse to change an action session ("Cannot update action: <id>"), to move a forked session to another note, and to switch a session to an action prompt.

#### Scenario: Nothing to update

- **WHEN** `updateCopilotSession` is called with only a session id
- **THEN** it fails with "No valid fields to update in the session"

#### Scenario: An action session

- **WHEN** `updateCopilotSession` is called to pin an action session
- **THEN** it fails with "Cannot update action:" and the session's id

### Requirement: Forking a session

`forkCopilotSession` SHALL copy a session into a new one bound to the given note, keeping the turns up to and including the assistant message named by `latestMessageId`, or all turns when none is named. It requires `Doc.Update` on the note, MUST refuse the workspace's root document, and MUST fail with a message-not-found error when the named message is not an assistant message of that session.

#### Scenario: Fork at a user message

- **WHEN** `latestMessageId` names a user message
- **THEN** the fork fails with the message-not-found error

### Requirement: Cleaning up sessions

`cleanupCopilotSession` SHALL remove those of the listed sessions that belong to the calling user in the named workspace, and return the ids it removed; sessions of other users are left alone. It needs `Doc.Update` on the note when `docId` is given, else `Workspace.Copilot`. An empty list MUST fail with "Session not found".

#### Scenario: Empty list

- **WHEN** `cleanupCopilotSession` is called with no session ids
- **THEN** it fails with "Session not found"

### Requirement: Submitting a message

`createCopilotMessage` SHALL accept a message for a session of the calling user, with optional text, attachments, uploaded images and parameters, and return a message id that stays valid for 24 hours. The message MUST NOT appear in the session's history until a stream consumes it. A session that is not the caller's fails with a failed-to-create-message error saying "Session not found".

#### Scenario: Another user's session

- **WHEN** a user submits a message to a session created by someone else
- **THEN** the call fails

#### Scenario: Not yet in history

- **WHEN** a message was submitted and no stream has run
- **THEN** the session's history does not contain it

### Requirement: Uploaded chat images are normalised

Files uploaded with a message SHALL require the `Workspace.Blobs.Write` permission and be stored under a name made from their SHA-256 hash. One whose content is an image is first re-encoded to WebP with the longer edge at most 1,536 pixels, and MUST fail with an image-format-not-supported error naming the detected type when it cannot be decoded. A file that is not an image is stored as it is.

#### Scenario: A large photo

- **WHEN** a 4,000-pixel-wide JPEG is uploaded with a message
- **THEN** the stored attachment is WebP and at most 1,536 pixels on its longer edge

#### Scenario: A file that is not an image

- **WHEN** a PDF is uploaded with a message
- **THEN** it is stored unchanged and the message is accepted

### Requirement: Reply streams

The server SHALL stream a reply as server-sent events from `GET /api/copilot/chat/:sessionId/stream` (text as `message` events), `/api/copilot/chat/:sessionId/stream-object` (text, reasoning and tool objects as `message` events), `/api/copilot/chat/:sessionId/images` (image links as `attachment` events) and `/api/copilot/actions/:sessionId/stream`. While a stream is open it MUST send a `ping` event every 5 seconds, and a failure is sent as an `error` event, not as an HTTP error.

#### Scenario: Chat over the text stream

- **WHEN** a message is submitted and the text stream is opened with its `messageId`
- **THEN** `message` events carry the reply and the session's history then holds the user message and the reply

#### Scenario: A failure before the model is called

- **WHEN** preparing an action stream throws
- **THEN** the client receives an `error` event on the open stream

### Requirement: Stream parameters

A stream request SHALL read `messageId`, `modelId`, `byokLeaseId`, `retry`, `reasoning`, `webSearch` and `toolsConfig` from its query; the three flags are true only for `true`, `1` or `yes`, and `toolsConfig` is JSON that falls back to no switches when it does not parse. Every other query value is passed to the prompt as a parameter.

#### Scenario: A flag spelled otherwise

- **WHEN** the query has `retry=on`
- **THEN** the request is not treated as a retry

### Requirement: A message is consumed once

A submitted message SHALL become one user turn of its session the first time a stream consumes it. Opening a stream again with the same `messageId` MUST reuse that turn, without adding a second one and without checking quota again. A `messageId` that belongs to another session, or a session that is not the caller's, MUST fail.

#### Scenario: The same message twice

- **WHEN** two streams are opened with the same `messageId`
- **THEN** the history holds one user turn for it

#### Scenario: A message of another session

- **WHEN** a stream on session A is opened with a message submitted to session B
- **THEN** it fails

#### Scenario: Replay after the quota ran out

- **WHEN** a message was already accepted and the user's quota is then used up
- **THEN** a stream with that `messageId` still runs

### Requirement: Retrying a reply

A stream opened without a `messageId` SHALL drop whatever follows the session's latest user message, which is its reply, and answer that message again; this is how the client retries. A stream with `retry` set and a new `messageId` MUST replace the latest user message and its reply with the new message.

#### Scenario: Retry

- **WHEN** a reply exists and the stream is opened again with `retry=true` and no `messageId`
- **THEN** the history ends with the same user message and one new reply, not two replies

### Requirement: A reply cut off by the client

When the client closes the stream before the reply ends, the server SHALL stop the model call and store the assistant turn with the text "> Request aborted" and no attachments.

#### Scenario: Stop pressed

- **WHEN** the client closes the connection mid-reply
- **THEN** the stored reply is "> Request aborted"

### Requirement: Which model answers

A stream SHALL use the prompt's default model unless `modelId` names one of the prompt's optional models. Where payments are on, a model on the prompt's pro list MUST fall back to the default for a user without an AI plan. `currentUser.copilot.models(promptName)` lists the default, the optional and the pro models with their names, and fails with "Prompt not found" for an unknown prompt.

#### Scenario: A model the prompt does not offer

- **WHEN** `modelId` names a model that is not among the prompt's optional models
- **THEN** the default model answers

#### Scenario: A pro model without a plan

- **WHEN** payments are on and a user with no AI plan asks for a pro model
- **THEN** the default model answers

### Requirement: Tools the chat model can call

The chat prompt SHALL offer the model, by name: `doc_read`, `doc_outline`, `doc_read_section`, `doc_semantic_search`, `doc_list`, `doc_compose`, `code_artifact` and `blob_read`; `doc_keyword_search` only while the search indexer is enabled; `web_search` and `web_crawl` only while the web research service is configured; and `doc_create`, `doc_update` and `doc_update_meta` only in development and canary builds.

#### Scenario: Web research not configured

- **WHEN** the server has no web research service configured
- **THEN** the chat has neither `web_search` nor `web_crawl`

### Requirement: Tool switches from the client

`toolsConfig` SHALL remove tools for one request: `searchWorkspace: false` removes `doc_semantic_search`, `doc_keyword_search` and `doc_list`, and `readingDocs: false` removes `doc_read`, `doc_outline` and `doc_read_section`.

#### Scenario: Workspace search switched off

- **WHEN** a stream is opened with `toolsConfig={"searchWorkspace":false}`
- **THEN** the model is offered neither the search tools nor `doc_list`

### Requirement: Listing notes by title

`doc_list` SHALL list the workspace's notes that are not in the trash, most recently edited first, optionally only those whose title contains a text (case ignored) or only untitled ones, returning `total` and at most `limit` notes (default 50, at most 200). Notes the user may not read MUST be neither listed nor counted. A workspace the server does not hold, or one the user cannot read, is an error and not an empty list.

#### Scenario: Untitled notes

- **WHEN** `doc_list` is called with `untitled: true` in a workspace with three untitled notes
- **THEN** `total` is 3 and the first note has the title "Untitled" and `untitled: true`

#### Scenario: The limit cuts the list, not the count

- **WHEN** `doc_list` is called with `limit: 2` in a workspace of five notes
- **THEN** `total` is 5 and two notes are returned

#### Scenario: A note the user may not read

- **WHEN** one of three untitled notes is not readable by the user
- **THEN** `total` is 2 and that note is absent

### Requirement: Reading a note by tool

`doc_read` SHALL return a note's title, markdown, dates and the users who created and last changed it, only when the user has `Doc.Read` on it. Without that permission it MUST return a tool error "Doc Read Failed" saying the user may not read the document, and for a note the server does not have yet, a tool error saying it is not synced.

#### Scenario: No permission

- **WHEN** the model calls `doc_read` for a note the user cannot read
- **THEN** the result is an error named "Doc Read Failed"

### Requirement: Outline and section reading tools

`doc_outline` SHALL return a note's heading tree without its body, and `doc_read_section` the markdown of one section named by a heading's `block_id` from the outline. Both need `Doc.Read` on the note and MUST answer a note the user cannot read with the tool error "Doc Outline Failed". A `block_id` that is not a top-level block of the note gives the tool error "Doc Read Section Failed", which says to take ids from `doc_outline`.

#### Scenario: No permission

- **WHEN** the model calls `doc_outline` for a note the user cannot read
- **THEN** the result is an error named "Doc Outline Failed"

#### Scenario: An unknown block

- **WHEN** `doc_read_section` is called with a `block_id` the note does not have
- **THEN** the result is an error named "Doc Read Section Failed"

### Requirement: Workspace search tools

`doc_keyword_search` SHALL return, for a query, the matching notes the user can read with their id, title, dates and authors. `doc_semantic_search` SHALL return up to 10 passages closest in meaning, from notes the user can read and from files attached to the chat. Both need `Workspace.Read`, and a failure MUST come back as a tool error ("Doc Keyword Search Failed", "Doc Semantic Search Failed"), not as an empty list. A workspace the server does not hold gives the "Workspace Sync Required" error.

#### Scenario: Not allowed in the workspace

- **WHEN** the model calls `doc_keyword_search` for a user who cannot read the workspace
- **THEN** the result is an error named "Doc Keyword Search Failed"

#### Scenario: Nothing matches

- **WHEN** `doc_semantic_search` is called with the query "hello" and no passage matches
- **THEN** the result is an empty list

#### Scenario: Filters with no text

- **WHEN** `doc_semantic_search` is called with a query that holds only filters
- **THEN** the result is an error named "Doc Semantic Search Failed" asking for search text

### Requirement: Writing and attachment tools

`doc_compose` SHALL write a document from a description and return its `title`, `markdown` and `wordCount`. `code_artifact` SHALL return one self-contained HTML page as `title`, `html` and `size`, with any surrounding code fence removed. `blob_read` SHALL return the text of an attachment in the chat's context, whole or by `chunk`. A failure MUST come back as a tool error: "Doc Write Failed", "Code Artifact Failed" or "Blob Read Failed".

#### Scenario: A chat with no context

- **WHEN** `blob_read` is called for `blob-1` in a chat that has no context
- **THEN** the result is an error named "Blob Read Failed" with the message "Missing workspace, user, blob id, or copilot context for blob_read."

#### Scenario: A fenced page

- **WHEN** the model's page for `code_artifact` comes wrapped in a code fence
- **THEN** `html` holds the page without the fence

### Requirement: Web search and page reading tools

`web_search` SHALL return up to 10 pages (title, url, content, date, author) for a query, within 30 seconds, leaving out results that have no http or https address. `web_crawl` SHALL read one page or online document, at most 100,000 characters, within 45 seconds, and MUST refuse an address that is not http or https before asking the research service. A failure is returned to the model as a tool error ("Web Search Failed", "Web Crawl Failed"), never as an empty list.

#### Scenario: A search

- **WHEN** the model searches "yjs gc" and the service returns one page and one result with a non-web address
- **THEN** the tool returns the one page with its title, url, content, date and author

#### Scenario: A file path

- **WHEN** `web_crawl` is given `file:///etc/passwd.txt` or a path on the service's disk
- **THEN** it returns an error and the research service is not called

#### Scenario: The chat is stopped

- **WHEN** the request is aborted while a search waits
- **THEN** the search stops and the tool returns an error with the abort's reason

### Requirement: The open note is in the chat prompt

When a chat message carries `currentDocId`, the server SHALL put that note's title ("Untitled" when empty) and markdown into the prompt, cut at 30,000 characters with the mark "… (cut; call doc_read for the rest)". It MUST add nothing when the user cannot read the note, the note is missing, or reading fails; the chat then goes on without it.

#### Scenario: A readable note

- **WHEN** the open note is titled "RTX 5090 desktop deal research" with a short body
- **THEN** the prompt gets that title and the body with trailing space removed

#### Scenario: A note the user cannot read

- **WHEN** the user has no read access to the note named by `currentDocId`
- **THEN** nothing is added to the prompt

#### Scenario: A long note

- **WHEN** the note's markdown is 30,010 characters
- **THEN** the first 30,000 are kept, followed by the mark that names `doc_read`

### Requirement: Earlier turns are sent the same way each time

When a prompt's user message holds the user's text, the server SHALL send the system prompt, then the earlier turns, then that message with the newest text, which MUST appear once. History that opens with an assistant turn is sent after the prompt's messages instead. When the turns exceed the token budget, the oldest MUST be dropped in steps of a quarter of the budget, and further until the first kept turn is the user's, so the start of the history stays the same between trims.

#### Scenario: The next message in a chat

- **WHEN** a chat with an unchanged open note gets its next message
- **THEN** the request starts with the same bytes the previous request marked for caching

#### Scenario: A chat over the budget

- **WHEN** a chat grows past the token budget
- **THEN** a block of its oldest turns is dropped at once, and most later requests keep the same first turn

### Requirement: Chat requests to Anthropic are cached

A chat request to Anthropic, direct or through Vertex, SHALL carry `cache_control` marks on at most four blocks: the last tool, the last system block, the last block before the newest user message and, inside a tool loop, the newest tool result. Thinking and empty text MUST NOT be marked. Requests to other providers are sent unchanged. After each chat model call that reports usage, the server SHALL log and count the input tokens and how many of them were read from the provider's cache.

#### Scenario: A second round of a tool loop

- **WHEN** the model called a tool and the result is sent back
- **THEN** the tools, the system prompt, the turn before the newest message and the tool result are marked

#### Scenario: The open note was edited

- **WHEN** the open note changes between two messages
- **THEN** only the tools can be read from the cache; the system prompt and the history are written to it again

#### Scenario: Usage in the log

- **WHEN** a reply reports 5,700 input tokens of which 5,000 were read from the cache
- **THEN** the log has "Prompt cache: read 5000 of 5700 input tokens" with the kind, provider and model

### Requirement: Quota

`currentUser.copilot.quota` SHALL report `limit`, from the user's plan, and `used`: the cost of the user's messages in chat sessions plus their succeeded action runs and settled transcriptions, less use paid through a workspace key. A metered request (chat, action, image, transcript) from a user with a finite limit and `used` at or above it MUST fail with the quota-exceeded error, unless a provider key of the workspace covers the request. A limit of 0 counts as used up.

#### Scenario: A zero limit

- **WHEN** the user's limit is 0
- **THEN** the user has no quota left

#### Scenario: A new message with the quota used up

- **WHEN** the quota is used up and a new message is streamed with no workspace key
- **THEN** the stream fails before the message is stored

### Requirement: An action session takes one message

A session whose prompt is an action (for example "Summary" or "Translate to") SHALL accept one user message. A second user message MUST fail with the action-already-taken error; the client makes a new session per action instead.

#### Scenario: A second message

- **WHEN** a second message is streamed into an action session that already has a turn
- **THEN** it fails with the action-already-taken error

### Requirement: Action streams

`GET /api/copilot/actions/:sessionId/stream` SHALL run the action named by `actionId` (the session's prompt name when absent) at `actionVersion` (default `v1`). The actions are `mindmap.generate`, `slides.outline` and the image filters `image.filter.sketch`, `.clay`, `.anime` and `.pixel`. A text action's final result arrives as one `message` event, an image as `attachment` events, and progress as `event` events. Any other action MUST end the run with an `error` event.

#### Scenario: A mind map

- **WHEN** the action stream is opened with `actionId=mindmap.generate`
- **THEN** the result text arrives as a `message` event

#### Scenario: An image filter

- **WHEN** the action stream runs `image.filter.sketch` on an attached image
- **THEN** the filtered image's link arrives as an `attachment` event and no result `message` is sent

### Requirement: Session titles and housekeeping

After a reply in a chat (not action) session, the server SHALL queue the job `copilot.session.generateTitle`, which writes a title from the conversation only when the session has none and holds at least one user and one assistant turn. Every day at midnight it MUST remove sessions not updated for one day that cost nothing or hold no messages, and queue titles for chat sessions that have messages and no title. When a note is deleted, its sessions are unbound from it.

#### Scenario: First reply

- **WHEN** the first reply of a chat session is stored
- **THEN** a title job is queued for that session

#### Scenario: A session with a title

- **WHEN** the title job runs for a session that already has a title
- **THEN** the title is left as it is

### Requirement: Chat image links

Chat images SHALL be stored under `<userId>/<workspaceId>/<key>` and served from `GET /api/copilot/blob/:userId/:workspaceId/:key` without sign-in, by redirect to a signed link or directly with `cache-control: public, max-age=2592000, immutable`. A missing key MUST answer with the blob-not-found error. A production build hands out that link; any other build hands out the image as a `data:` URL. A remote image is kept only when it is an image of at most 20 MB and 4,096 by 4,096 pixels.

#### Scenario: A missing image

- **WHEN** the blob route is asked for a key that does not exist
- **THEN** it answers with the blob-not-found error

### Requirement: Photo search

`GET /api/copilot/unsplash/photos` SHALL pass its query to the photo service and return its answer and rate-limit headers, for signed-in users. With no `copilot.unsplash.key` configured it MUST fail with the unsplash-not-configured error.

#### Scenario: No key

- **WHEN** the route is called on a server with no photo key
- **THEN** it fails with the unsplash-not-configured error

### Requirement: Context attached to a chat

`createCopilotContext` SHALL make a context for a session of the caller, to which `addContextDoc`, `addContextFile`, `addContextBlob` and `addContextCategory` (a tag or a collection with its notes) attach material, each with a matching remove mutation. Adding a note needs `Doc.Read`, a category keeps only the notes the user can read, a file needs `Workspace.Blobs.Write` and MUST be under 50 MB, and files and blobs are refused while embedding is unavailable.

#### Scenario: A category with a note the user cannot read

- **WHEN** a tag with one readable and one unreadable note is added
- **THEN** only the readable note is in the context

#### Scenario: Another user's context

- **WHEN** a user reads the context of another user's session
- **THEN** it fails with the session-not-found error

### Requirement: Audio transcription tasks

`submitTranscriptTask` SHALL take audio for a blob id, check quota or a workspace key, store the audio and queue the job `copilot.transcript.task.submit`, answering with a running task. A second submit for a blob whose task is pending or running MUST fail with the job-exists error, and a submit with no audio with the audio-not-provided error. Only a failed task can be retried, and a task's result is returned only after `settleTranscriptTask`.

#### Scenario: Result before settlement

- **WHEN** a task is ready and has not been settled
- **THEN** querying it returns its status with no transcript

#### Scenario: Retrying a ready task

- **WHEN** `retryTranscriptTask` is called on a ready task
- **THEN** it fails with "Ready or settled transcript tasks cannot be retried"

#### Scenario: Another strategy

- **WHEN** a task is submitted with a strategy other than `gemini`
- **THEN** it fails with "Transcript strategy <name> is not available"

### Requirement: Following a transcription task

Over the realtime connection, the request `copilot.transcript.task.get` SHALL return the caller's task for a workspace by `taskId` or `blobId`, and the topic `copilot.transcript.task.changed` SHALL carry changes of one task. Both need `Workspace.Copilot` on the workspace, and subscribing to a task the caller does not have MUST fail with the transcription-job-not-found error.

#### Scenario: A task of someone else

- **WHEN** a user subscribes to `copilot.transcript.task.changed` for a task id that is not theirs
- **THEN** the subscription is refused with the transcription-job-not-found error

### Requirement: Who may manage provider keys

Reading `workspace.byokSettings` or `byokUsage` and every BYOK mutation SHALL require the caller to be the workspace's owner or an admin, else fail with "BYOK settings require workspace owner or admin." Saving server keys also requires an entitlement, else "BYOK requires Pro, Team, or Believer.": a self-hosted server always has it; otherwise the workspace is on a team plan or its owner has an AI plan. For keys kept on the device, the caller's own AI plan also counts.

#### Scenario: A plain member

- **WHEN** a member who is neither owner nor admin reads `byokSettings`
- **THEN** it fails with "BYOK settings require workspace owner or admin."

#### Scenario: No plan

- **WHEN** an owner on a hosted server with no team or AI plan saves a key
- **THEN** it fails with "BYOK requires Pro, Team, or Believer."

### Requirement: Server-held provider keys

`upsertWorkspaceByokConfig` SHALL save a key for one of the providers `openai`, `anthropic`, `gemini` or `fal` with a name, order and enabled state, store the key encrypted, and never return it: settings list each key with `configured: true` and its test status. A new key without `apiKey` MUST fail with "apiKey is required.", storage other than `server` with "Only server BYOK keys are persisted.", and an update leaves unnamed fields as they were.

#### Scenario: The key is not readable back

- **WHEN** a key is saved and the settings are read
- **THEN** the stored row holds no plain key and the settings carry none

#### Scenario: A partial update

- **WHEN** a saved key is updated with only a new name
- **THEN** its key, endpoint, order and enabled state are unchanged

### Requirement: Reordering and removing provider keys

`reorderWorkspaceByokConfigs` SHALL save a new order for the workspace's server keys and return the key list; storage other than `server` MUST fail with "Only server BYOK keys are persisted." `deleteWorkspaceByokConfig` removes one saved key and `clearWorkspaceByokConfigs` removes all, or those of one provider. All three need the same owner-or-admin and plan checks as saving a key.

#### Scenario: Reordering device keys

- **WHEN** `reorderWorkspaceByokConfigs` is called with storage `local`
- **THEN** it fails with "Only server BYOK keys are persisted."

#### Scenario: Clearing one provider

- **WHEN** `clearWorkspaceByokConfigs` is called with provider `openai` in a workspace with OpenAI and Anthropic keys
- **THEN** only the OpenAI keys are removed

### Requirement: Custom provider endpoints

A custom endpoint for a key SHALL be accepted only on a self-hosted server and only as an http or https URL, stored without a trailing slash. Elsewhere it MUST fail with "Custom BYOK endpoint is not supported.", and a bad URL with "Invalid BYOK endpoint." or "BYOK endpoint must use HTTP or HTTPS."

#### Scenario: A hosted server

- **WHEN** a key is saved with an endpoint on a server that is not self-hosted
- **THEN** it fails with "Custom BYOK endpoint is not supported."

### Requirement: Testing a provider key

`testWorkspaceByokConfig` SHALL send one read-only request to the provider's model list with the given key, or with the saved key when only `configId` is given, within 10 seconds, and answer `ok`, a status of `passed` or `failed`, and a message that MUST NOT contain the key or the provider's response body. A failed test of a saved key disables it with the reason `recent_failure`; a later passed test enables it again.

#### Scenario: The provider rejects the key

- **WHEN** the provider answers 401 to the test of a saved key
- **THEN** the result is `failed` with "Provider rejected the BYOK key.", and the key is disabled with reason `recent_failure`

#### Scenario: The test passes later

- **WHEN** the same saved key is tested by `configId` alone and the provider answers 200
- **THEN** the key is enabled again and its reason is cleared

#### Scenario: Testing a device key

- **WHEN** a key with storage `local` is tested
- **THEN** no saved server key is changed

### Requirement: Short leases for keys kept on the device

`createWorkspaceByokLocalLease` SHALL take provider keys held on the user's device and return a `leaseId` and `expiresAt` 10 minutes ahead. The keys are held encrypted in the server's cache for that time only and MUST NOT be written to the workspace's saved keys. Asking again with the same keys returns the same lease; changed keys give a new one. A stream uses the lease only when its `byokLeaseId` matches the caller and workspace and the caller is still an owner or admin.

#### Scenario: The same keys twice

- **WHEN** a lease is created twice with identical providers
- **THEN** both calls return the same `leaseId`

#### Scenario: A changed key

- **WHEN** the lease is asked for again with a different key
- **THEN** a different `leaseId` is returned

#### Scenario: Nothing is saved

- **WHEN** a lease exists
- **THEN** the workspace's saved key list is still empty and the cached lease holds no plain key

### Requirement: Which key a request uses

For a request in a workspace, the server SHALL try the keys of the caller's lease first, then the workspace's enabled server keys by their saved order and then age, and skip disabled keys. Transcription, embedding, workspace indexing and reranking use server keys only. Use through a workspace key MUST NOT count against the user's quota, and a server key that fails in use is disabled with the failure recorded.

#### Scenario: A lease and a server key

- **WHEN** the caller has a lease with one key and the workspace has one enabled and one disabled server key
- **THEN** the lease key is tried first, then the enabled server key, and the disabled one is not used

#### Scenario: A provider id of another workspace

- **WHEN** usage is reported for a provider id made for another workspace
- **THEN** nothing is recorded for this workspace

### Requirement: BYOK usage report

`workspace.byokUsage(from, to)` SHALL return, per day and feature, the total tokens used through the workspace's own keys, device or server, and nothing for use paid by the user's plan.

#### Scenario: Mixed use

- **WHEN** a workspace has use through its own key and use through the plan on the same day
- **THEN** the report holds only the own-key use

### Requirement: Inline AI actions

On selected text the editor SHALL offer Translate to (11 languages), Change tone to (Professional, Informal, Friendly, Critical, Humorous), Improve writing, Make it longer, Make it shorter, Continue writing, Fix spelling, Fix grammar, Explain selection, Summarize, Generate outline, headings or to-do list, Find actions, Write an article, tweet, poem or blog post about this, Brainstorm ideas about this or with mind map, Generate presentation, Generate an image, Make it real, Continue in AI Chat.

#### Scenario: Translate

- **WHEN** the user picks "Translate to" and then "French" on selected text
- **THEN** a session for the prompt "Translate to" is made and the text is sent with the parameter `language: French`

#### Scenario: Change tone

- **WHEN** the user picks "Change tone to" and "Friendly"
- **THEN** the text is sent with the parameter `tone: friendly`

### Requirement: Inline AI actions on code and images

On a code block the editor SHALL offer "Explain this code" and "Check code error". On an image it SHALL offer "Explain this image", "Generate a caption", "Generate an image", under "AI image filter" the styles Clay, Sketch, Anime and Pixel, and under "Image processing" the steps Clearer, Remove background and Convert to sticker.

#### Scenario: A filter

- **WHEN** the user picks the filter "Sketch style" on an image
- **THEN** the action `image.filter.sketch` runs on that image

### Requirement: How the client runs an action

For each action the client SHALL create a session for the action's prompt, submit the input as a message, and open a stream; a retry reuses the last action's session. Mind maps, slides and image filters use the action stream with their `actionId`; other text uses the object stream and other images the image stream.

#### Scenario: Actions on the action stream

- **WHEN** the mind map, slides and "Sketch style" filter actions run
- **THEN** sessions are made for `mindmap.generate`, `slides.outline` and `image.filter.sketch`, and each stream is opened on the action route with the same `actionId`

#### Scenario: Retry

- **WHEN** an action is retried
- **THEN** no new session is created and the last action's session is used

### Requirement: The client gives up on a silent stream

The client MUST fail a request with a request-timeout error when no reply or attachment event arrives for 50 seconds, or for 180 seconds on mind maps, slides, image filters and image processing, or for 300 seconds on chat and image generation. The server's `ping` events do not count as a reply.

#### Scenario: A silent action

- **WHEN** a "Summarize" stream sends nothing for 50 seconds
- **THEN** the action fails with the request-timeout error

### Requirement: Attachments from the composer

The chat composer SHALL take at most 9 images per message and answer "You can only upload up to 9 images" beyond that. Every image sent with a message is resized so that its longer edge is 1,024 pixels, smaller images scaled up too, and sent as JPEG at quality 0.8. A file over 50 MB MUST be refused with "<name> is too large, please upload a file less than 50MB".

#### Scenario: A tenth image

- **WHEN** the user adds a tenth image to a message
- **THEN** the notice "You can only upload up to 9 images" shows and nine are kept

### Requirement: The desktop app leases its device keys before a stream

When the desktop app holds provider keys for the workspace in its secure storage, the client SHALL create a lease after submitting the message and pass its `leaseId` on the stream. If the lease cannot be created the request MUST fail and no stream is opened. A request cancelled before that point creates no lease and opens no stream.

#### Scenario: The lease call fails

- **WHEN** device keys exist and the lease mutation fails
- **THEN** the request is rejected and no stream is opened

#### Scenario: Cancelled while submitting

- **WHEN** the request is cancelled while the message is being submitted
- **THEN** no lease is created and no stream is opened

### Requirement: Errors the chat shows

The client SHALL turn a stream or request error with status 401 into a sign-in prompt, status 402 into a payment-required error, and any other into a general error reading "<code>: <message>" and then "Identify: <error name>".

#### Scenario: Quota used up

- **WHEN** the server answers a stream with an error of status 402
- **THEN** the chat shows the payment-required state

### Requirement: Chat preferences kept in the browser

The chat SHALL keep its tool switches under the global-state key `AIToolsConfig`, with `searchWorkspace` and `readingDocs` both true when unset, and send them as `toolsConfig` with each chat message. The picked model is kept under `AIModelId`. Picking a model marked pro without an active AI subscription MUST leave the model unchanged, and a picked pro model is cleared when the subscription ends; the notice "Pro models require an NotesGraph AI subscription." shows on a hosted server only.

#### Scenario: Defaults

- **WHEN** nothing was stored under `AIToolsConfig`
- **THEN** both switches are on

#### Scenario: A pro model on a self-hosted server

- **WHEN** a user with no active AI subscription picks a pro model on a self-hosted server
- **THEN** the model stays as it was and no notice shows

### Requirement: Saving an answer as a note

"Save as doc" SHALL create a new note from an answer and open it. The title is the answer's opening heading, else its first line without markdown, cut at a word within 80 characters with "…" added. Citations to notes become links to those notes, citations to web pages become links to their address, and all sources, with the note the chat was in first, are listed once each under a "Sources" heading. An answer with no citations and no sources is saved unchanged.

#### Scenario: A cited note

- **WHEN** the answer is "The plan ships in May[^1]." with a citation of the note "Project plan"
- **THEN** the text reads "The plan ships in May [Project plan](<note link>)." and "Sources" lists that note

#### Scenario: A heading as title

- **WHEN** the answer starts with the heading "The *plan*" followed by a rule and "Body"
- **THEN** the title is "The plan" and the note's text is "Body"

#### Scenario: Code first

- **WHEN** the answer opens with a code block
- **THEN** no title is derived

### Requirement: Generating a title for an untitled note

While the flag `enable_generate_note_title` is on, a note with no title that the user may edit SHALL have a "Generate title" item in its menus, when the AI backend is `local` or cloud AI is enabled. It sends up to the first 6,000 characters of the note to the "Summary as title" action and sets the reply's first line as the title, without quotes, heading marks, a "Title:" label or a closing period, cut to 80 characters ending in "…". A title typed meanwhile MUST be kept.

#### Scenario: A decorated reply

- **WHEN** the model answers `Title: Trip to Lisbon.`
- **THEN** the note is titled "Trip to Lisbon" and the notice reads "Titled “Trip to Lisbon”"

#### Scenario: An explanation after the title

- **WHEN** the model answers "Trip to Lisbon" followed by a line explaining it
- **THEN** only "Trip to Lisbon" becomes the title

#### Scenario: An empty note

- **WHEN** "Generate title" runs on a note with no text
- **THEN** the notice is "This note is empty, so there is nothing to title." and nothing is sent

### Requirement: Dictating into the chat box

While the microphone is on, the chat box SHALL add what is heard after the text already there, with one space between, showing the phrase in progress as it is revised. Saying "scratch that" removes what was just said, never text that was typed or was there before. A second press stops listening and keeps the words.

#### Scenario: Words after typed text

- **WHEN** the box holds typed text and the user speaks
- **THEN** the spoken words follow the typed text

#### Scenario: Scratch that

- **WHEN** the user says a phrase and then "scratch that"
- **THEN** the phrase is removed and the text from before the microphone stays

### Requirement: Page chat answered by a device

While the flag `enable_page_chat_on_device` is on and the workspace has agent devices or a device already chosen, the chat beside a note SHALL offer "Who answers this chat": "NotesGraph AI" ("On-device AI" with the local backend) or "Claude Code on <device>". The choice is kept under `ai-chat:device:<workspaceId>` and wins over the local backend. A device answers each turn, given the note's title, id and up to 30,000 characters of text. With the flag off a stored choice MUST NOT be used.

#### Scenario: A device is picked

- **WHEN** the user picks a device and asks "file these under Research" beside a note titled "Robots"
- **THEN** the turn sent to the device names the note as `"Robots" (doc id <id>)` and a 10,000-character note is sent whole

#### Scenario: Flag off

- **WHEN** a device was picked earlier and the flag is turned off
- **THEN** the chat is answered by the app's AI and no device picker shows

#### Scenario: The chosen device is gone

- **WHEN** the stored device is no longer among the workspace's devices
- **THEN** the picker still shows, with the choice labelled "<key> (unavailable)"
