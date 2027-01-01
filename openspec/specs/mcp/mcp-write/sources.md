# mcp-write: sources

## Code

- `packages/backend/server/src/plugins/copilot/mcp/provider.ts`: every tool in this spec: arguments and limits, permission checks, the order of the secret check and the write-target check, answers and error texts, each tool's failure lead-in, the missing-`baseRevision` warning.
- `packages/backend/server/src/core/doc/writer.ts`: the writes behind the tools: create, update with the `baseRevision` check, rename, trash, task update, block update, text replace, code links, block delete, insert under a heading, link; the unsupported-markdown message; the last-editor record and the push of each change to sync.
- `packages/backend/server/src/core/doc/revision.ts`: the 16-character revision of a note.
- `packages/backend/server/src/core/doc/effect.ts`: what an edit added, removed and changed, without the stamp; the `changes` summary.
- `packages/backend/server/src/core/doc/text-edit.ts`: `replace_text` and `delete_blocks`: matching, `occurrence`, kept formatting, the refusals, the stamp block; `link_code_mentions`: which code spans it links.
- `packages/backend/server/src/core/doc/blocksuite-headless.ts`: inserting to-dos under a heading, the heading match, where a section ends, the link block of `link_document`.
- `packages/backend/server/src/plugins/copilot/mcp/journal.ts`: the journal date format, today in UTC, the outline of a new journal page.
- `packages/backend/server/src/plugins/copilot/mcp/journal-file.ts`: filing a task under a journal section, making a missing section and its `todos:` list, the task-line marker rules, the project name match, the `#repo` tag.
- `packages/backend/server/src/plugins/copilot/mcp/attribution.ts`: the stamp put at the end of a created or rewritten note.
- `packages/common/native/src/doc_parser/write/update.rs`: the block-by-block diff of `update_document`, the title left alone, blocks markdown cannot express kept, the block limit on both sides and the limit on their product.
- `packages/common/native/src/doc_parser/write/create.rs`: building a new note from markdown.
- `packages/common/native/src/doc_parser/write/task.rs`: `update_task` (the status names, `@agent`, `STARTED` and `CLOSED` dates, notes, the kinds of block it takes) and `update_block` with its stamp.
- `packages/common/native/src/doc_parser/markdown/delta.rs`: a text's formatting as markdown, with code inside a link.
- `packages/common/native/src/doc_parser/markdown/parser.rs`: the 200 000-byte and 2 000-block limits and the markdown kinds that are refused, with the HTML that is let through.

## Tests

- `packages/backend/server/src/__tests__/copilot/mcp-stale-write.spec.ts`: a stale `update_document` refused, the edit landing after a new read, the answer's revision, the warning with no `baseRevision`, `update_block` keeping a paragraph added meanwhile.
- `packages/backend/server/src/__tests__/copilot/mcp-edit-effect.spec.ts`: `changes`, `added`, `removed`, `changed`; no change writes nothing; the stamp not counted; `update_block` twice with the same text; what the `message` says after a write, without a `baseRevision` and when nothing changed; `update_block` on an unknown block.
- `packages/backend/server/src/__tests__/copilot/mcp-replace-text.spec.ts`: bold and link kept, mentions, a miss, a repeated match and `occurrence`, the stamp refreshed, text after an emoji.
- `packages/backend/server/src/__tests__/copilot/mcp-link-code-mentions.spec.ts`: code spans linked in paragraphs, nested items and table cells, formatting kept, spans left alone, one block only, a second call, the stamp, refused addresses, the markdown read back.
- `packages/backend/server/src/__tests__/copilot/mcp-delete-blocks.spec.ts`: blocks deleted and the rest untouched, nested blocks, unknown ids and container blocks, typing meanwhile, a note's last block.
- `packages/backend/server/src/__tests__/copilot/mcp-delete-document.spec.ts`: trash and already trashed; the workspace id, a journal day and a note the caller cannot trash refused.
- `packages/backend/server/src/__tests__/copilot/mcp-append-section.spec.ts`: `append_to_section` inserts without rewriting, returns block ids, refuses unknown notes and secrets.
- `packages/backend/server/src/__tests__/copilot/mcp-write-targets.spec.ts`: `create_document`, `update_task`, `update_document_meta`, `file_task` and the others called by an agent run, over stand-in writers.
- `packages/backend/server/src/__tests__/copilot/mcp-over-memory.ts`: the helper that runs the real tools and writer over a note kept in memory.
- `packages/backend/server/src/core/doc/__tests__/revision.spec.ts`: a revision changes with every change and is the same for the same content.
- `packages/backend/server/src/core/doc/__tests__/insert-under-heading.spec.ts`: where appended lines go: an empty to-do filled, after a section's items, a missing heading before Inbox or at the end, links, journal sections, the block ids returned.
- `packages/backend/server/src/core/doc/__tests__/blocksuite-headless.spec.ts`: the link paragraph that `link_document` adds, with the note's other paragraphs untouched.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/journal.spec.ts`: the outline of a new journal page, the date format, today in UTC.
- `packages/backend/server/src/__tests__/copilot/mcp-file-task.spec.ts`: the section `file_task` picks from a `#repo` tag, a project or neither, and the refusal of an unknown project.
- `packages/backend/server/src/plugins/copilot/mcp/__tests__/journal-file.spec.ts`: a task under its project, nothing else changed, the heading match, a missing section, Inbox, the task-line markers.
- `packages/common/native/src/doc_parser/write/update.rs`: the tests in the file: the diff, the title left alone, databases kept when a journal is written back, a block another client adds meanwhile, the size and unsupported-markdown refusals.
- `packages/common/native/src/doc_parser/write/task.rs`: the tests in the file: status changes, `@agent`, `STARTED` and `CLOSED` dates, notes, a single `STARTED` date, `update_block` and its stamp.

