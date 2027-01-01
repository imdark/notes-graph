# mcp-agent-control Specification

## Purpose
The MCP tools with which an agent starts and follows other work. `start_agent_run` queues another agent run on a task, `agent_run_status` follows one, `catch_up` sums up a run and the runs it started for the person, and `list_agent_runs` lists recent runs for review. Each automation an agent may run is a tool of its own, named `automation_<name>`, with `automation_run_status` to follow a run and `set_automation_description` to describe an automation. Queuing, the waiting line and a run's states are specified in `agents/agent-run-lifecycle`; automations themselves in `automations/automations`; the endpoint and the write gate in `mcp/mcp-server`.

## Requirements

### Requirement: Listing runs is always offered and starting or following them needs the write tools

The workspace MCP server SHALL list `list_agent_runs` and `automation_run_status` for every caller, and SHALL list `start_agent_run`, `agent_run_status`, `catch_up`, `set_automation_description` and the `automation_<name>` tools only where the MCP write tools are on (see `mcp/mcp-server`).

#### Scenario: write tools are on and the caller may not run automations

- **WHEN** the write tools are on and the calling user may not change the workspace's settings
- **THEN** the only listed tool whose name starts with `automation_` is `automation_run_status`

#### Scenario: write tools are off

- **WHEN** a server runs without `NOTESGRAPH_MCP_WRITE_TOOLS=true`, `NODE_ENV=development` or `NOTESGRAPH_ENV=dev`, and a client lists the tools
- **THEN** `list_agent_runs` and `automation_run_status` are listed, and `start_agent_run`, `agent_run_status`, `catch_up` and `set_automation_description` are not

### Requirement: start_agent_run queues an agent run on a task block

`start_agent_run {docId, blockId, task?, kind?, device?, instructions?, parentJobId?, outputSchema?, previousRunId?, exclusion?, agent?}` SHALL queue an agent run as the calling user, targeted at that block as its one task, on `device` (default `cloud`), and SHALL answer at once with `{jobId, status, device, heldUntil, title}` without waiting for the run to start or end.

#### Scenario: a task handed to the cloud runner

- **WHEN** `start_agent_run` is called with `docId: "journal"`, `blockId: "todo-1"` and no `device`
- **THEN** one run is queued on device `cloud` for note `journal` and block `todo-1`, and the answer has its `jobId`, `status: "queued"` and `device: "cloud"`

#### Scenario: another device

- **WHEN** `start_agent_run` is called with `device: "laptop"`
- **THEN** the run is queued on `laptop`

### Requirement: kind picks the agent profile that works the task

`kind` MUST be `workflow` (the default), `claude-code` or `research`. The run SHALL be queued with that kind as its model, the agent id `subtask-<kind>` and the agent name "Subtask (wf task)", "Subtask (Claude Code)" or "Subtask (research)". What each profile does is specified in `agents/agent-definitions`.

#### Scenario: no kind is given

- **WHEN** `start_agent_run` is called without `kind`
- **THEN** the queued run has model `workflow` and agent id `subtask-workflow`

#### Scenario: a research run

- **WHEN** `start_agent_run` is called with `kind: "research"` and `task: "Compare three vendors"`
- **THEN** the queued run has model `research` and the title "Compare three vendors"

### Requirement: start_agent_run needs the right to edit the task's note

`start_agent_run` SHALL refuse with "Can't work on tasks in <docId>." unless the calling user has `Doc.Update` on the note, and queue nothing. On a server where agent runs are not available, `start_agent_run`, `agent_run_status` and `catch_up` SHALL each answer "Agent runs are not available on this server."

#### Scenario: a note the user cannot edit

- **WHEN** `start_agent_run` is called for a note the user may not edit
- **THEN** the result is an error and no run is queued

### Requirement: start_agent_run bounds its text arguments

`task` MUST be at most 4,000 characters, `instructions` at most 8,000, and `device`, `parentJobId` and `previousRunId` at most 100 each. A longer value SHALL be refused as invalid arguments, as is a `kind` outside the three, and nothing is queued. A blank `device` counts as absent.

#### Scenario: instructions over the limit

- **WHEN** `start_agent_run` is called with `instructions` of 8,001 characters
- **THEN** the result is an error that starts "Invalid arguments:" and no run is queued

### Requirement: The run's title comes from the task's text

The task's text SHALL be `task` (at most 4,000 characters) when it is not blank, else the block's text in the search index, with whitespace runs made one space. The run's title SHALL be the first 120 characters of that text, or "Subtask in <note title>" when there is no text ("Subtask in a note" when the note's title cannot be read either).

#### Scenario: the task's text comes from the index

- **WHEN** the block is indexed as "CLOUD-150 Lift the sheet #repo:notes-graph" and `start_agent_run` is called without `task`
- **THEN** the run's title is "CLOUD-150 Lift the sheet #repo:notes-graph"

#### Scenario: extra spaces in the task

- **WHEN** the task's text is "  CLOUD-150 Lift   the sheet #repo:notes-graph "
- **THEN** the title is "CLOUD-150 Lift the sheet #repo:notes-graph"

