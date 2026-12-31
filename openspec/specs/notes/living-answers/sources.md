# living-answers: sources

## Code

- `packages/backend/server/src/plugins/living-answers/controller.ts`: the two routes and their permission checks.
- `packages/backend/server/src/plugins/living-answers/service.ts`: `LivingAnswerService`: `list`, `refresh`, the busy lock, retraction, `relatedNotes` (which notes are read), the unchanged check, the model call and the state it stores.
- `packages/backend/server/src/plugins/living-answers/answer.ts`: `questionTerms`, `excerpt`, `answerInput` (limits, masking, hash), `answerContent` (the model's input), `ANSWER_SCHEMA`, `parseAnswerReply` (which edits are kept).
- `packages/backend/server/src/plugins/living-answers/index.ts`: the module.
- `packages/backend/server/src/app.module.ts`: loads the module on servers of the `graphql` flavor only.
- `packages/backend/server/src/core/doc/living-answer.ts`: `readLivingAnswer` (the question, the Answer section, claims), `dropDeadCitations`, `editClaims`, `livingAnswerState` and `livingAnswerStateUpdate`.
- `packages/backend/server/src/core/doc/writer.ts`: `editDoc` (saves an edit as the caller and sets `updatedBy`), `readDocBinary`, `livingAnswerState`, `setLivingAnswerState`.
- `packages/backend/server/src/core/doc/root-entries.ts`: `rootDocEntries`, the workspace's note list without the trash.
- `packages/backend/server/src/plugins/registry/agent-memory-ops.ts`: `cites` and `plain`, the quote check.
- `packages/backend/server/src/plugins/copilot/mcp/secret-guard.ts`: `maskSecrets` and `findSecret`.
- `packages/backend/server/src/plugins/copilot/mcp/rrf.ts`: `fuseRanked`, how the search results are merged.
- `packages/backend/server/src/plugins/copilot/context/service.ts`: `matchWorkspaceDocs`, the search by meaning.
- `packages/backend/native/src/llm/assets/prompts/built-in.json`: the prompt "Answer a standing question from notes".
- `packages/backend/server/src/plugins/automations/living-answers-template.ts`: the "Keep living answers current" template.
- `packages/backend/server/src/plugins/automations/hooks.ts`: `AUTOMATION_TEMPLATES`, which offers the template.
- `packages/frontend/core/src/modules/db/schema/schema.ts`: the `livingAnswer` doc property as the app declares it.
- `docs/reference/automations.md`: the template and a refresh, described.

## Tests

- `packages/backend/server/src/plugins/living-answers/__tests__/living-answers.spec.ts`: search words, excerpt, hash, the model's input, which edits are kept, and the service over notes in memory.
- `packages/backend/server/src/core/doc/__tests__/living-answer.spec.ts`: what is a living answer, claims, edits, retraction, the stored state.
- `packages/backend/server/src/plugins/automations/__tests__/living-answers-template.spec.ts`: the template's code run in a sandbox.
- `packages/backend/server/src/plugins/registry/__tests__/agent-memory-ops.spec.ts`: the quote check this capability reuses: a short quote, a quote the line already holds, `…` skipping words.

## Related specs

- `automations/automations`: how a template becomes an automation, its triggers, timeout and the `notesgraph.fetch` it calls the server with, as its creator.
- `platform/notes-api`: the other routes under `/api/notes`.
- `platform/search-index-and-embeddings`: the block index that finds tagged notes, keyword search, and the embeddings behind the search by meaning.
- `agents/ai-chat`: the prompt runtime and model providers the refresh asks.
- `mcp/mcp-server`: the secret guard this capability reuses.
- `inherited/accounts-workspaces-sharing`: `Workspace.Read`, `Doc.Read` and `Doc.Update`.

## Requirements with no test

- The living answers of a workspace can be listed: the `Workspace.Read` and `Doc.Update` checks (the test stubs permissions), the limit of 200 index hits, and leaving out notes in the trash.
- A refresh brings one living answer up to date and says what it did: the `Doc.Update` check in the controller.
- A refresh is refused for a note that is not a living answer or is in the trash: the 400, for a note that is not a living answer and for one with no content. The trashed note is tested, but not its status or message.
- Claims are the bullets under the Answer heading that link a note: a citation written as a link to `/workspace/<workspace>/<note id>`, and a heading of a level other than 2.
- The question's search words leave out the words around them: the limit of 6.
- A long note is given to the model as an excerpt: the cut of each line to a quarter of the limit.
- What the model reads is bounded and has its secrets masked: the 40,000 characters in all, the stop under 500 left, the cut of the question to 500, and the placeholder's wording. That the token is gone is tested.
- A refresh writes to the note as the caller (the test's writer keeps the note in memory).
- An answer is drawn from the cited notes and the notes the question finds: the limit of 12 notes, the 20 hits per search and the merge by rank.
- Some found notes are never read: leaving out the note itself and notes in the trash, and that a cited note is read whatever its tag or title.
- An edit is made only when a quote in its note backs it: the minimum length of a quote and the `…` that skips words are tested only where the check is defined, for agent memory.
- Claims written by a refresh are bounded and carry no secret: the 400 character limit, the secret check and the limit of 12 appended claims.
- An edit touches its own claim and gives way to a person's change: nested blocks moving up when a claim is removed.
- The refresh state is kept in the note's livingAnswer property: which hash and count the service stores after each outcome (the service test keeps the state in memory and checks only its effect).
- A template automation refreshes every living answer on a schedule: the 15 minutes and the 10 minute timeout (the test checks only that the trigger is an interval), and a run where every note got an unusable reply.

## Open questions

- The busy lock is kept in the memory of one server process. With two processes, two refreshes of one note could run at once; nothing else stops them.
- Notes the claims cite are read without the filters applied to found notes, so a bullet a person writes under Answer that links another living answer, or an agent conversation, has that note read. Whether cited notes should be filtered too is undecided.
- "Gone" means missing from the workspace's note list or in the trash. A claim that cites a note id the list does not hold (a note of another workspace, a mistyped link) is retracted on the next refresh.
- The 200 limit is on index hits (tagged blocks), not notes. Past it, living answers are missing from the list, and from the set of other living answers that are not read.
- The template counts an unusable reply as failed. A workspace whose only living answer gets one fails the run three times, then the note answers `unchanged`.
- When the model call itself fails, the refresh fails and no state is stored, so the next refresh asks again. Whether that should count toward the three failures is undecided.
- An excerpt can be 1 character longer than its limit: the 3 characters counted per kept line do not cover a `…` both before the first kept line and after the last.
- The search words are made distinct before a trailing `'s` is removed, so "Flora" and "Flora's" in one question give the word `flora` twice, and two keyword searches for it.
- The search by meaning returns up to 20 chunks, not notes, so it can name fewer than 20 notes.
- The refresh checks for a busy note before it checks the trash, so a second refresh of a trashed note that is under way answers `busy`, not 404.
- `status: answered` with all counts 0 means the model was asked and proposed nothing, or every edit was left out. A caller cannot tell the two apart.