## Related specs

- `mcp/mcp-server`: the write switch, the stamp and its run links, the limits on what an agent run may change, the secret check and the arguments it reads, unknown arguments.
- `mcp/mcp-read-and-search`: `read_document` and `read_section`, which return the revision to pass as `baseRevision`.
- `mcp/mcp-comments`: suggesting a change as a comment instead of making it.
- `mcp/mcp-create-content`: tools that add diagrams, widgets, files and flashcards to a note.
- `notes/bulk-note-edits`: `propose_note_edits`, for edits a person approves first.
- `notes/journal`: journal days and their sections in the app.
- `notes/task-lines`: task statuses, `STARTED` and `CLOSED` dates, tags and properties as the editor shows them.
- `notes/projects-and-boards`: projects, whose names `file_task` matches, and the `todos:` lists.
- `agents/task-claims`: how a task counts as taken by an agent run.
- `inherited/local-first-sync`: how a change merged on the server reaches open editors.
- `inherited/doc-organization`: the trash, and the workspace's list of notes.
- `inherited/accounts-workspaces-sharing`: the `Workspace.CreateDoc`, `Doc.Update`, `Doc.Trash` and `Doc.Read` permissions.
- `platform/notes-api`: the HTTP API that writes notes with the same writer.

## Requirements with no test

- Each write needs the caller's permission on the note: tested for `append_to_section` and `delete_document`; not for the other tools, nor for the `file_task` answer.
- A failed write says which tool failed: only the `update_block` lead-in is tested.
- Create a note: the title rules and the dropped first heading are not tested; a test calls the tool over a stand-in writer.
- Markdown limits: the native limits are tested; the `can't represent yet` message is not.
- Size limits of a rewrite: neither the limit on a note that already holds more than 2 000 blocks nor the limit on the product is tested.
- Get or make a day's journal: the tool is not tested; the page outline and the date are.
- Rename a note: only its write-target check is tested, over a stand-in writer.
- Move a task's status on: the native change is tested for `in-progress`, `done` and `todo`; the other names for in-progress and the custom keyword rules are not.
- What update_task takes and answers: the tool's answer and its refusals are not tested; a test calls the tool over a stand-in writer.
- Link a note under another: the tool and its two permission checks are not tested; the link paragraph is.
- Other clients see each write at once: the push to sync and the last-editor record are not tested through the tools.

## Open questions

- A comment in `provider.ts` says every MCP write is stamped, and `effect.ts` calls the stamp "the line every MCP write refreshes". `update_task`, `append_to_section`, `file_task` on an existing page, `link_document`, `update_document_meta` and `delete_document` add none.
- `delete_document` lists an `agent` argument and never uses it.
- `append_to_section` uses `agent` only for the secret check.
- The descriptions of `append_to_section` and `file_task` list the fields they return without `success`, which both answers carry.
- `create_document` puts the title as given into its `message`, not the cleaned title it stored.
- A journal page that `ensure_journal` or `file_task` makes is not recorded as created by the agent run, so a limited run cannot rewrite the page it just made; only the task block it filed is its own. Intended?
- `ensure_journal` looks only for a journal the caller may read. When a day's journal exists but the caller cannot read it, a second note with the same date title is made.
- `update_document` refuses a note that already holds more than 2 000 blocks, whatever the edit, so such a note can only be changed with the block-level tools.
- The markdown size limit is named in characters in the code but counted in bytes, so text with non-ASCII characters hits it sooner.
- The description of `update_task` names `todo`, `in-progress`, `done` and custom keywords; the code also takes `inprogress` and `doing` for in-progress.
- When `file_task` makes the day's journal and then fails, for instance because the caller may not update it, the new journal page stays.
- `delete_document` does not record the caller as the note's last editor: it changes the workspace's list of notes, not the note.
- Most tools run the secret check before the permission check, so a caller learns that a text looks like a secret even for a note it cannot see; `update_document` checks permission first.
- Mismatch with `workflow: notes/notes-cli` and `notes/debt-ledger`: `update_document` guards against a stale write only when `baseRevision` is passed; wf never passes it and drops the `warning`, so text added to the note between wf's read and its write can be deleted without a word.
- Mismatch with `workflow: notes/debt-ledger`: a task status set in the app or with `update_task` is read back as a checkbox followed by the status (``- [ ] [-] `path:line` …``), and a line written as `- [-] …` comes back as a `* ` bullet, while `wf debt` keeps a status only from a line of the form `- <status> ` followed by the path in backticks. Every status but a plain checkbox is lost on the next run.
- Mismatch with `workflow: notes/debt-ledger`: `wf debt` puts a code comment's text in the note's markdown as it is, so one marker that holds an HTML element such as `<div>`, or text that looks like a secret, or a ledger over the size limits, has the whole write refused.