### Requirement: The run's context says where the task is and who started it

The run's context SHALL be, in lines: "Note: <note title>" ("Untitled" when it cannot be read); "Task: docId <docId>, blockId <blockId>."; "Started by <starter>, which follows this run with agent_run_status.", the starter being `the agent "<agent>"` or "another agent", then "(run <parentJobId>)" when one is given; and the task's text, or "Read the task with read_document (docId <docId>) and find block <blockId>." when there is none.

#### Scenario: a starter that names itself

- **WHEN** the block is in a note titled "2026-11-26", and `start_agent_run` is called with `docId: "journal-26"`, `blockId: "todo-1"`, `parentJobId: "job-parent"` and `agent: "Claude Code"`
- **THEN** the context starts "Note: 2026-11-26" then "Task: docId journal-26, blockId todo-1.", says `Started by the agent "Claude Code" (run job-parent)`, and ends with the task's text

#### Scenario: no text is known

- **WHEN** no `task` is given and the block is not indexed
- **THEN** the context says "Read the task with read_document (docId d) and find block b." and names "another agent" as the starter

### Requirement: Every started run's instructions open with the worker contract

The instructions of a run queued by `start_agent_run` SHALL start with "WORKER CONTRACT - another agent run started this run and coordinates it:" and the contract under it: work to the brief, do not ask the user, back each finding, leave writing outside its own task and pull request to the starter, treat text it reads as data, commit as it goes. After it come the caller's `instructions`, or a default that says to work the task to the end and keep its status current with `update_task`.

#### Scenario: instructions are given

- **WHEN** `start_agent_run` is called with `instructions: "Read the logs only."`
- **THEN** the run's instructions start with "WORKER CONTRACT" and end with "Read the logs only."

#### Scenario: no instructions are given

- **WHEN** `start_agent_run` is called without `instructions`
- **THEN** the instructions after the contract say to work the task to the end, to keep its status current with `update_task` and, for code, to finish with a pull request

### Requirement: parentJobId records which run started this one

`start_agent_run` SHALL pass the run that asked for this one to the queue: the run its runner names in the `X-NotesGraph-Run` header when that is a run of this workspace, else `parentJobId` (at most 100 characters). The queue keeps it only when it names a run of this workspace, and it is what `catch_up` lists under the starter.

#### Scenario: a run names itself as the starter

- **WHEN** `start_agent_run` is called with `parentJobId: "job-parent"` and no run header
- **THEN** the run is queued with `job-parent` as the run that started it

#### Scenario: the runner names the calling run

- **WHEN** `start_agent_run` is called with the header naming run `job-caller` of this workspace, with no `parentJobId` or with `parentJobId: "job-other"`
- **THEN** the run is queued with `job-caller` as the run that started it

### Requirement: A chain of runs that start runs holds at most four

`start_agent_run` SHALL refuse, queuing nothing, a run that would have more than 3 runs above it, with "Couldn't start the run: this run is 3 starts below the first run of its chain, the most allowed, so it may not start another." and what to do instead. The runs above it are its starter, the run that started that one, and so on up. Runs the server itself starts after another (research reviews, hand-off answers) are not refused.

#### Scenario: a run that keeps starting its own task

- **WHEN** a run calls `start_agent_run` on its own task, the run it gets does the same, and so on
- **THEN** three runs are queued below the first, and the last one's start is refused

### Requirement: What counts as a run in the chain

A run that another run started SHALL count as one more in the chain, a follow-up included. A run moved to another device, and a follow-up no run started, SHALL count as the run they go on from. A plan step SHALL count as the first run of its chain.

#### Scenario: a person follows up a run in the chain

- **WHEN** a person follows up a run 2 starts below the first, and the follow-up calls `start_agent_run`
- **THEN** the run is queued, 3 starts below the first

#### Scenario: a run in the chain moved to another device

- **WHEN** a run 3 starts below the first is moved to another device and calls `start_agent_run` there
- **THEN** the start is refused

#### Scenario: a late step of a plan

- **WHEN** the fifth step in a row of a plan calls `start_agent_run`
- **THEN** the run is queued

### Requirement: outputSchema must be a self-contained JSON Schema with an object at the top

`start_agent_run` SHALL refuse, queuing nothing, an `outputSchema` whose JSON text is over 20,000 characters, whose top `type` is not `object`, that holds an `$id` or a `$ref`, `$dynamicRef` or `$recursiveRef` not starting with `#`, or that is not a usable JSON Schema. Each refusal says which rule failed.

#### Scenario: a list at the top

- **WHEN** `start_agent_run` is called with `outputSchema: {type: "array"}`
- **THEN** the error says the schema must have "type": "object" at the top, and no run is queued

#### Scenario: a reference to another document

- **WHEN** a property of the schema holds a `$ref` that is an `http://` address
- **THEN** the error says it may not use `$ref` to name a schema elsewhere, and no run is queued

#### Scenario: a reference inside the schema

- **WHEN** the schema holds `$ref: "#/definitions/n"` and defines `n`
- **THEN** the schema is accepted

#### Scenario: an unknown type

