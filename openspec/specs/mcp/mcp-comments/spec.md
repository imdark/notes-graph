# mcp-comments Specification

## Purpose
The MCP tools an agent uses on a note's comment threads: `read_comments` reads them, `reply_to_comment` answers or resolves one, `comment_on_text` starts a thread on a quoted span as a draft suggestion, and `withdraw_comment` takes such a suggestion back. An agent writes as the user it works for, so what it writes carries a mark that says an agent wrote it. The endpoint, the write gate, the secret guard and the untrusted-text tags are specified in `mcp/mcp-server`; comments as people use them in the app are in `inherited/accounts-workspaces-sharing`.

## Requirements

### Requirement: Reading comments is always offered and changing them needs the write tools

The workspace MCP server SHALL list `read_comments` for every caller, and SHALL list `reply_to_comment`, `comment_on_text` and `withdraw_comment` only where the MCP write tools are on (see `mcp/mcp-server`).

#### Scenario: write tools are on

- **WHEN** the server runs with `NOTESGRAPH_MCP_WRITE_TOOLS=true` and a client lists the tools
- **THEN** `read_comments`, `reply_to_comment`, `comment_on_text` and `withdraw_comment` are all listed

#### Scenario: write tools are off

- **WHEN** a server runs without `NOTESGRAPH_MCP_WRITE_TOOLS=true`, `NODE_ENV=development` or `NOTESGRAPH_ENV=dev`, and a client lists the tools
- **THEN** `read_comments` is listed and the other three are not

### Requirement: read_comments lists a note's comment threads, newest first

`read_comments {docId, includeResolved?}` SHALL answer one JSON text `{docId, untrusted, comments}` with the note's comments that are not deleted, newest first. Each has `id`, `author` (the writer's public name, or `unknown`), `createdAt`, `resolved`, `text`, and `replies` oldest first, each with `author`, `createdAt` and `text`. Resolved comments SHALL be left out unless `includeResolved` is true.

#### Scenario: open comments only

- **WHEN** note `d1` has an open comment `c1` by user `u1` and a resolved comment `c2`, and `read_comments` is called with `docId: "d1"`
- **THEN** the answer has one comment, with `id: "c1"`, `author` set to the public name of `u1`, and `resolved: false`

#### Scenario: resolved comments are asked for

- **WHEN** the same note is read with `includeResolved: true`
- **THEN** the answer has both comments

### Requirement: read_comments reads at most the newest 100 comments

`read_comments` SHALL read only the note's 100 newest comments that are not deleted, each with all of its replies, and SHALL leave the resolved ones out of those 100 afterwards. Older comments are not returned, and the answer does not say that any were left out.

#### Scenario: a note with 120 open comments

- **WHEN** a note has 120 open comments and `read_comments` is called for it
- **THEN** the answer has the 100 newest and none of the 20 oldest

#### Scenario: open comments older than 100 resolved ones

- **WHEN** a note's 100 newest comments are resolved, 5 older ones are open, and `read_comments` is called without `includeResolved`
- **THEN** `comments` is empty

### Requirement: read_comments needs the right to read the note's comments

`read_comments` SHALL refuse with "Doc with id <docId> not found." unless the calling user has `Doc.Comments.Read` on the note.

#### Scenario: a note the user cannot read

- **WHEN** `read_comments` is called for note `d2`, whose comments the user may not read
- **THEN** the result is an error

### Requirement: Comment text and quotes come wrapped as untrusted text

In the `read_comments` answer, the `text` of each comment and reply SHALL be its paragraphs, one per line, inside `untrusted_comment` tags, and `quote` (the text the comment is anchored to, present only when the comment has one) SHALL be inside `untrusted_note` tags. Each tag pair carries its own nonce, made for that answer, and `untrusted` SHALL hold the explanation of the comment tags followed by the explanation of the note tags, each naming its nonce (see `mcp/mcp-server`).

#### Scenario: a comment with two paragraphs on a quote

- **WHEN** a comment says "Make this shorter" and "and cite it" in two paragraphs and is anchored to the text "Long para"
- **THEN** its `text` is `<untrusted_comment nonce="N">`, the two lines, then `</untrusted_comment nonce="N">`, its `quote` is "Long para" between `untrusted_note` tags with another nonce, and both nonces appear in `untrusted`

### Requirement: read_comments marks what an agent wrote and what awaits a verdict

