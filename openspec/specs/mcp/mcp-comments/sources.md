# mcp-comments: sources

## Code

- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: the four tools (`readComments`, `replyToComment`, `commentOnText`, `withdrawComment`), `markFor` and `runLineage`, and the write gate that decides which are listed.
- `packages/backend/server/src/plugins/copilot/mcp/comments.ts`: a comment's text from its stored snapshot (`commentText`), the content of what an agent writes (`replyContent`, `draftText`), the agent mark (`agentMark`) and `awaitsVerdict`.
- `packages/backend/server/src/core/doc/text-edit.ts`: `anchorComment` and `unanchorComment`, and the rules for finding a quote (`startsOf`, `pick`).
- `packages/backend/server/src/core/doc/writer.ts`: `readDocBinary` and `editDoc`, which read the note and push the anchor change.
- `packages/backend/server/src/models/comment.ts`: how comments and replies are stored, listed (newest first, 100 at most, replies oldest first) and soft-deleted.
- `packages/backend/server/src/core/comment/realtime.ts`: `publishCommentChanged` and the `comment.changed` topic.
- `packages/backend/server/src/plugins/copilot/mcp/untrusted.ts`: the `untrusted_comment` and `untrusted_note` tags.
- `packages/backend/server/src/plugins/copilot/mcp/secret-guard.ts`: `guardSecrets`, called on reply and comment text.
- `packages/backend/server/src/env.ts`: `mcpWriteToolsEnabled`, which reads `NOTESGRAPH_MCP_WRITE_TOOLS`.

## Tests

- `packages/backend/server/src/__tests__/copilot/mcp-comments.spec.ts`: `read_comments` (open and resolved, wrapped text and quote, a hidden note) and `reply_to_comment` (reply, signature, resolve, nothing to do, a hidden comment).
- `packages/backend/server/src/__tests__/copilot/mcp-comment-on-text.spec.ts`: `comment_on_text` over a real note: the anchor, a repeated quote, `occurrence`, a missing quote, and the comment taken back when the quote went.
- `packages/backend/server/src/__tests__/copilot/mcp-comment-verdict.spec.ts`: severity, `awaitsVerdict`, the refusal to resolve before a verdict, `withdraw_comment` and whose suggestion a run may withdraw.
- `packages/backend/server/src/__tests__/copilot/mcp-over-memory.ts`: the helper the last two specs run the tools over.

## Related specs

- `mcp/mcp-server`: the endpoint, the write gate, the `X-NotesGraph-Run` header that names the calling run, the secret guard, the untrusted-text tags and the refusal of unknown and invalid arguments.
- `inherited/accounts-workspaces-sharing`: comments as people make, edit and resolve them in the app, and the `Doc.Comments.*` rights.
- `mcp/mcp-write`: the tools that change a note's text; an agent uses them to act on a comment.
- `agents/agent-run-lifecycle`: follow-up runs and moved runs, which decide whose suggestion a run may withdraw.

## Requirements with no test

- Reading comments is always offered and changing them needs the write tools: every test turns the write tools on; no test lists the tools with them off.
- read_comments lists a note's comment threads, newest first: the order of comments and replies, the `unknown` author and replies' fields. The tests stub the comment model.
- read_comments reads at most the newest 100 comments.
- reply_to_comment replies, resolves, or both: the `replied` and `resolved` fields of the answer, and a reply to a comment that is already resolved.
- A reply is the user's, signed with the agent's name: the `AI agent` default and the run id on a reply (the run id is tested only on a suggestion).
- reply_to_comment needs the comment in this workspace and the rights to comment: a comment of another workspace, and a user without `Doc.Comments.Create` or `Doc.Comments.Resolve`.
- An agent cannot resolve a suggestion no person has judged: the message's wording.
- The quote must be exact, inside one block and unambiguous: an `occurrence` past the last match or below 1, and a quote that spans two blocks.
- comment_on_text needs the right to comment on the note.
- withdraw_comment deletes the caller's own unjudged suggestion: the "not found" refusals.
- A withdrawal stands even when the anchor cannot be removed.
- Secrets in comment text are refused before anything is written.
- A changed thread is announced to open editors (the tests build the provider with no publisher).

## Open questions

- `reply_to_comment` stores the reply before it checks `Doc.Comments.Resolve`, so a user who may comment but not resolve gets an error for a reply that was stored, and `comment.changed` is not published for it. Should both rights be checked before anything is written?
- `withdraw_comment` checks only `Doc.Comments.Read` before it deletes; it relies on the comment being the calling user's own. Should it also need a right to delete comments?
- A comment made outside a run is the caller's own by agent name alone, and the name is whatever the caller passes. Two sessions of one user that use the same name can withdraw each other's suggestions. Is that acceptable?
- `read_comments` reads the 100 newest comments and filters resolved ones afterwards, with no way to page. On a note with more than 100 comments, older open ones cannot be read through MCP. Is a paging argument wanted?
- When removing the anchor fails after a withdrawal, only a server log line records it; the anchor stays until an editor drops it. Should the answer say so?