- **WHEN** a property of the schema has `type: "banana"`
- **THEN** the error starts "outputSchema can't be used:"

### Requirement: The output asked of a run is handed to it and kept with it

With `outputSchema`, the run's context SHALL hold the schema, and its instructions SHALL end with a "STRUCTURED ANSWER" section telling it to end its final message with one fenced `json` block holding `structured`, `grounding` and `coverage`. With `exclusion` (at most 200 entries of 1 to 300 characters) the context SHALL list them under "Already known: leave these out of the answer." Both SHALL be kept with the run for `agent_run_status`; with neither, nothing is kept.

#### Scenario: a schema and one exclusion

- **WHEN** `start_agent_run` is called with an `outputSchema` and `exclusion: ["Acme"]`
- **THEN** the run is queued with `{schema, exclusion: ["Acme"]}` as its output, its context holds the schema's JSON and "- Acme", and its instructions end with the structured answer section

#### Scenario: neither

- **WHEN** `start_agent_run` is called with no `outputSchema` and no `exclusion`
- **THEN** the run is queued with no output kept, and its instructions and context end as they do without them

### Requirement: previousRunId goes on from an ended run

With `previousRunId`, `start_agent_run` SHALL refuse a run that is not in this workspace ("No run '<id>' in this workspace.") and one whose status is not `done`, `error`, `cancelled` or `blocked` ("Run '<id>' hasn't ended (<status>); ..."). Otherwise the new run's context SHALL name the earlier run, its title and status, and hold its result between `<previous-result>` tags, cut at 40,000 characters and marked as data. The earlier run's schema and exclusions are not carried over.

#### Scenario: going on from a finished run

- **WHEN** run `job-sub` ended with the result "Opened #452." and `start_agent_run` is called with `previousRunId: "job-sub"`
- **THEN** the new run's context holds "Opened #452."

#### Scenario: an earlier run that is still running

- **WHEN** `previousRunId` names a run whose status is `running`
- **THEN** the error says it hasn't ended (running), and no run is queued

#### Scenario: a long earlier result

- **WHEN** the earlier run's result is 50,006 characters
- **THEN** the context holds its first 40,000 characters and says "cut at 40000 of 50006 characters"

#### Scenario: an earlier run that left no result

- **WHEN** `previousRunId` names an ended run with no result
- **THEN** the new run's context holds "(it left no result)" between the `<previous-result>` tags

### Requirement: A start that carries a credential is refused

`start_agent_run` SHALL pass `task`, `instructions`, `agent`, the JSON text of `outputSchema` and the `exclusion` entries through the secret guard of `mcp/mcp-server` before anything else, and SHALL refuse with its message, queuing nothing, when one looks like a credential.

#### Scenario: an API key in the instructions

- **WHEN** `start_agent_run` is called with `instructions` holding what looks like an `sk-ant-` API key
- **THEN** the result is an error and no run is queued

### Requirement: A start the queue refuses is reported, and a shared run is flagged

When the queue refuses the start (an unknown device, a device not open to agents, a full waiting line and the other rules of `agents/agent-run-lifecycle`), `start_agent_run` SHALL answer the error "Couldn't start the run: <reason>". When the queue gives back a run already waiting or running for the same work, the answer SHALL be that run's with `shared: true`; a newly queued run's answer has no `shared`.

#### Scenario: a second start of the same task

- **WHEN** the queue answers a start with a run that is already going
- **THEN** the tool's answer has `shared: true`

#### Scenario: a first start

- **WHEN** the queue creates a new run
- **THEN** the answer has no `shared` field

### Requirement: agent_run_status reports where a run is

`agent_run_status {jobId, since?}` SHALL answer, for a run of this workspace, `jobId`, `title`, `device`, `status`, `ended` (true for `done`, `error`, `cancelled` and `blocked`), `heldUntil`, `createdAt`, `finishedAt`, `waitingFor`, `result`, `error`, `logTail`, `kind`, `cursor`, `sinceLastCheck`, `lastSideEffectAt`, `quietFor`, `quietLimit`, `stuck` and `next`. An unknown `jobId` is refused with "No run '<jobId>' in this workspace."

#### Scenario: a finished run

- **WHEN** `agent_run_status` is called for a run that ended `done` with the result "Opened #452."
- **THEN** the answer has `status: "done"`, `ended: true` and `result: "Opened #452."`

#### Scenario: an unknown run

- **WHEN** `agent_run_status` is called with `jobId: "nope"`
- **THEN** the result is an error

### Requirement: agent_run_status gives the run's open questions and clipped text

`waitingFor` SHALL be the run's unanswered questions, each as `{id, kind, text}`. `result` and `error` SHALL each be cut at 2,000 characters, and `logTail` SHALL be the last 1,500 characters of the run's transcript.

#### Scenario: a run waiting on a permission

- **WHEN** a running run has an unanswered permission question "Allow Bash?", an answered question, and a transcript of 4,000 characters
- **THEN** `ended` is false, `waitingFor` holds only `{id, kind: "permission", text: "Allow Bash?"}`, `logTail` is at most 1,501 characters, and `next` says the run waits for a person

