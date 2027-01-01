# agent-memory-and-rules: sources

## Code

- `packages/backend/server/src/plugins/registry/agent-memory.ts`: `AgentMemoryService`: reads a finished run (`onJobFinished`, `remember`), the gate, the privacy check, the judge, writing notes, loading the roots and their notes, `withRecall`, `activeGoals`.
- `packages/backend/server/src/plugins/registry/agent-memory-facts.ts`: facts and lessons as text: reading a note's lines, `applyMemoryOps`, `datedFact`, `erodes`, the merge of repeats, lesson feedback and retirement, `recallFacts`, `recallLessons`, the prompt sections, `PRIVACY_RULES`.
- `packages/backend/server/src/plugins/registry/agent-memory-ops.ts`: what the gate and the extraction read (`gateContent`, `runRecord`, `knownMemory`), `surelyRead`, the reply as line edits (`parseReply`), the quote check (`cites`), the caps.
- `packages/backend/server/src/plugins/registry/agent-memory-revise.ts`: new facts judged against a note's facts: repeats, changes, ends, earlier values, `allowedDeletes`.
- `packages/backend/server/src/plugins/registry/agent-rules.ts`: the "Agent rules" note: finding and reading it, `agentRulesSection`, `withAgentRules`, the instruction to reviews (`REVIEW_FINDINGS_SENTENCE`), `checkQuotes`, the run context (`runContext`, `inlineTags`, `contextProjects`, `docTagNames`).
- `packages/backend/server/src/plugins/registry/rule-quotes.ts`: `checkRuleQuotes`: which quoted rules are in the note, and the label put on the others.
- `packages/backend/server/src/plugins/registry/scoped-rules.ts`: `filterAgentRules`: which "For …" sections a run keeps.
- `packages/backend/server/src/plugins/registry/goals.ts`: goal names, goal text, which statuses are open, the goals section.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `profile` adds the rules and `claimed` adds the recalled memory to a claimed job's profile; `report` checks the rules an answer quotes (`withCheckedQuotes`).
- `packages/backend/server/src/plugins/registry/config.ts`: the `agentMemory` setting.
- `packages/backend/server/src/plugins/copilot/mcp/secret-guard.ts`: the secret scan used to blank the run record and drop edits.
- `packages/backend/server/src/models/doc.ts`: the title look-ups (`findIdsByExactTitle`, `findIdsByTitle`).
- `packages/frontend/core/src/modules/agents/services/agent-rules.ts`: the app's copy: reading the note for a run in the app, the 3 second wait, `openOrCreate` and the seed text.
- `packages/frontend/core/src/modules/agents/services/scoped-rules.ts`: the app's copy of the scoped-section filter.
- `packages/frontend/core/src/modules/agents/services/executor.ts`: `agentRulesPrompt`: the rules for a run in the app, with its agent, projects and tags.
- `packages/frontend/core/src/desktop/dialogs/setting/workspace-setting/agents/index.tsx`: the "Edit agent rules" button.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/agent-memory-facts.spec.ts`: reading notes, applying edits, recall of facts and lessons, the prompt sections, what the extraction is shown.
- `packages/backend/server/src/plugins/registry/__tests__/agent-memory-consolidate.spec.ts`: dating a new fact, the erosion rule, merging repeats.
- `packages/backend/server/src/plugins/registry/__tests__/agent-memory-apply.spec.ts`: the erosion rule and a correction through the service.
- `packages/backend/server/src/plugins/registry/__tests__/agent-memory-ops.spec.ts`: line ids, the quote check, invalid replies, the caps, replacements in place, the gate's answer.
- `packages/backend/server/src/plugins/registry/__tests__/agent-memory-revise.spec.ts`: repeats, changes by date, earlier values, ends, the judge's answer, no judge.
- `packages/backend/server/src/plugins/registry/__tests__/agent-memory-lessons.spec.ts`: lesson recall within its room, feedback counts, retirement.
- `packages/backend/server/src/plugins/registry/__tests__/agent-memory-remember.spec.ts`: a whole run read: secrets, revisions, the privacy check, the gate, lessons replaced and retired.
- `packages/backend/server/src/plugins/registry/__tests__/agent-rules.spec.ts`: the rules section, the cap, reading the note, the run context, the rules in a claimed job's profile, the instruction to reviews, a reported answer's quotes checked.
- `packages/backend/server/src/plugins/registry/__tests__/rule-quotes.spec.ts`: which quotes count as a rule and which are relabelled.
- `packages/backend/server/src/plugins/registry/__tests__/scoped-rules.spec.ts`: the scoped-section cases shared with the app and wf.
- `packages/backend/server/src/plugins/registry/__tests__/goals.spec.ts`: goal names, text, open statuses, the section, goals from the index.
- `packages/frontend/core/src/modules/agents/services/agent-rules.spec.ts`: the app's rules section, finding the note, creating it seeded.
- `packages/frontend/core/src/modules/agents/services/scoped-rules.spec.ts`: the same scoped-section cases in the app.

## Related specs

- `agents/agent-definitions`: the profile whose system prompt these sections are added to, and its built-in instructions to save facts and lessons.
- `agents/agent-run-lifecycle`: the end of a run that sets off the reading, and the claim.
- `agents/run-questions-and-approvals`: the questions and answers the extraction reads.
- `mcp/mcp-server`: the secret guard, and the write targets that let a run edit the memory and lessons notes.
- `mcp/mcp-read-and-search`: `list_blocks`, by which an agent finds the tasks tagged `#goal:<name>`.
- `notes/task-lines`: to-do statuses, tags and `#key:value` properties.
- `notes/projects-and-boards`: the project a note is in.
- `notes/note-timeline`: shows a fact's earlier values.
- `workflow: runner/agent-rules`: wf's copy of the rules note and its scoped sections for runs it starts itself.
- `workflow: memory/memory-recall`: wf's own memory, which is separate from these notes.

