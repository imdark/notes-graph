# mcp-server: sources

## Code

- `packages/backend/server/src/plugins/copilot/mcp/controller.ts`: the HTTP endpoint: `POST`, the 405 for `GET` and `DELETE`, the `default` throttler, the `x-notesgraph-run` and `x-notesgraph-read-only` headers, batch limit, JSON-RPC validation, `initialize`, `ping`, `tools/list`, `tools/call` and their error codes, which notifications still get an error, the abort on a closed connection.
- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: builds the tools for one caller and workspace: the `Workspace.Read` check, the wrapper that refuses aborted calls, unknown arguments and invalid values (in that order), the 24 tools offered either way, the write switch and the tools behind it, the read-only set and which runs get it, the run's stamp links, the write-target guard and where each tool calls it, the arguments each tool passes to the secret check, and the untrusted wrapping in each tool.
- `packages/backend/server/src/plugins/copilot/mcp/tool-tiers.ts`: which tools read and which write, whether a write is destructive or idempotent, what is assumed of an automation, and the four annotations made from that.
- `packages/backend/server/src/plugins/copilot/mcp/write-targets.ts`: the rules for what a limited run may change, the `docId#blockId` form of a created block, the refusal text.
- `packages/backend/server/src/plugins/copilot/mcp/attribution.ts`: the markdown stamp line, its refresh in place, the `agent run` and `started from` links.
- `packages/backend/server/src/plugins/copilot/mcp/secret-guard.ts`: the placeholder rules, the refusal text, the "already in the note" rule.
- `packages/backend/server/src/base/utils/secret-patterns.ts`: the secret patterns and their labels (`guard`, `label`).
- `packages/backend/server/src/plugins/copilot/mcp/untrusted.ts`: the `untrusted_note`, `untrusted_comment` and `untrusted_slack` tags, the nonce, the explanation text.
- `packages/backend/server/src/plugins/copilot/mcp/unknown-arguments.ts`: the unknown-argument error line, the nearest-name suggestion, the 60-character cut, the text for a tool with no arguments.
- `packages/backend/server/src/plugins/copilot/mcp/result-cap.ts`: the size limit of a result and its setting, the cut, the closing tag added after it, the hint for each tool.
- `packages/backend/server/src/env.ts`: `NODE_ENV`, `NOTESGRAPH_ENV` and `NOTESGRAPH_MCP_WRITE_TOOLS`, read for the write switch.
- `packages/backend/server/src/core/auth/guard.ts`: the sign-in check every non-public endpoint gets: session cookie, bearer token, personal access token; which of them put a session on the request.
- `packages/backend/server/src/base/throttler/index.ts`: how a throttled endpoint counts requests, per session id or client address, and when it is skipped.
- `packages/backend/server/src/base/throttler/config.ts`: the `throttle.enabled` and `throttle.throttlers.default` defaults (120 per 60 000 ms).
- `packages/backend/server/src/base/throttler/decorators.ts`: the `default` throttler applies to signed-in callers too.
- `packages/backend/server/src/base/utils/request-tracker.ts`: what identifies a caller for the throttler: the session id, else the client address.
- `packages/backend/server/src/models/registry-job.ts`: the job read for the run header and the list of created targets kept on it.
- `packages/backend/server/src/plugins/registry/agent-profiles.ts`: the access levels `read`, `write`, `manage`, `full`; the tools a run at `read` may call, taken from `tool-tiers.ts`.
- `packages/backend/server/src/plugins/registry/agent-memory-facts.ts`: the titles `Agent memory` and `Agent lessons`, and how the notes linked from them are found.
- `packages/backend/server/src/core/doc/text-edit.ts`: the stamp block added by `replace_text`, `link_code_mentions` and `delete_blocks`.
- `packages/backend/server/src/core/doc/effect.ts`: an edit that changes nothing, which is not written and so not stamped.
- `packages/common/native/src/doc_parser/write/task.rs`: the stamp block added by `update_block`, refreshed in place.
- `tools/agent-runner/src/run-job.ts`: the runner side: sends `X-NotesGraph-Run` with the job id and a bearer token to this endpoint.

## Tests