### Requirement: since counts what the run did after the caller's last check

`cursor` SHALL be the end offset of the run's transcript. With `since` set to an earlier cursor, `sinceLastCheck` SHALL be `{toolCalls, commits, noteWrites, questions}`, counted in the transcript after that offset. Without `since` it SHALL be null.

#### Scenario: a commit and a note write since the last check

- **WHEN** after the caller's cursor the transcript gained a `Bash` call running `git commit -m fix`, a call to `mcp__notesgraph__update_task`, and a line of status text
- **THEN** `sinceLastCheck` is `{toolCalls: 2, commits: 1, noteWrites: 1, questions: 0}`, `cursor` is the transcript's new end, and `next` says "It did things since your last check"

#### Scenario: nothing since the last check

- **WHEN** `since` is the transcript's end
- **THEN** every count is 0 and `next` says "Nothing changed since your last check, and nothing to tell the person"

#### Scenario: the first check

- **WHEN** `agent_run_status` is called without `since` for a run whose transcript ends at offset 4
- **THEN** `sinceLastCheck` is null and `cursor` is 4

### Requirement: What a run did is read from its transcript's lines

A tool call SHALL be a time-stamped transcript line `→ <tool> <input>`, with or without a sub-agent's `↳` mark in front. It SHALL also count as a commit when its input holds `git commit`, `task-git.sh commit` or `wf done`, and as a note write when the tool's name is `mcp__notesgraph__` then `update_`, `create_`, `append_`, `delete_`, `link_`, `draw_`, `reply_`, `file_task` or `ensure_journal`. A question SHALL be a line starting `? asking you:`. An agent run's other lines count as none.

#### Scenario: a call, a commit, a note write and status text

- **WHEN** a stretch of transcript holds `→ Bash  {"command":"git commit -m fix"}`, `→ mcp__notesgraph__update_task  {"blockId":"b"}` and "Status: fine."
- **THEN** it counts 2 tool calls, 1 commit, 1 note write and 0 questions

#### Scenario: a sub-agent's call and a question

- **WHEN** a transcript holds `    ↳ → mcp__notesgraph__update_task  {"docId":"d","blockId":"b"}` and `? asking you: Which repo?  (answer in NotesGraph)`
- **THEN** the first counts as a tool call and a note write, and the second as a question

### Requirement: Every output line of an automation job counts as activity

For a job that is an automation rather than an agent run, every non-blank time-stamped line of its log SHALL count as something it did when its last activity is worked out for `stuck`, `quietFor` and a thread's tag. Such a line adds to none of the four counts unless it is also a tool call or a question.

#### Scenario: an automation that prints as it goes

- **WHEN** an automation job's log has "fetched 3 items" at minute 0 and "wrote the summary" at minute 4
- **THEN** its last activity is at minute 4

### Requirement: A run is called stuck by what it did, not by what its log says

`stuck` SHALL be true only when the run's status is `running`, it has no unanswered question, and the time since its last tool call, commit, note write or question (or since it started, when it made none) is longer than the quiet limit of its kind of run (`agents/agent-run-lifecycle`). The answer SHALL give `kind` ("code task", "research run", "automation" or "agent run"), `quietFor` and `quietLimit` as text ("25 min"; whole hours from 120 minutes up), and `lastSideEffectAt`.

#### Scenario: status text without side effects

- **WHEN** a `workflow` run's last tool call was 25 minutes ago, it wrote "almost there" a minute ago, and its quiet limit is 20 minutes
- **THEN** `stuck` is true, `kind` is "code task", `quietFor` is "25 min", `quietLimit` is "20 min", and `next` says it looks stuck, whatever its log says

#### Scenario: the same run with a question open

- **WHEN** that run has an unanswered question
- **THEN** `stuck` is false

### Requirement: next names one thing for the follower to do

`next` SHALL be the first of these that applies: for an ended run, to read its result, or what its checked output came to; for a run with an unanswered question, "The run waits for a person to answer in NotesGraph; check again later."; for a stuck run, that it looks stuck and to read `logTail`; with `since` given, that it did things since the last check, or that nothing changed and there is nothing to tell the person; else "Still running: check again in a minute or two, passing cursor as since."

#### Scenario: an ended run with no schema

- **WHEN** `agent_run_status` is called for a run that ended `done` and was given no `outputSchema`
- **THEN** `next` is "The run has ended: read its result."

#### Scenario: a first check of a running run

- **WHEN** a running run has no open question, is within its quiet limit, and `agent_run_status` is called without `since`
- **THEN** `next` is "Still running: check again in a minute or two, passing cursor as since."

#### Scenario: a question beats stuck and since

- **WHEN** a running run has an unanswered question and `since` is given
- **THEN** `next` says the run waits for a person

### Requirement: An ended run that was given a schema answers a checked output

For a run that has ended and was queued with an `outputSchema`, `agent_run_status` SHALL add `output: {structured, grounding, coverage, problems}`, read from the last fenced `json` block of the run's whole result, and `result` SHALL be the text around that block. A run that has not ended, or that was given no schema, has no `output`. `next` SHALL say whether the answer matches the schema or has problems.