A comment or reply written through these tools SHALL be listed with `agent` (the agent's name), and a suggestion made with `comment_on_text` also with its `severity`. A comment SHALL be listed with `awaitsVerdict: true` only while it carries an agent's severity, is not resolved, and every reply to it is an agent's. A comment or reply whose stored content has no agent mark SHALL be read as a person's.

#### Scenario: a suggestion nobody has judged

- **WHEN** agent `bot` makes a suggestion with severity `high` and the note's comments are read
- **THEN** the comment has `agent: "bot"`, `severity: "high"` and `awaitsVerdict: true`

#### Scenario: an agent's reply is not a verdict

- **WHEN** an agent replies to that suggestion with `reply_to_comment` and the comments are read again
- **THEN** `awaitsVerdict` is still true

#### Scenario: a person replies

- **WHEN** the user replies to the suggestion in the app and the comments are read again
- **THEN** the comment has no `awaitsVerdict`

### Requirement: reply_to_comment replies, resolves, or both

`reply_to_comment {commentId, text?, resolve?, agent?}` SHALL add a reply when `text` is not blank, SHALL mark the comment resolved when `resolve` is true, and SHALL answer `{success: true, commentId, replied, resolved}`, where `resolved` is also true for a comment that was resolved already. With a blank `text` and no `resolve` it SHALL refuse with "Give a reply text, resolve: true, or both." and change nothing.

#### Scenario: reply and resolve in one call

- **WHEN** `reply_to_comment` is called with `commentId: "c1"`, `text: "Shortened it."` and `resolve: true`
- **THEN** one reply is added to `c1` and `c1` is resolved

#### Scenario: nothing to do

- **WHEN** `reply_to_comment` is called with only `commentId: "c1"`
- **THEN** the result is an error and no reply is added and nothing is resolved

#### Scenario: a reply to a comment that is already resolved

- **WHEN** `reply_to_comment` is called with `text: "Noted."` and no `resolve` on a resolved comment
- **THEN** the reply is added, the comment stays resolved, and the answer has `replied: true` and `resolved: true`

### Requirement: A reply is the user's, signed with the agent's name

A reply SHALL be stored as written by the calling user's account, with one paragraph per line of `text` and a last line `— <agent>, via MCP`, where the name is `agent` with line breaks made spaces, or `AI agent` when it is absent or blank. Its content SHALL carry an agent mark with that name and, when the caller is an agent run of this workspace, the run's id.

#### Scenario: a signed reply

- **WHEN** user `user` calls `reply_to_comment` with `text: "Shortened it."` and `agent: "bot"`
- **THEN** the stored reply belongs to `user` and reads "Shortened it." then "— bot, via MCP"

### Requirement: reply_to_comment needs the comment in this workspace and the rights to comment

`reply_to_comment` SHALL refuse with "Comment with id <commentId> not found." when the comment does not exist or is deleted, belongs to another workspace, or is on a note where the user lacks `Doc.Comments.Read`. Adding the reply MUST need `Doc.Comments.Create` and resolving MUST need `Doc.Comments.Resolve`; a missing one fails the call with "Failed to reply to comment: <reason>". The reply is stored before the right to resolve is checked.

#### Scenario: a comment on a note the user cannot read

- **WHEN** `reply_to_comment` is called with `commentId: "c1"` and `text: "x"` by a user who may not read that note's comments
- **THEN** the error says the comment was not found, and no reply is added and nothing is resolved

#### Scenario: a user who may comment but not resolve

- **WHEN** a user with `Doc.Comments.Create` and without `Doc.Comments.Resolve` calls `reply_to_comment` with `text: "Done."` and `resolve: true`
- **THEN** the result is an error starting "Failed to reply to comment:", the reply is stored all the same, and the comment stays open

### Requirement: An agent cannot resolve a suggestion no person has judged

When `resolve` is true and the comment awaits a verdict (as `read_comments` marks it), `reply_to_comment` SHALL refuse with a message that starts "This is an agent's suggestion no person has judged yet, so it can't be resolved; nothing was posted." and SHALL post nothing, the reply text included. A reply without `resolve` SHALL still be added. Once a person has replied, the same call SHALL go through.

#### Scenario: closing a suggestion before the verdict

- **WHEN** an agent's suggestion has no person's reply and `reply_to_comment` is called on it with `text: "Done."` and `resolve: true`
- **THEN** the result is an error, no reply is stored and the comment stays open

#### Scenario: closing it after the verdict

- **WHEN** the user has replied to the suggestion and the same call is made again
- **THEN** it succeeds and the comment is resolved

### Requirement: comment_on_text starts a comment thread on a quoted span

`comment_on_text {docId, quote, text, severity, occurrence?, agent?}` SHALL create a comment on the note as the calling user, mark the quoted text as that comment's anchor, and answer `{success: true, docId, commentId, blockId}` with the block the quote is in. `quote` and `text` MUST NOT be empty, and `severity` MUST be `high`, `medium` or `low`; a call without them is refused and creates nothing.

#### Scenario: a comment on a phrase

- **WHEN** a note has the paragraph "The plan is due Friday for the team." and `comment_on_text` is called with `quote: "is due Friday"`
- **THEN** one comment is created for that note by the calling user, and the answer has its `commentId` and that paragraph's `blockId`

#### Scenario: no severity

- **WHEN** `comment_on_text` is called with `docId`, `quote` and `text` but no `severity`
- **THEN** the call fails and no comment is created

### Requirement: A suggestion is stored as a draft with its severity and signature

The comment's text SHALL be the robot emoji (U+1F916), a space, the severity with a capital first letter, a colon and the trimmed `text`, then a last line `— <agent>, via MCP` (`AI agent` when no name is given). Its stored content SHALL keep `quote` as the preview shown with the thread and an agent mark with the name, the `severity` and, when the caller is an agent run of this workspace, the run's id.

#### Scenario: a medium suggestion

- **WHEN** `comment_on_text` is called with `text: "Is Friday still right?"`, `severity: "medium"`, `agent: "test-agent"` and `quote: "is due Friday"`
- **THEN** the comment reads the robot emoji and " Medium: Is Friday still right?" then "— test-agent, via MCP", its preview is "is due Friday", and its agent mark is `{name: "test-agent", severity: "medium"}`

#### Scenario: a run's suggestion

- **WHEN** the same tool is called by agent run `run-1` of the workspace with `agent: "bot"` and `severity: "high"`
- **THEN** the agent mark is `{name: "bot", run: "run-1", severity: "high"}`

### Requirement: The quote must be exact, inside one block and unambiguous

`comment_on_text` SHALL find `quote` as exact text inside one text block, counting matches in reading order from the top of the note. It SHALL refuse with "Failed to comment: <reason>" a quote that is not found, a quote found more than once when no `occurrence` is given, and an `occurrence` above the number of matches. An `occurrence` that is not a whole number of 1 or more is refused as invalid arguments. A refused call creates no comment and leaves the note as it was.

#### Scenario: a quote found twice

- **WHEN** "the team" appears in two paragraphs and `comment_on_text` is called with `quote: "the team"` and no `occurrence`
- **THEN** the error says it appears 2 times, no comment is created and the note is not written

#### Scenario: the second match is asked for

- **WHEN** the same call is made with `occurrence: 2`
- **THEN** the comment is anchored on "the team" in the second paragraph, "Ask the team about it."

#### Scenario: a quote the note does not have

- **WHEN** `comment_on_text` is called with `quote: "due Monday"` on a note without those words
- **THEN** the error says the quote is not in the note and no comment is created

#### Scenario: an occurrence past the last match

- **WHEN** "the team" appears 2 times and `comment_on_text` is called with `occurrence: 3`
- **THEN** the error says it appears 2 times, so there is no occurrence 3, and no comment is created

### Requirement: The anchor is a mark on the text that keeps its formatting

The anchor SHALL be the attribute `comment-<commentId>` set to true on exactly the quoted characters, as the editor anchors a comment a person makes. Formatting the text already has SHALL stay.

#### Scenario: a quote that is partly bold

- **WHEN** "due Friday" is bold in the note and a comment `c1` is made on "is due Friday"
- **THEN** the text carrying `comment-c1` is "is due Friday", and "due Friday" has both `bold` and `comment-c1`

### Requirement: A suggestion whose quote is gone before it is anchored is taken back

If the note changes after the comment is created and before its anchor is written, so that the quote can no longer be found, `comment_on_text` SHALL delete the comment it just created and fail the call.

#### Scenario: a person rewrites the paragraph meanwhile

- **WHEN** the paragraph holding "is due Friday" is rewritten by a person between the comment's creation and its anchoring
- **THEN** the result is an error and comment `c1` is deleted

### Requirement: comment_on_text needs the right to comment on the note

`comment_on_text` SHALL refuse with "Doc with id <docId> not found." unless the calling user has `Doc.Comments.Create` on the note, and also when the note has no stored content.

#### Scenario: a note the user may not comment on

- **WHEN** `comment_on_text` is called for a note where the user lacks `Doc.Comments.Create`
- **THEN** the result is the error "Doc with id <docId> not found." and no comment is created

### Requirement: withdraw_comment deletes the caller's own unjudged suggestion

`withdraw_comment {commentId, agent?}` SHALL delete a suggestion that is the caller's own and still awaits a verdict, SHALL take its `comment-<commentId>` anchor off the note's text, and SHALL answer `{success: true, docId, commentId}`. A comment that does not exist, is in another workspace, or is on a note whose comments the user may not read is refused with "Comment with id <commentId> not found."

#### Scenario: one of two suggestions is withdrawn

- **WHEN** agent `bot` made two suggestions on the same phrase and withdraws the first
- **THEN** only the second comment is left, and the text carries only the second comment's anchor

### Requirement: Only the caller's own suggestion can be withdrawn

A comment is the caller's own only when it carries an agent's severity, was written by the calling user's account, and either its mark names the calling run or a run that run goes on from (a follow-up, or a run moved to another device), or its mark names no run, no run of the workspace is calling, and `agent` (`AI agent` when absent) equals the mark's name. Any other SHALL be refused with "That comment isn't a suggestion of yours, so it stays. Answer it with reply_to_comment instead."

#### Scenario: the run that goes on from the writer

- **WHEN** run `run-2` continues `run-1`, and `run-2` withdraws a suggestion marked with `run-1`
- **THEN** the suggestion is deleted

#### Scenario: an earlier run, or an unrelated one

- **WHEN** `run-1` withdraws a suggestion marked with `run-2`, or `run-other` withdraws one marked with `run-1`
- **THEN** the call is refused and the comment stays

#### Scenario: no run is calling

- **WHEN** a caller that names no run, or names a run the workspace does not have, withdraws a suggestion marked with `run-1`
- **THEN** the call is refused and the comment stays

#### Scenario: a run calls for a suggestion made outside a run

- **WHEN** `run-1` withdraws a suggestion signed with the same agent name whose mark names no run
- **THEN** the call is refused and the comment stays

#### Scenario: a person's comment, another agent's, another user's, an edited one

- **WHEN** `bot` tries to withdraw a comment a person typed, a suggestion signed `other-bot`, a suggestion stored under another user's account, or a suggestion a person edited in the app (stored without its agent mark)
- **THEN** each call is refused, each comment stays and the note's anchors are unchanged

### Requirement: A judged suggestion cannot be withdrawn

`withdraw_comment` SHALL refuse the caller's own suggestion once it no longer awaits a verdict (a person replied to it, or it was resolved) with "The user has already given a verdict on that suggestion, so it stays. Answer it with reply_to_comment instead."

#### Scenario: a suggestion a person replied to or resolved

- **WHEN** `bot` tries to withdraw its suggestion after the user replied to it, or after it was resolved
- **THEN** the call is refused and the comment stays

### Requirement: A withdrawal stands even when the anchor cannot be removed

Once `withdraw_comment` has deleted the comment, it SHALL answer success and announce the change even if taking the anchor off the note's text then fails. The `comment-<commentId>` attribute stays on the text and the answer does not mention it. A failure before the comment is deleted SHALL fail the call with "Failed to withdraw comment: <reason>".

#### Scenario: the note cannot be written after the comment is deleted

- **WHEN** an agent withdraws its own unjudged suggestion and the write that removes the anchor fails
- **THEN** the answer is `{success: true, docId, commentId}`, the comment is deleted, and the text still carries its anchor

### Requirement: Secrets in comment text are refused before anything is written

`reply_to_comment` SHALL pass `text` and `agent`, and `comment_on_text` SHALL pass `text` and `agent`, through the secret guard of `mcp/mcp-server` before looking up the comment or the note. Text that looks like a credential SHALL be refused with the guard's message and nothing is written.

#### Scenario: a reply that carries an API key

- **WHEN** `reply_to_comment` is called with a `text` that holds what looks like an `sk-ant-` API key
- **THEN** the result is an error that starts "Refused: this text contains what looks like" and no reply is stored

### Requirement: A changed thread is announced to open editors

After `reply_to_comment`, `comment_on_text` or `withdraw_comment` succeeds, the server SHALL publish the realtime topic `comment.changed` for that `{workspaceId, docId}` with the payload `{changed: true}`, which the app's comment panel listens to. A call that is refused or fails SHALL publish nothing.

#### Scenario: an agent replies while the note is open

- **WHEN** `reply_to_comment` adds a reply to a comment on a note a person has open
- **THEN** `comment.changed` is published for that workspace and note

#### Scenario: a refused call

- **WHEN** `withdraw_comment` is refused because the comment is not the caller's own
- **THEN** nothing is published
