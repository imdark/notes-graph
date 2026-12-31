# ai-chat: sources

## Code

- `packages/backend/server/src/plugins/copilot/controller.ts`: `CopilotController`: the four stream routes, the `ping` every 5 seconds, the photo search route and the public blob route.
- `packages/backend/server/src/plugins/copilot/resolver.ts`: `CopilotResolver`: `quota`, `models`, `session`, `histories`, `chats`, the session and message mutations, `assertPermission`, the `COPILOT_LOCKER` locks.
- `packages/backend/server/src/plugins/copilot/types.ts`: `ChatQuerySchema`, the stream query parameters and the `toolsConfig` switches.
- `packages/backend/server/src/plugins/copilot/session.ts`: `ChatSession` and `ChatSessionService`: create, update, fork, the one-message rule for action sessions, the title and deleted-note jobs.
- `packages/backend/server/src/models/copilot-session.ts`: `CopilotSessionModel`: reuse of an existing session, the session kinds, the single pinned session, the update refusals, `cleanupEmptySessions`, the quota cost.
- `packages/backend/server/src/plugins/copilot/compat/history-visibility-policy.ts`: which sessions a list shows, and the switch `session(sessionId)` uses to skip that rule.
- `packages/backend/server/src/plugins/copilot/conversation/inbox.ts`: `createMessage`, the image re-encoding and `COPILOT_IMAGE_MAX_EDGE`.
- `packages/backend/server/src/plugins/copilot/conversation/policy.ts`: `ConversationPolicy`: the quota count and when a title is made.
- `packages/backend/server/src/plugins/copilot/compat/submission-store.ts`: `CompatSubmissionStore`, the 24-hour message ids and their accepted marks.
- `packages/backend/server/src/plugins/copilot/runtime/hosts/conversation-host.ts`: `ConversationHost`: consuming a message once, retry, and the "> Request aborted" turn.
- `packages/backend/server/src/plugins/copilot/runtime/turn-orchestrator.ts`: `TurnOrchestrator`: the text, object and image streams and what is stored after each.
- `packages/backend/server/src/plugins/copilot/runtime/hosts/action-stream-host.ts`: `ActionStreamHost`: `actionId`, `actionVersion`, the action prompts and image filters.
- `packages/backend/server/src/plugins/copilot/runtime/action-output-projector.ts`: `projectActionEventToChatEvent`, which actions have a result projector.
- `packages/backend/server/src/plugins/copilot/runtime/hosts/capability-policy-host.ts`: `CapabilityPolicyHost`: the model choice and the pro-model fallback.
- `packages/backend/server/src/plugins/copilot/runtime/model-selection-policy.ts`: `ModelSelectionPolicy`, matching a requested model against the optional models.
- `packages/backend/server/src/plugins/copilot/runtime/hosts/current-doc-host.ts`: `CurrentDocHost`, `currentDocPromptParams`, `MAX_CURRENT_DOC_CHARS`.
- `packages/backend/server/src/plugins/copilot/runtime/tool-runtime.ts`: `ToolRuntime.getTools`: which tool names exist under which conditions.
- `packages/backend/server/src/plugins/copilot/utils.ts`: `getTools` (the `toolsConfig` filter), `getSignal`, `MAX_EMBEDDABLE_SIZE`.
- `packages/backend/server/src/plugins/copilot/tools/doc-list.ts`: `doc_list`, `DOC_LIST_DEFAULT_LIMIT`, `DOC_LIST_MAX_LIMIT`.
- `packages/backend/server/src/plugins/copilot/tools/doc-read.ts`: `doc_read` and its permission check.
- `packages/backend/server/src/plugins/copilot/tools/doc-sync.ts`: the "Workspace Sync Required" and "Document Sync Pending" tool errors.
- `packages/backend/server/src/plugins/copilot/tools/doc-outline.ts`: `doc_outline` and `doc_read_section`.
- `packages/backend/server/src/plugins/copilot/tools/doc-keyword-search.ts`: `doc_keyword_search`.
- `packages/backend/server/src/plugins/copilot/tools/doc-semantic-search.ts`: `doc_semantic_search`, `SEMANTIC_SEARCH_TOP_K`.
- `packages/backend/server/src/plugins/copilot/tools/doc-compose.ts`: `doc_compose`.
- `packages/backend/server/src/plugins/copilot/tools/code-artifact.ts`: `code_artifact`.
- `packages/backend/server/src/plugins/copilot/tools/blob-read.ts`: `blob_read`.
- `packages/backend/server/src/plugins/copilot/tools/web.ts`: `web_search` and `web_crawl`, their limits and the web-address check.
- `packages/backend/server/src/plugins/copilot/access/policy.ts`: `CopilotAccessPolicy`: quota or workspace key for a request.
- `packages/backend/server/src/plugins/copilot/access/feature-coverage.ts`: which features are metered and which key sources cover them.
- `packages/backend/server/src/plugins/copilot/storage.ts`: `CopilotStorage`: blob names, links, the quota check and remote image limits.
- `packages/backend/server/src/plugins/copilot/cron.ts`: the midnight cleanup of empty sessions and missing titles.
- `packages/backend/server/src/plugins/copilot/context/resolver.ts`: the chat context mutations and their permissions.
- `packages/backend/server/src/plugins/copilot/transcript/resolver.ts`: `submitTranscriptTask`, `retryTranscriptTask`, `settleTranscriptTask`, `transcriptTask`.
- `packages/backend/server/src/plugins/copilot/transcript/service.ts`: `CopilotTranscriptionService`: the task rules and the `copilot.transcript.task.submit` job.
- `packages/backend/server/src/plugins/copilot/transcript/realtime.ts`: the realtime request `copilot.transcript.task.get` and topic `copilot.transcript.task.changed`.
- `packages/backend/server/src/plugins/copilot/byok/resolver.ts`: `WorkspaceByokResolver`: `byokSettings`, `byokUsage` and the BYOK mutations.
- `packages/backend/server/src/plugins/copilot/byok/service.ts`: `ByokService`: saved keys, key tests, leases, route order, usage, the error texts.
- `packages/backend/server/src/plugins/copilot/byok/policy.ts`: `ByokEntitlementPolicy`: owner or admin, and the plan rules.
- `packages/backend/server/src/plugins/copilot/byok/types.ts`: the provider, storage and test-status enums.
- `packages/backend/server/src/models/copilot-byok.ts`: the saved key rows: order, reorder, delete, clear, the marks a test leaves.
- `packages/backend/server/src/plugins/copilot/config.ts`: the `copilot.*` config keys.
- `packages/backend/server/src/plugins/copilot/prompt/service.ts`: `PromptService`, which reads prompts from the built-in catalog.
- `packages/backend/native/src/llm/assets/prompts/built-in.json`: the built-in prompts: names, default and optional models, pro models, and the chat prompt's tool list.
- `packages/frontend/core/src/blocksuite/ai/runtime/request/action-definitions.ts`: each client action's prompt, stream, `actionId`, time limit and parameters.
- `packages/frontend/core/src/blocksuite/ai/runtime/request/service.ts`: `AIRequestService.executeAction` and the session, history and context calls.
- `packages/frontend/core/src/blocksuite/ai/runtime/request/message-transport.ts`: `textToText`, `toImage`, the 50-second default and the image resize.
- `packages/frontend/core/src/blocksuite/ai/runtime/request/copilot-client.ts`: `CopilotClient`: the routes it calls and the error mapping.
- `packages/frontend/core/src/blocksuite/ai/runtime/request/byok-local-lease.ts`: `createWorkspaceByokLocalLease` on the desktop app.
- `packages/frontend/core/src/blocksuite/ai/provider/event-source.ts`: `toTextStream`: which events count and the timeout.
- `packages/frontend/core/src/blocksuite/ai/provider/error.ts`: the client's error types.
- `packages/frontend/core/src/blocksuite/ai/_common/config.ts`: the inline action menus and their names.
- `packages/frontend/core/src/blocksuite/ai/actions/types.ts`: `translateLangs`, `textTones`, `imageFilterStyles`, `imageProcessingTypes`.
- `packages/frontend/core/src/blocksuite/ai/_common/chat-actions-handle.ts`: the answer actions, among them `createSaveAsDocAction`.
- `packages/frontend/core/src/blocksuite/ai/utils/answer-to-note.ts`: `answerToNoteMarkdown`, `parseCitations`, `deriveNoteTitle`.
- `packages/frontend/core/src/blocksuite/ai/components/ai-chat-input/const.ts`: `MAX_IMAGE_COUNT`.
- `packages/frontend/core/src/blocksuite/ai/components/ai-chat-composer/ai-chat-composer.ts`: the image count notice.
- `packages/frontend/core/src/blocksuite/ai/components/ai-chat-chips/attachment-utils.ts`: the 50 MB file notice.
- `packages/frontend/core/src/blocksuite/ai/components/ai-chat-input/preference-popup.ts`: the model menu and the pro-model notice.
- `packages/frontend/core/src/blocksuite/ai/components/ai-chat-input/dictation.ts`: `ChatDictation`.
- `packages/frontend/core/src/blocksuite/ai/runtime/chat/runtime.ts`: `AIChatRuntime`: the chat panel's sessions, tabs, send, retry and stop.
- `packages/frontend/core/src/modules/ai-button/services/tools-config.ts`: `AIToolsConfigService` and the `AIToolsConfig` key.
- `packages/frontend/core/src/modules/ai-button/services/models.ts`: `AIModelService`, the model list from `models(promptName)`, the `AIModelId` key and the refusal of a pro model without a subscription.
- `packages/frontend/core/src/components/hooks/notesgraph/use-generate-doc-title.ts`: the "Generate title" item: when it shows, what it sends, its notices.
- `packages/frontend/core/src/components/hooks/notesgraph/generated-title.ts`: `cleanGeneratedTitle`, `TITLE_SOURCE_CHARS`.
- `packages/frontend/core/src/desktop/pages/workspace/detail-page/tabs/chat.tsx`: the page chat, "Who answers this chat" and the device request service.
- `packages/frontend/core/src/modules/ai-local/services/ai-backend.ts`: the `ai-chat:device:<workspaceId>` key.
- `packages/frontend/core/src/modules/ai-local/services/local-copilot-client.ts`: `createChatAIRequestService`, the client a device answers through.
- `packages/frontend/core/src/modules/agents/services/executor.ts`: `pageChatOn`, the short job on a device that answers one chat turn.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/byok/index.tsx`: the workspace's provider key settings.
- `packages/frontend/apps/electron/src/main/byok-storage/handlers.ts`: the desktop app's secure storage for device keys.

## Tests

- `packages/backend/server/src/__tests__/copilot/copilot.e2e.ts`: sessions, messages, the streams, retry, messages of another session or user, message ids consumed once, quota on new and replayed messages, permissions, photo search, context, transcription.
- `packages/backend/server/src/__tests__/copilot/copilot.spec.ts`: sessions, reuse of a session and `reuseLatestChat: false`, forks with `latestMessageId`, titles, cleanup of empty sessions, model choice with pro models.
- `packages/backend/server/src/__tests__/copilot/tool-call-loop.spec.ts`: `doc_semantic_search` with nothing matching, `blob_read` with no context.
- `packages/backend/server/src/__tests__/copilot/host-services.spec.ts`: the zero quota limit, quota or workspace key per feature, replayed messages, stored assistant turns, action event projection.
- `packages/backend/server/src/__tests__/copilot/model-ids.spec.ts`: every model ID in the built-in prompts and the source is in the model registry, and its file is listed in the `upgrade-model` skill.
- `packages/backend/server/src/__tests__/copilot/byok.spec.ts`: who may manage keys, encrypted server keys, partial updates, leases, endpoints, key tests, route order, warnings, usage.
- `packages/backend/server/src/__tests__/copilot/current-doc-host.spec.ts`: the open note in the prompt: readable, unreadable, missing, long, untitled.
- `packages/backend/server/src/__tests__/copilot/web-tools.spec.ts`: search results, failures as errors, page and file reading, refused file paths, stopping, tools only when configured.
- `packages/backend/server/src/__tests__/copilot/doc-list-tool.spec.ts`: `doc_list`: trash, untitled, title filter, limit, unreadable notes, errors, and its tie to workspace search.
- `packages/backend/server/src/__tests__/copilot/transcript-contract.spec.ts`: transcript tasks: hidden until settled, retry rules, quota or key checks, strategy.
- `packages/backend/server/src/__tests__/models/copilot-session.spec.ts`: session types, prompt compatibility, pinning, forks, empty-session cleanup, quota cost without BYOK use.
- `packages/frontend/core/src/blocksuite/ai/runtime/request/service.spec.ts`: the device-key lease before a stream, actions on the action route, retry reusing a session.
- `packages/frontend/core/src/blocksuite/ai/runtime/request/copilot-client.spec.ts`: the action route's address.
- `packages/frontend/core/src/blocksuite/ai/runtime/chat/runtime.spec.ts`: the chat panel: draft tabs, send once, pin, retry, stop, errors, context polling, forks.
- `packages/frontend/core/src/blocksuite/ai/utils/answer-to-note.spec.ts`: citations to links, the Sources list, the derived title.
- `packages/frontend/core/src/components/hooks/notesgraph/__tests__/generated-title.spec.ts`: the title taken from a model's reply.
- `packages/frontend/core/src/blocksuite/ai/components/ai-chat-input/dictation.spec.ts`: dictating into the chat box and "scratch that".
- `packages/frontend/core/src/modules/ai-local/services/local-copilot-client.spec.ts`: the note's id and 30,000 characters given to a device.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/byok/index.spec.tsx`: the key settings screen: locked state, test before save, reorder, coverage.
- `packages/frontend/apps/electron/test/main/byok-storage.spec.ts`: device keys stored encrypted and not written without secure storage.