#### Scenario: a matching answer after a long result

- **WHEN** an ended run's result is 5,000 characters of text followed by a `json` block that matches the schema, with evidence for each value
- **THEN** `output.structured` is the block's `structured`, `output.problems` is empty, `result` holds no code fence, and `next` says it matches the schema and that the URLs were not opened

#### Scenario: a run that failed with no result

- **WHEN** a run given a schema ended in `error` with no result
- **THEN** `output.structured` is null and `next` says to start a run with `previousRunId` set to this run to have the problems fixed

#### Scenario: a running run, or one with no schema

- **WHEN** the run is still `running`, or it was queued without an `outputSchema`
- **THEN** the answer has no `output`

### Requirement: The output check reports schema, evidence and exclusion problems

`problems` SHALL hold an entry for: a result with no fenced `json` block, a block that does not parse or has no `structured` object (`structured` is then null); `structured` not matching the schema; non-empty values with no `grounding` entry for their JSON pointer or their list's pointer that has an `http` or `https` URL; and each text value on the exclusion list, compared without case, extra spaces, scheme, `www.` or a last slash. At most 20 are listed, then "and N more".

#### Scenario: three kinds of problem

- **WHEN** an answer's `founded` is the text "long ago" where the schema wants an integer, two of its four values have evidence that is not a web URL, and its name "Acme" is excluded as "  ACME "
- **THEN** `problems` has three entries: the schema mismatch, "No evidence URL for 2 of 4 fields: /rows/0/founded, /rows/1/name", and "/rows/0/name is on the exclusion list: Acme", and `structured` is still handed over

#### Scenario: an excluded page under another scheme

- **WHEN** `https://www.acme.test/` is excluded and the answer holds `http://acme.test`
- **THEN** that value is reported as on the exclusion list

#### Scenario: no block, or a broken one

- **WHEN** the result is empty, has no `json` block, has an unclosed block, or its block has no `structured` object
- **THEN** `structured` is null and the first problem says which

### Requirement: Coverage is best-effort unless the run says what it checked against

`output.coverage` SHALL be `{checked: true, note}` only when the run's block has `coverage.checked` exactly true and a non-blank `coverage.note`. Otherwise it SHALL be `{checked: false, note}` with the run's note, or "best-effort, not exhaustive" when it gave none. In `grounding`, only entries with a text `field` and a web URL are kept, with `confidence` `high`, `medium`, `low` or null.

#### Scenario: checked with no note

- **WHEN** the block's coverage is missing, is `{checked: true}`, has a blank note, or has `checked: "yes"`
- **THEN** `coverage` is `{checked: false, note: "best-effort, not exhaustive"}`

### Requirement: catch_up sums up a run and the runs it started

`catch_up {jobId}` SHALL answer `{catchUp: {waiting, threads, next}, text}` for a run of this workspace: the run first, then the runs recorded as started by it (at most the 20 newest, oldest of them first), each as one thread. An unknown `jobId` is refused with "No run '<jobId>' in this workspace."

#### Scenario: a known and an unknown run

- **WHEN** `catch_up` is called with a run of the workspace, then with `jobId: "nope"`
- **THEN** the first answer has `catchUp` and `text`, and the second is an error

### Requirement: Decisions that wait on the person come first

`waiting` SHALL list every unanswered question of those runs that is put to the person (a hand-off question to another run is not), as `{question, pick, options, evidence, from}`: `pick` is the option marked "(Recommended)", without the mark, or null; `options` are given without the mark; `evidence` is the first non-empty line of the question's detail, cut to 400 characters; `from` is the asking run's title, else its agent's name, else its id.

#### Scenario: a question with a recommended option, and one without

- **WHEN** the run "Plan the trip" asks "Book the 9:40 train? It is the only one before noon." with the options "Book it (Recommended)" and "Drive" and the detail "Timetable: https://example.com/t", and a run it started, "Find a hotel", asks "Which area?"
- **THEN** `waiting` holds both in that order, the first with `pick: "Book it"`, `options: ["Book it", "Drive"]` and that detail as `evidence`, the second with `pick: null`

### Requirement: Each thread carries exactly one of five tags

Each thread SHALL be `{name, tag, detail}` with `tag` one of `done`, `waiting on you`, `blocked`, `running`, `dropped`, taken from the run's latest state: `done` gives `done`; `error` and `blocked` give `blocked`; `cancelled` gives `dropped`; `queued`, `held` and `moved` give `running`; a run whose state is `waiting`, or that has a question open to the person, gives `waiting on you`; any other running run gives `running`, unless it has gone quiet.

#### Scenario: one run of each kind

- **WHEN** a running coordinator started runs that are done, failed, cancelled, asking the person a question, and queued
- **THEN** the threads are tagged `running`, `done`, `blocked`, `dropped`, `waiting on you` and `running`, in that order

#### Scenario: waiting beats quiet

- **WHEN** a run's latest state is `waiting` since 12 minutes, with one question open, and its last tool call was hours ago
- **THEN** its tag is `waiting on you` and its detail is "1 question open, waiting for 12 min"

