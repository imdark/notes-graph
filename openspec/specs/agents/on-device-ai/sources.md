# on-device-ai: sources

## Code

- `packages/frontend/core/src/modules/ai-local/index.ts`: registers the on-device services and exports them.
- `packages/frontend/core/src/modules/ai-local/services/ai-backend.ts`: `AiBackendService`, the `ai-local:backend` key and the page chat's device key.
- `packages/frontend/core/src/modules/ai-local/services/local-llm.ts`: `LocalLLMService`: `DEFAULT_LOCAL_MODEL`, `ensureLoaded`, `chatStream` with the one tighter retry, `unload`.
- `packages/frontend/core/src/modules/ai-local/services/fit-to-window.ts`: `fitToWindow`, `isContextWindowError`, `LOCAL_CONTEXT_WINDOW`, `LOCAL_REPLY_TOKENS`, the characters-per-token constants and the cut mark.
- `packages/frontend/core/src/modules/ai-local/services/local-prompts.ts`: `LOCAL_SYSTEM_PROMPT` and the instruction per prompt name.
- `packages/frontend/core/src/modules/ai-local/services/local-copilot-client.ts`: `LocalCopilotClient`, `LocalChatEventSource`, `withCurrentDoc`, `augmentWithContext`, `MAX_CURRENT_DOC_CHARS`, `createLocalAIRequestService`.
- `packages/frontend/core/src/modules/ai-local/services/local-embedding.ts`: `LocalEmbeddingService`, `EMBEDDING_MODEL`, `EMBEDDING_DIM`.
- `packages/frontend/core/src/modules/ai-local/services/chunk.ts`: `chunkText`, the 1,000-character chunks with 150 overlap.
- `packages/frontend/core/src/modules/ai-local/services/vector-store.ts`: `VectorStore` over IndexedDB, `dot`, `isUpToDate`, `search`.
- `packages/frontend/core/src/modules/ai-local/services/doc-embedder.ts`: `DocEmbedder` (`embedDoc`, `indexAll`, `search`, `findRelatedDocs`, the 4-second auto-index), `combineTitleBodyScore`, `findMergeablePairs`.
- `packages/frontend/core/src/modules/ai-local/services/merge-docs.ts`: `mergeDocs` and its three errors.
- `packages/frontend/core/src/modules/ai-local/services/local-vision.ts`: `LocalVisionService`, `CAPTION_MODEL`.
- `packages/frontend/core/src/modules/ai-local/services/local-image.ts`: `LocalImageService`, `DEFAULT_IMAGE_MODEL`, the default steps, size and guidance.
- `packages/frontend/core/src/modules/ai-local/services/speech.ts`: `SpeechService` over the browser's speech synthesis and recognition, `stripMarkdown`.
- `packages/frontend/core/src/modules/ai-local/services/go-board-ocr.ts`: `GoBoardOcrService`, the 45-second load limit and the worker teardown.
- `packages/frontend/core/src/modules/ai-local/services/go-board-ocr.worker.ts`: the grid finder, the stone classifier, the board sizes and the confidence.
- `packages/frontend/core/src/modules/ai-local/services/go-board-ocr.types.ts`: the messages between the page and the worker, `GoBoardDetection`.
- `packages/frontend/core/src/modules/ai-local/vendor/go-board/stone-classifier.onnx`: the stone classifier the worker loads.
- `packages/frontend/core/src/modules/ai-local/utils/sgf.ts`: `boardToSgf`.
- `packages/frontend/core/src/modules/ai-local/utils/besogo-embed.ts`: the self-contained HTML board editor built around the vendored besogo.
- `packages/frontend/core/src/modules/ai-local/utils/webgpu.ts`: `detectWebGPU` and its reasons.
- `packages/frontend/core/src/modules/ai-local/views/local-ai-setting.tsx`: the "On-device AI" settings section and its status texts.
- `packages/frontend/core/src/modules/ai-local/views/related-docs-panel.tsx`: `RelatedDocsPanel`, the top 8 and the empty text.
- `packages/frontend/core/src/commands/notesgraph-local-ai.tsx`: the `notesgraph:local-ai-*` commands and their notices.
- `packages/frontend/core/src/components/hooks/use-register-workspace-commands.ts`: registers those commands for the workspace, whatever the backend choice.
- `packages/frontend/core/src/components/providers/workspace-side-effects.tsx`: installs the local request service for inline actions when the backend is `local`, with the caption model and without the notes index.
- `packages/frontend/core/src/desktop/pages/workspace/chat/index.tsx`: the chat page; with the local backend it passes the notes index, and no caption model, to the local request service.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/chat.tsx`: the page chat; passes the open note's reader, the index and the caption model to the local request service.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/detail-page.tsx`: shows the "Related notes" tab only with the local backend.
- `packages/frontend/core/src/blocksuite/block-suite-editor/doc-banner.tsx`: `BANNER_SIZE`, `ICON_SIZE`, `CANDIDATE_COUNT` for generated banners and icons.
- `packages/frontend/core/src/modules/ai-button/services/models.ts`: `LOCAL_MODELS`, the model list with the local backend.
- `packages/frontend/core/src/components/notesgraph/suggest-parent/use-suggest-parent.ts`: `aiSuggestTopics` and `useSuggestedTopics`, which ask the local chat model for topics and fall back to the word-based ones.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/preference/ai.tsx`: one of the two settings pages that show the "On-device AI" section.

## Tests

- `packages/frontend/core/src/modules/ai-local/services/local-copilot-client.spec.ts`: added context listed as finished, a session update with no GraphQL, the open note sent as context and not as an id, the history keeping only the question.
- `packages/frontend/core/src/modules/ai-local/services/fit-to-window.spec.ts`: dropping middle turns, cutting one long message, cutting the system text last, characters per token, input left unchanged, the context-window error text.
- `packages/frontend/core/src/modules/ai-local/services/doc-embedder.spec.ts`: the title and body score: 0.3, 0.7, 1, empty sides and no signal.
- `packages/frontend/core/src/modules/ai-local/services/vector-store.spec.ts`: vectors of unequal length refused and left out of a search, and the up-to-date rule by version and model.

## Related specs

- `agents/ai-chat`: the cloud chat and inline actions that the local backend replaces, the page chat answered by a device, and the "Generate title" item, which uses whichever backend is chosen.
- `inherited/doc-organization`: the suggestions shown on a note that nothing links to; only the local model's part is specified here.
- `notes/duplicate-notes`: the Duplicates screen that calls the mergeable-pairs search (with a limit of 20) and the merge.
- `notes/note-graph`: the graph's "Similar notes" panel that calls the same search and merge.
- `notes/read-aloud`: the app's own read-aloud feature; the command here uses the browser's speech synthesis directly.
- `notes/voice-dictation`: the app's speech-to-text; the dictate command here uses the browser's recognizer directly.
- `agents/agent-definitions`: agents whose harness runs in the browser use the local chat model through `packages/frontend/core/src/modules/agents/services/executor.ts`.
- `inherited/quick-search`: the command palette that lists the commands.

## Requirements with no test

- AI backend choice.
- Chat model download and unload.
- Instructions per AI action.
- The open note is the chat's context: the fallback to the index when the note cannot be read is not tested.
- Chat uses the notes index.
- Images in a local chat message.
- One retry when the model reports a full context window: only the recognition of the error text is tested.
- A failed local reply is an error with status 500.
- Notes index kept in the browser: chunking and the stored text are not tested.
- When the index runs.
- Related notes tab.
- Finding pairs of notes worth merging.
- Merging one note into another.
- Image generation in the browser.
- Generated banners and icons for a note.
- Go board reader.
- A read Go board is inserted as a preview and its SGF.
- Voice commands use the browser's speech.
- Model picker with the local backend.
- Topic suggestions from the local model.

## Open questions

- The settings text, the command's notice and the comments in `go-board-ocr.ts` say the Go board reader loads OpenCV (about 10 MB). The worker loads no OpenCV: it finds the grid itself and classifies stones with the vendored ONNX model. Which text should the user see?
- The settings switch says on-device AI "works offline". The image model and the Go board reader fetch the ONNX runtime's wasm files from a public CDN at run time, and the models download from a public model hub on first use. Is "offline" meant only after the first use?
- A comment in `local-copilot-client.ts` says context "isn't available locally yet", while the same file retrieves from the notes index. Notes and files added to a chat as context are accepted and reported finished but never reach the model. Is that intended?
- Inline AI actions get the local request service without the notes index, and the workspace chat page gets it without the caption model, so an image sent there is never described. Are both differences intended?
- The error text for a slow Go board reader names OpenCV and a 45-second limit; the limit is real, the name is not.
- The `notesgraph:local-ai-*` commands are offered with the backend set to `cloud` too, and the icon and image commands then download the local models. Should they follow the backend choice?
- When the Go board reader finds no grid it still returns a 19-line board spanning the image. Should it fail instead?