## Related specs

- `agents/on-device-ai`: the browser model that answers the same chat, actions and "Generate title" when the AI backend is `local`.
- `mcp/mcp-read-and-search`: the outline and section reading that `doc_outline` and `doc_read_section` share with the MCP tools, and the search filter syntax.
- `mcp/mcp-server`: the MCP endpoint served from the same server module.
- `platform/search-index-and-embeddings`: embeddings, workspace indexing and matching context by meaning; the search tools' index.
- `capture/research`: the web research service behind `web_search` and `web_crawl`.
- `inherited/blob-storage-and-quota`: the blob quota checked when a chat image is stored.
- `inherited/admin-and-billing`: plans and subscriptions that set the quota and unlock pro models and BYOK.
- `inherited/accounts-workspaces-sharing`: the workspace and note permissions checked here.
- `agents/agent-run-lifecycle`: the short device job that answers a page chat turn.
- `notes/voice-dictation`: the speech recognizer and the spoken-edit rules the chat box uses.
- `platform/feature-flags`: the `enable_page_chat_on_device` flag.
- `apps/desktop-app`: the desktop app that keeps device keys and records audio for transcription.

## Requirements with no test

- Who may use AI in a workspace: the empty lists with no workspace id.
- Looking up one session by id: the unknown id and the missing workspace id.
- One session change at a time.
- Updating a session: the "No valid fields" refusal and the refusal to change an action session through the mutation.
- Cleaning up sessions: the empty list.
- Uploaded chat images are normalised.
- Reply streams: the `ping` every 5 seconds.
- Stream parameters.
- A reply cut off by the client.
- Tool switches from the client: only the `doc_list` half is tested.
- Reading a note by tool.
- Outline and section reading tools.
- Workspace search tools: the permission and filter errors.
- Writing and attachment tools: `doc_compose` and the fence removal of `code_artifact`.
- An action session takes one message.
- Action streams: an action with no result form.
- Chat image links.
- Photo search: the missing-key error.
- Following a transcription task.
- Reordering and removing provider keys: reordering is tested; delete, clear and the refusal for device storage are not.
- Custom provider endpoints: the refusal on a hosted server; the stored form is tested.
- Inline AI actions.
- Inline AI actions on code and images.
- The client gives up on a silent stream.
- Attachments from the composer.
- Errors the chat shows.
- Chat preferences kept in the browser.
- Generating a title for an untitled note: the reply cleaning is tested; when the item shows and its notices are not.
- Page chat answered by a device: the picker and the flag; what a device is told is tested.