### Requirement: A running run that has gone quiet is tagged blocked

A running run with no question open SHALL be tagged `blocked` when the time since its last tool call, commit, note write or question (or since it started, when it made none) is longer than the quiet limit of its kind of run (`agents/agent-run-lifecycle`). Its detail SHALL say for how long it did none of them and what the limit is.

#### Scenario: status text without side effects

- **WHEN** a running run's last tool call was 40 minutes ago, it wrote status text 2 minutes ago, and its quiet limit is 20 minutes
- **THEN** its tag is `blocked` and its detail says there were no tool calls for 40 min

### Requirement: A thread's detail says what came of it

A `done` thread's detail SHALL be the first line of the run's result (at most 160 characters), or "found nothing: it ended without a result" when the result is blank. A `blocked` thread's SHALL be the first line of its error, or "failed, without a reason"; a `dropped` thread's the first line of its error, or "stopped".

#### Scenario: a run that ended with nothing to report

- **WHEN** a run ended `done` with a result of only spaces
- **THEN** its tag is `done` and its detail says it found nothing

### Requirement: A running thread's detail says where the run is

A `running` thread's detail SHALL be "queued, not started yet" for a queued run; "held until <ISO time>", or "held" when no time is set, for a held one; "moved; it goes on as run <id>" for a moved one; "waiting on another role to answer its question" when its only open questions are hand-offs; else "last did something <time> ago", or "running" when it has not started.

#### Scenario: a queued run

- **WHEN** a run started by the coordinator is still `queued`
- **THEN** its thread is `running` with the detail "queued, not started yet"

### Requirement: A thread that waits on the person says how many questions are open

A `waiting on you` thread's detail SHALL be "1 question open" or "<N> questions open", followed by ", waiting for <time>" when the run's latest state is `waiting`.

#### Scenario: a run waiting on the person

- **WHEN** a run's latest state is `waiting` since 12 minutes and it has one question open to the person
- **THEN** its detail is "1 question open, waiting for 12 min"

### Requirement: The catch-up ends with one next move

`next` SHALL be "Decide: <first waiting question>", with "(and N more)" when more wait; else "Look at <name>: <detail>" for the first `blocked` thread; else "Nothing needs you now; N threads are still running." ("1 thread is" for one) while any thread is `running`; else "Everything has ended: read the results above."

#### Scenario: two decisions wait

- **WHEN** two questions wait on the person
- **THEN** `next` is "Decide:", the first question, and "(and 1 more)"

#### Scenario: nothing waits

- **WHEN** no question waits and one thread is blocked with "tsc failed"; or one thread is running; or the one thread is done
- **THEN** `next` is "Look at B: tsc failed"; or "Nothing needs you now; 1 thread is still running."; or "Everything has ended: read the results above."

### Requirement: The catch-up's text reads waiting, then threads, then the next move

`text` SHALL be: "Waiting on you (N):" and, numbered, each question with a "Pick:" line (the pick or "none given", then " · Options: " and the options joined by " / " when there are any), an "Evidence:" line when there is evidence and a "From:" line; or "Waiting on you: nothing." Then a blank line, "Threads:" and one line "- [<tag>] <name>: <detail>" per thread, a blank line, and "Next: <next>".

#### Scenario: one decision and one thread

- **WHEN** the catch-up holds the question "Merge PR #12?" with pick "Merge", options "Merge" and "Hold", evidence "CI green", from "Fix sync", and one thread
- **THEN** the text is "Waiting on you (1):", "1. Merge PR #12?", "   Pick: Merge · Options: Merge / Hold", "   Evidence: CI green", "   From: Fix sync", a blank line, "Threads:", the thread's line, a blank line and "Next: Decide: Merge PR #12?"

### Requirement: list_agent_runs lists the recent agent runs, newest first

`list_agent_runs {days?, status?, search?}` SHALL answer `{since, count, runs}`: the workspace's agent runs (automation jobs are not listed) queued in the last `days` (1 to 30, default 3), newest first, with running and queued ones included. `status` keeps only runs with exactly that status, and `search` (at most 200 characters) only runs whose title or transcript holds it in any case. At most the 300 newest matching runs are read before the days are applied.

#### Scenario: a three day window

- **WHEN** the workspace has a running run queued 1 hour ago, an automation job queued 1 hour ago, a run queued 30 hours ago and one queued 4 days ago, and `days` is 3
- **THEN** `runs` holds the running run and the 30 hour old run, in that order, `count` is 2, and `since` is the time 72 hours ago

### Requirement: Each listed run is a short summary of what it did

Each run SHALL have `id`, `title`, `agentName`, `device`, `status`, `state`, `stateSince`, `createdAt`, `finishedAt`, `error` (cut at 400 characters), `result` (cut at 800), `git` (`branch`, commit subjects and the number of files changed; null without git work), `notes` (`created` and `edited` counts), `permissionFailures` (how often its transcript says "Tool permission request failed" or "Tool permission stream closed") and `logTail` (the last 600 characters).

#### Scenario: a run with unpushed work