## Requirements with no test

- Memory is kept in notes linked under two root notes: the 60 note limit, picking the most recently updated root, and leaving out notes the starter may not read.
- A server setting turns memory off.
- Every line of a memory note is a fact unless it is structure: the lines inside a code fence, and an unindented "Earlier:" line.
- A run cannot erode a note: a note with one fact.
- The user's Agent rules note is added to every claimed run: several notes of that title tried in the order of their ids.
- A finished run is read for memory only when a person started it on an agent (the tests call the reading directly, past the event, the automation check and the per-workspace queue).
- Facts are filed by subject, in a note the starter may edit: the update permission, and creating the root and a new subject note.
- Lessons are kept by kind of task: creating a new lesson note and the lessons root.
- A claimed run is told the user's open goals: the limits of 12 goals, 100 index rows and 200 characters.
- A claimed run is told the facts that bear on its task: a failed read leaving the prompt unchanged.
- Runs in the app read the same rules note: the 3 second wait.
- The Agents settings open the rules note, creating it when missing: the button. Creating the seeded note is tested.

## Open questions

- The app finds the rules note by a trimmed, case-insensitive title and uses the first one outside the trash, even when it is empty. The server uses the first that has text and that the starter may read. With two notes of that title the two sides can pick different ones.
- The scoped-section filter exists three times (server, app, wf in Python), kept in step only by shared test cases.
- `AgentRunContext` documents tags "on the item, its note, its project and the agent", but the server reads only the context's inline `#tag`s and the note's tags; a comment in `agent-rules.ts` says projects and agents have no tags here. The seed text in the app tells the user a tag section applies to "an item, note or project with that tag".
- The quote check asks for 6 characters only when the quote is plain Latin letters, digits and spaces; any other script needs 2. Whether 2 is enough for every such script is untested.
- The "Agent memory" and "Agent lessons" roots are found by title in the whole workspace, and the profile's own prompt tells agents to create them. Two people in one workspace share one root unless permissions separate them; whose facts a run recalls then depends only on which notes the starter may read.
- A root created by the server is remembered in memory until its title is indexed. After a restart in that window a second root could be created.
- Goals are read from the block index with a loose token match and then checked; a workspace with more than 100 indexed `#goal` blocks, open or not, may miss open goals.
- The privacy check runs only on new facts. Lessons and the text of replaced lessons are not checked, though the secret scan still applies to them.
- Only the two lines that open and close a code fence are skipped when a memory note is read; the lines between them are read as facts. Is code in a memory note meant to count as facts?
- The erosion rule refuses removing a note's only fact, even together with a new fact in its place (one removal is more than half of one). A single fact can then be changed only as a replacement or by the judge, never as a removal and an addition.
- The four copilot prompts the service asks for by name ("Could this change user memory", "Extract user memory", "Check user memory privacy", "Judge user memory facts") are not defined under the registry plugin; where their texts live, and what happens on a server that lacks one, was not followed here.