## Open questions

- `config.ts` defines `copilot.enabled`, `copilot.byok.enabled`, `copilot.byok.allowedProviders` and `copilot.byok.allowCustomEndpoint`. No server code reads them: the module always loads, BYOK is always available to entitled workspaces, the provider list is fixed in code, and custom endpoints follow whether the server is self-hosted. Should the keys work or go?
- Creating a chat reuses any session the user has for the same workspace and note, in no stated order, deleted ones included; when the one found is deleted the create fails with the session-deleted error instead of making a new session. Is that intended?
- A comment in `provider/prompt.ts` says the client's prompt list is synced by hand with a server migration file; the server now reads prompts from the built-in catalog in the native package. The lists can drift.
- `byokSettings` always reports `localStorageSupported: false`, while the desktop app stores device keys and leases them. What is the field for?
- The chat prompt lists `docCreate`, `docUpdate` and `docUpdateMeta`, which exist only in development and canary builds. Is the release behaviour, a chat that cannot write notes, the intended one?
- Outside a production build a chat image is handed out as a `data:` URL, so a stored message holds the whole image. Is that only for development?
- Every image sent from the composer is resized to 1,024 pixels on its longer edge, which enlarges small images. Should small images be left alone?
- On a self-hosted server a pro model cannot be picked without an AI subscription and no notice says why, while the server gates pro models only where payments are on.
- The transcription, settings, provider and prompt tests under `packages/backend/server/src/__tests__/copilot/` were opened only where this file lists them; a requirement listed as untested may have a test this pass did not open.