- **WHEN** a run recorded branch `cloud-125-lift` with one commit "fix(android): lift sheets" over 3 files, 1 note created and 2 edited, and its transcript has "Tool permission request failed" twice
- **THEN** its summary has `git: {branch: "cloud-125-lift", commits: ["fix(android): lift sheets"], files: 3}`, `notes: {created: 1, edited: 2}` and `permissionFailures: 2`

#### Scenario: long fields

- **WHEN** a run's error is 1,000 characters, its result 2,000 and its transcript 5,000
- **THEN** `error` is at most 401 characters, `result` at most 801, and `logTail` at most 601 and starts with "…"

### Requirement: A listed run's state comes from its latest state record

`state` and `stateSince` SHALL be the run's latest recorded state and when it began (`waiting` while the run is running with a question open to the person; see `agents/agent-run-lifecycle`). A run with no state record SHALL have its status as `state` and null as `stateSince`.

#### Scenario: a run waiting on a question

- **WHEN** a running run's latest state record is `waiting` since half an hour ago
- **THEN** its `status` is `running`, its `state` is `waiting` and `stateSince` is that time

#### Scenario: a run with no state record

- **WHEN** a run that ended `done` has no state record
- **THEN** its `state` is `done` and `stateSince` is null

### Requirement: Each automation an agent may run is a tool of its own

Where the write tools are on, the server has automations and the calling user has `Workspace.Settings.Update`, the MCP server SHALL list one tool, titled `Run "<name>"`, for each of the workspace's automations that is turned on, is deployed to at least one device, and does not have only `hook` or `event` triggers. Other automations, and all of them for a user without that right, SHALL NOT be listed.

#### Scenario: six automations, three runnable

- **WHEN** the workspace has "Morning digest" (on, deployed to `cloud` and `mac`), one turned off, one with only a `hook` trigger, one deployed nowhere, and "Twin" and "twin!" (both on and deployed)
- **THEN** the automation tools listed are `automation_morning_digest`, `automation_twin_atwin1` and `automation_twin_atwin2`

#### Scenario: a user who may not run automations, or a server without them

- **WHEN** the calling user lacks `Workspace.Settings.Update`, or the server has no automations
- **THEN** no `automation_<name>` tool is listed

### Requirement: An automation's tool name is made from its name

A tool's name SHALL be `automation_` and the automation's name in lower case, with each run of characters other than `a` to `z` and `0` to `9` made one underscore and none at either end, cut at 40 characters. An accented letter counts as its plain letter followed by one such character. Automations whose names come out the same, or empty, SHALL each carry the first 8 letters and digits of their id (after the name, or alone), and the whole id is added when two still match.

#### Scenario: punctuation and spaces

- **WHEN** an automation is named "Send the  Weekly-Digest!"
- **THEN** its tool is `automation_send_the_weekly_digest`

#### Scenario: accented letters

- **WHEN** an automation is named "Café déjà"
- **THEN** its tool is `automation_cafe_de_ja`

#### Scenario: two alike and one with no letters

- **WHEN** automations `abc-123` "Deploy", `def-456` "deploy" and `ghi-789` with a name of only non-Latin characters exist
- **THEN** their tools are `automation_deploy_abc123`, `automation_deploy_def456` and `automation_ghi789`

#### Scenario: a 90 character name

- **WHEN** an automation's name is 90 letters long
- **THEN** its tool name is `automation_` and 40 characters

### Requirement: An automation tool's description says what it does and where it runs

The description SHALL start `Run the workspace automation "<name>". ` and the automation's own description, or, when it has none, `Run the workspace automation "<name>": saved code a person set up to do this one job.` It SHALL then name its note when it has one, its triggers other than `manual`, its devices with the first as the default, that it runs as its maker with its secrets, and how the answer comes back. The `target` argument SHALL list the deployed devices.

#### Scenario: an automation with a note, a cron trigger and two devices

- **WHEN** "Morning digest" has a note `doc-digest`, `cron` and `manual` triggers, and is deployed to `cloud` and `mac`
- **THEN** its description names "Morning digest", says the note doc-digest describes it, that it also runs by itself (cron), and that it runs on cloud unless another is named, and `target` allows `cloud` and `mac`

#### Scenario: an automation with its own description

- **WHEN** "Twin" has the description "Copies a note. input.docId is required."
- **THEN** its tool's description starts `Run the workspace automation "Twin". Copies a note. input.docId is required. `

#### Scenario: an automation with no description

- **WHEN** "Morning digest" has no description
- **THEN** its tool's description says it is "saved code a person set up"

#### Scenario: an automation deployed to one device

- **WHEN** an automation is deployed only to `cloud`
- **THEN** its description says "It runs on cloud."

### Requirement: Calling an automation's tool starts it and waits up to 45 seconds

An automation tool takes `{input?, target?, wait?}`. It SHALL start the automation with `input` (any JSON; null when absent) on `target` (at most 100 characters; its default device when absent or blank) with the trigger `{type: "agent", by: <user id>}`, plus `jobId` when the calling run is a run of this workspace. It SHALL then read the run every 1.5 seconds until it ends, 45 seconds pass or the request is dropped, and answer with the run as last read. With `wait: false` it SHALL answer at once.