- `packages/backend/server/src/__tests__/copilot/mcp-tool-tiers.spec.ts`: posts to the controller over HTTP: the four annotations on every tool, the read-only set for a run at `read` (with "Allow all" too) and for the header, the full set for other callers, `Tool not found` for a write tool, a `read` profile allowing exactly the tools offered.
- `packages/backend/server/src/__tests__/copilot/mcp-write-targets.spec.ts`: the write-target guard through the tools: refusals off target, a run on a task block, a run on a whole note, created notes and blocks, memory notes, full access and "Allow all", every level below full that may write.
- `packages/backend/server/src/__tests__/copilot/mcp-run-attribution.spec.ts`: the stamp line and its links for a run with a block, a run with no note, no run, another workspace's run, an unknown id; refresh in place; links on `update_block`.
- `packages/backend/server/src/__tests__/copilot/mcp-unknown-arguments.spec.ts`: the unknown-argument refusal, the suggestion for a misspelling, a wrong case and an underscore, several unknown keys, every tool refusing `not_a_parameter`, the one-line limit.
- `packages/backend/server/src/__tests__/copilot/mcp-result-cap.spec.ts`: the cut between characters, the hints, the closing tag, images, the setting, a cut `doc_outline`, a script's uncut read.
- `packages/backend/server/src/__tests__/copilot/mcp-untrusted.spec.ts`: `read_document` wraps a note that holds a forged closing tag, with a new nonce on each read.
- `packages/backend/server/src/__tests__/copilot/mcp-untrusted-blocks.spec.ts`: `search_blocks` and `list_blocks` wrap `text` and `trail`, not ids, and skip unreadable notes.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/untrusted.spec.ts`: the tag format, a fresh nonce per result, a fake closing tag, Slack results.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/secret-guard.spec.ts`: each secret kind, the texts that are not secrets, the refusal text, a secret already in the note.
- `packages/backend/server/src/__tests__/copilot/mcp-append-section.spec.ts`: a write tool refusing a line that holds an API key, writing nothing.
- `packages/backend/server/src/__tests__/copilot/mcp-replace-text.spec.ts`: `replace_text` stamps the note and refreshes its own stamp on a second edit.
- `packages/backend/server/src/__tests__/copilot/mcp-edit-effect.spec.ts`: a write that changes nothing pushes nothing, not even the stamp.
- `packages/backend/server/src/__tests__/copilot/mcp-read-url.spec.ts`: a tool answering `isError` for an argument outside its limits.
- `packages/backend/server/src/__tests__/copilot/mcp-over-memory.ts`: the test helper that runs the real tools over a note kept in memory, with the write switch on.
- `packages/backend/server/src/__tests__/nestjs/throttler.spec.ts`: the throttler in general, not this endpoint.
- `tools/agent-runner/src/__tests__/runner.spec.ts`: the runner sends the run header.

## Related specs

- `mcp/mcp-read-and-search`: the 19 tools that read, and what each returns inside the wrapping.
- `mcp/mcp-write`: the tools that change notes, their permissions, and stale-write protection.
- `mcp/mcp-comments`: the comment tools, which use the `untrusted_comment` wrapping and the secret check.
- `mcp/mcp-create-content`: canvas, diagram, widget, attachment, flashcard and plugin tools behind the same switch; its block-adding tools leave the same stamp.
- `mcp/mcp-agent-control`: the tools that start and follow agent runs and automations.
- `notes/bulk-note-edits`: `propose_note_edits` and `note_edit_status`, behind the same switch.
- `platform/access-tokens`: the personal access tokens MCP clients sign in with.
- `runners/cloud-agent-runner`: the runner that sends the run header.
- `runners/runner-credentials-and-guards`: the runner-side limits on which tools a run may call at each access level.
- `agents/agent-run-lifecycle`: the registry jobs the run header names.
- `agents/agent-memory-and-rules`: the "Agent memory" and "Agent lessons" notes.
- `inherited/accounts-workspaces-sharing`: the permissions (`Workspace.Read`, `Doc.Read`, `Doc.Update`) the tools check.

## Requirements with no test

- One stateless endpoint per workspace: a test posts to the controller, but through its own route, so the path, the 405s and the sign-in are not tested.
- Only a signed-in caller who may read the workspace: neither the 401 nor the 500 for a caller without `Workspace.Read` is tested; the tool tests stub the permission check.
- Request rate limit: not tested for this endpoint.
- Message validation: not tested.
- Batches of up to 20 messages: not tested.
- Notifications get no response: not tested.
- Initialize and ping: not tested.
- Tool calls: `Tool not found` is tested; `Invalid params` and the `-32001` answer are not.
- A dropped connection stops the work: not tested.
- Write tools are behind a server switch: tests turn the switch on; none checks that the tools are absent with it off, or the `NODE_ENV` and `NOTESGRAPH_ENV` cases.
- Tools offered with the switch off: not tested.
- Which arguments the secret check reads: only the `lines` of `append_to_section` are tested through a tool; the other arguments, and the ones that are not read, are not.
- Which results are wrapped: the wrapping in `read_section` and `semantic_search` is not tested; `read_document`, `search`, `search_blocks` and `list_blocks` are.

## Open questions

- `docs/reference/agents-on-blocks.md` and `docs/reference/ruflo-research.md` speak of 15 MCP tools; the server builds more than 40. The spec follows the code.
- A comment in `provider.ts` says every MCP write is stamped. `update_task`, `append_to_section`, `file_task` on an existing journal page, `link_document`, `update_document_meta` and `delete_document` leave no stamp. Is that intended?
- A caller without `Workspace.Read` gets HTTP 500 `Internal error`, because the permission failure is caught by the handler for unexpected errors. Should it be a 403 or 404?
- The rate limit counts personal access token callers by client address, so every agent run on one machine shares 120 requests a minute; a comment in the throttler says that sharing is what it means to avoid.
- A `tools/call` notification with bad `params`, an unknown tool name or a tool that throws still gets an error response with `id` null, where JSON-RPC expects no response to a notification.
- Four tools that only read (`list_plugins`, `note_edit_status`, `agent_run_status`, `catch_up`) are offered only with the write switch on. Intended?
- Mismatch with `workflow: notes/journal-tasks`, `notes/notes-cli` and `notes/debt-ledger`: wf's own commands send the run header, so inside a limited run the write-target guard refuses them on notes and lines that are not the run's: the journal line does not follow the task, and `wf notes edit` and `wf debt` fail.