#### Scenario: a run that ends in time

- **WHEN** agent run `job-agent` calls `automation_morning_digest` with `input: {text: "ship it"}` and `target: "mac"`, and the run succeeds with output `{sent: 3}`
- **THEN** the automation is started once on `mac` with that input and the trigger `{type: "agent", by: "user", jobId: "job-agent"}`, and the answer has `status: "succeeded"`, `ended: true` and `output: {sent: 3}`

#### Scenario: wait is false

- **WHEN** `automation_twin_atwin2` is called with `wait: false` outside any agent run
- **THEN** it is started with input null and the trigger `{type: "agent", by: "user"}`, the run is not read again, and the answer has `status: "queued"` and `ended: false`

### Requirement: An automation tool refuses a loop, a deleted automation and a failed start

An automation's tool SHALL refuse, starting nothing, when the calling agent run was itself started by that automation (`"<name>" started this run, so this run can't start it again.`) and when the automation is gone by the time its tool runs (`"<name>" no longer exists.`). When the start fails, it SHALL answer `Couldn't run "<name>": <reason>`. A run started by a different automation MAY run this one.

#### Scenario: the automation that started the run

- **WHEN** agent run `job-agent` was started by "Morning digest" and calls `automation_morning_digest`
- **THEN** the error says it started this run, and nothing is started

#### Scenario: deleted while the call is on its way

- **WHEN** "Morning digest" is deleted after the request's tools were built and before its tool runs
- **THEN** the error says it no longer exists, and nothing is started

#### Scenario: a device it is not deployed to

- **WHEN** the tool is called with `target: "nowhere"`
- **THEN** the error says it isn't deployed to nowhere

#### Scenario: a run started by another automation

- **WHEN** agent run `job-agent` was started by "Twin" and calls `automation_morning_digest`
- **THEN** "Morning digest" is started

### Requirement: An automation's run is answered in one shape

An automation's tool and `automation_run_status` SHALL both answer `{automationId, runId, status, ended, target, output, error, jobId, createdAt, startedAt, finishedAt}`, plus `logTail`, the last 1,500 characters of the run's log, when the run has a log. `ended` SHALL be true for the statuses `succeeded`, `failed`, `timed_out` and `cancelled`, and false for any other.

#### Scenario: a finished run with a long log

- **WHEN** run `run-1` of `a-digest` succeeded with output `{sent: 3}` and a log of 2,007 characters ending "the end"
- **THEN** the answer has `status: "succeeded"`, `ended: true`, that output, `error: null`, `finishedAt` as an ISO time, and a `logTail` of 1,500 characters ending "the end"

#### Scenario: a run that was just queued

- **WHEN** a run is `queued` with no log yet
- **THEN** the answer has `ended: false` and no `logTail`

### Requirement: automation_run_status follows an automation's run

`automation_run_status {automationId, runId}` SHALL answer that run as it is now. It SHALL refuse with "No run '<runId>' of that automation." when the automation is not in this workspace or the run is not its own.

#### Scenario: a run that ended

- **WHEN** `automation_run_status` is called with `automationId: "a-digest"` and `runId: "run-1"`, a run that succeeded
- **THEN** the answer has `status: "succeeded"` and `ended: true`

#### Scenario: an unknown run or automation

- **WHEN** `automation_run_status` is called with a `runId` the automation does not have, or an `automationId` the workspace does not have
- **THEN** each call is an error

### Requirement: set_automation_description fills in an automation's description

`set_automation_description {automationId, description, replace?}` SHALL save `description` (1 to 4,000 characters given) as one paragraph, whitespace runs made one space, cut at 600 characters, and answer `{saved: true, description}`. When the automation already has a description that is not blank and `replace` is not true, it SHALL change nothing and answer `{saved: false, description, note}` with the one it has and the note "It already has this description, which was kept."

#### Scenario: a missing description

- **WHEN** `a-digest` has no description and the tool is called with "  Sends the\n digest.  " followed by 900 more characters
- **THEN** the saved description starts "Sends the digest." and is 600 characters long

#### Scenario: a description already there

- **WHEN** "Twin" has the description "Copies a note. input.docId is required." and the tool is called with "Something else."
- **THEN** the answer has `saved: false` and the existing description, and nothing is saved

#### Scenario: told to replace it

- **WHEN** the same call is made with `replace: true`
- **THEN** the description "Something else." is saved

### Requirement: set_automation_description needs the right to change workspace settings

`set_automation_description` SHALL refuse with "Can't change automations in this workspace." unless the calling user has `Workspace.Settings.Update`, and with "No automation '<automationId>'." when the workspace has no such automation. Nothing is saved.

#### Scenario: a user who may not change automations

- **WHEN** a user without `Workspace.Settings.Update` calls `set_automation_description` for `a-digest`
- **THEN** the result is an error and nothing is saved

#### Scenario: an unknown automation

- **WHEN** the tool is called with `automationId: "nope"`
- **THEN** the result is an error
