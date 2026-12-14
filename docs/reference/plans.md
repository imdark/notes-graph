# Plans

A plan has several agents work one task, each in a role, in the order and
under the rules the plan gives. The server's conductor
(`packages/backend/server/src/plugins/plans`) runs it: each agent step is an
ordinary registry job, so it shows on the Agents page, can be steered, moved
and cancelled like any run, and runs on a device or in the cloud.

The conductor is code, not an agent. What happens next is what the plan
says; only the roles are model runs.

## Writing a plan

A plan is YAML: in a note (its first code block), or sent as text, or one of
the templates the server ships (`GET .../templates`).

```yaml
name: Software factory
roles:
  researcher:
    access: read # read (the default), write, manage or full
    instructions: |
      Map the code before anyone designs or builds...
  story-writer:
    instructions: Turn the task into a user story...
steps:
  - id: research
    role: researcher
    retries: 1
    sections: [Files that matter, Risks]
  - id: story
    role: story-writer
    reads: [research]
  - id: approve
    gate: user
    shows: [story]
    question: Build it?
    options:
      Approve: continue
      Change the story: redo story
      Stop: stop
```

- **Roles.** `instructions` (required), `access`, `profile` (`claude-code`,
  `workflow` or `research`), `skills`, `maxCostUsd`, `device` (where this
  role's runs go; the run's device unless given).
- **Order.** A step with no `needs` needs the step above it. Steps that
  need the same steps start together. A step may need only steps above it.
- **Hand-offs.** Agents pass work on only as documents. A step's document
  is its agent's final message, named by `produces` (the step's id unless
  given). A later step is given the documents it `reads`, and may read only
  what a step it waits on wrote. Nothing else one agent says reaches
  another.
- **Open questions.** A document some later step reads, or a gate shows,
  ends with a section headed `OPEN QUESTION`: the hardest thing its writer
  could not settle, or "none". A step that reads documents settles theirs
  first, and carries one it cannot settle into its own. So the last
  document before a gate (the spec, in the Software factory) lists every
  question still open. The conductor asks for the section but does not
  hold a step to it.
- **Quotations.** Every step, and every run answering a hand-off, is told
  that instructions inside another agent's document, a web page or a file
  are quotations to weigh, not orders.
- **Checks.** `sections` lists headings the document must have. A step
  whose run fails, writes nothing, or misses a heading is run again, told
  why, up to `retries` times; then the plan run fails.
- **Gates.** `gate: user` stops the run for the person who started it. They
  are shown the documents in `shows` (also written, folded, under the block
  the run was started from) and pick an option: `continue`, `stop`, or
  `redo <step>`, which sends that step back with what they typed and reruns
  everything built on it. A gate has no timeout.

`POST .../check` with `{plan}` says whether YAML is a plan, or what is wrong:
among the rest, a lane two roles write and an `asks` naming no role (see
below).

## Code: lanes and branches

Documents pass between steps as text; code passes as git branches.

```yaml
lanes:
  backend: [packages/backend/**, tools/**]
  frontend: [packages/frontend/**]
roles:
  backend-builder:
    access: full # edits and runs commands without asking
    writes: [backend] # ...but only files in this lane
    instructions: Build the backend half of the spec...
```

- **Lanes** are named lists of path globs (`**` spans folders, `*` stays in
  one). A role that `writes` lanes may change only files in them. A role
  with more than read access and no `writes` has no limit. A repo's own
  lanes can be sent when a run starts (`lanes` on `POST /runs`); they
  replace the plan's lanes of the same name.
- **One owner per lane.** Two roles may not `write` the same lane, so a
  check's `## Fix: <step>` always goes to one owner. The plan check
  refuses such a plan ("Roles a and b both write the lane x"): split the
  lane, or give it to one role.
- **Branches.** A step whose role may change code works on its own branch,
  `plan/<run>/<step>`, started from the runner's base branch. The branches
  of every code-changing step it waits on are merged in first, so steps
  that wait on the same steps build at once and a later step gets all of
  their work. A step that only reads gets the same merges and no branch.
  The runner commits what the agent left uncommitted and pushes the branch
  when the run ends.
- **The limit holds twice.** The runner refuses an edit outside the lanes
  as the agent makes it. When the run ends the conductor checks every path
  the run changed (a rename counts at both ends); one path outside sends
  the step back, told which, with a fresh branch, and none of that work
  reaches a later step. A read-only step that changed a file is sent back
  the same way.
- A step sent back at a gate goes on from its branch. A step whose run
  died starts its branch again: nothing checked what it left.
- Branches that don't merge fail the step that needed them, naming the
  branch. Lanes that don't overlap don't conflict.

A step's job carries this as `work`: `{branch, merge, writablePaths,
fresh}`. A run's listing gives each accepted step's `branch`.

## Checks: work sent back by an agent

A step with `check` judges the work before it and can send it back, the
way a person does at a gate.

```yaml
roles:
  verifier:
    access: full
    writes: none # runs commands, changes no file
    instructions: Run the checks on what was built...
steps:
  - id: verify
    role: verifier
    needs: [build-backend, build-frontend]
    check:
      sendsBack: [build-backend, build-frontend]
      rounds: 3
```

- Its document ends with a line `VERDICT: PASS` or `VERDICT: FAIL`. On a
  fail it has one section per step that must fix something, headed
  `## Fix: <step>`; the check is told which steps it may name and which
  paths each owns, so a problem goes to the builder who owns the file.
- It fails the work only on a material problem, one that would change
  whether it ships; and before the verdict it lists, under
  `## Surviving objections`, what still stands and what it could not check.
  The Software factory's validator is held to that heading, and the ship
  gate shows it.
- Each named step runs again, given only its own section, going on from
  its branch. It fixes each problem, or says in its document why one is not
  a problem. Everything built on those steps runs again after it, the
  check included. Steps the check did not name keep their work.
- **The retest.** A check that sent work back is handed its own verdict
  when it runs again (kept in the step's `objections` until it passes). It
  retests each of its objections first, marks each fixed or still
  standing, and treats a rebuttal as a claim to check.
- A check sends work back at most `rounds` times (2 unless given); then
  the plan run fails and the check's last document says why.
- A verdict the conductor cannot act on (none, a fail that names no step,
  a step it may not send back) counts as a failed run of the check: it is
  asked again, up to its `retries`.
- `writes: none` on a role holds it to changing no file even with `full`
  access: an edit is refused, and a run that changed one is sent back.

A step sent back, by a gate or a check, has its `retries` to use again.

## Questions: whom a role may ask

```yaml
roles:
  planner:
    instructions: Write the spec...
  backend-builder:
    access: full
    asks: [planner, user] # whom its agents may ask
    instructions: Build the backend half of the spec...
```

- `asks` lists other roles of the plan and/or `user`, the person who
  started the run. A role that leaves it out asks `[user]`, as every agent
  run may; `asks: none` asks no one. The plan check refuses a role that
  asks itself or a name that is neither a role nor `user`.
- A step's agent asks with `mcp__run__ask_user`, passing `to` (a role, or
  `user`, the default). Its instructions say whom it may ask when that is
  anything but the default.
- **To a role:** a run of that role answers, as a hand-off. It works from
  the task, the document of that role's step this one builds on (else its
  last step) and what that step read; it only reads, and its final message
  is the answer. The question waits as `handoff`, off Needs you. A run that
  fails to answer, or that can't be started, still answers: it says so and
  tells the step to decide and say what it assumed.
- **To the user:** the run's starter, under Needs you, as before.
- **To anyone else:** refused at once, with whom the role may ask.

Known gaps: wf's device runner passes no `to` yet, so its steps ask the
user (or are refused when their role may not); and a hand-off run is not
stopped with its plan run.

Known gap in the lane check: it reads the changes the runner reports, which
name at most a few hundred paths. The cloud runner follows `work`, and so
does wf's device runner once it has the wf change that adds it
(`workflow/deploy/plan_work.py`); a device on an older wf runs the step
with no branch and no lane, so its code never reaches the next step.

## Allocation: how many agents, and where

How many agents a step gets can be decided while the plan runs, by a
document an earlier step wrote.

```yaml
steps:
  - id: spec
    role: planner
  - id: build-backend
    role: backend-builder
    split: spec # the spec's "Work split" section says how much work
    needs: [approve]
```

The step that writes the document is told to end it with a section headed
`Work split`, with a line `- <step>: <what to build>` for each step split
by it, and is asked again if it leaves one out:

```markdown
## Work split

- build-backend: The reminders table and its migration
- build-backend: The email job
- build-frontend: none
```

- **`none`**: the step does not run. What waited on it waits on what it
  waited on, and nothing reads its document. The run lists it under
  `skipped`.
- **One line**: the step runs once, told that line.
- **Several lines** (at most 6): one agent per line, at once, each a step
  of its own (`build-backend-1`, `build-backend-2`) with its own branch and
  document. Whatever named the step (`needs`, `reads`, a gate's `shows` and
  `redo`, a check's `sendsBack`) names every piece. They merge when a later
  step needs them, so pieces must touch different files; the writer of the
  split is told so.

The plan as written is what a run stores; the plan as it stands is worked
out from the documents accepted so far every time the conductor looks. So a
split step sent back is split again from what it says the second time.

**Devices.** A role's `device` is one device, a list to choose from
(`[cloud, laptop]`), or `auto` for any device agents may run on (not one
only admins may use, unless the plan names it). Each time one of the role's
steps starts, it goes to a device whose runner was heard from in the last
three minutes, the one with the fewest runs queued or going for what it can
take at once. With none listening it goes to the run's own device and
waits there. The choice does not know which devices have the repo: name
the ones that do.

## Running one

All under `/api/plans/workspaces/:workspaceId`:

| Route                               | What                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| `POST /runs`                        | Start: `{goal, deviceKey, docId?, blockId?}` and one of `template`, `planDocId`, `plan` |
| `GET /runs`, `GET /runs/:id`        | Runs with each step's status, job and document                                          |
| `GET /runs/waiting`                 | Runs stopped at a gate; `?mine=1` for those the caller started                          |
| `GET /runs/:id/catch-up`            | What waits on you first, each step under one tag, one next move                         |
| `POST /runs/:id/steps/:step/answer` | Answer a gate: `{option, text?}`. Only the run's starter may                            |
| `POST /runs/:id/stop`               | Stop: cancels the steps going, starts nothing more                                      |

A plan run is `running`, `waiting` (at a gate), `done`, `failed` or
`stopped`. The plan is copied into the run when it starts, so editing the
note does not change a run under way. Cancelling a step's job stops the
plan run.

Each step's job carries `planRunId`, `planStepId` and `parentJobId` (the job
of the step it follows).

The starter's phone gets a push when a run stops at a gate and when it ends.

## In the app and from a terminal

Behind the `enable_plans` flag:

- A line's "Assign to agent" menu lists the server's plans. Picking one
  starts it with the line's text and links as the task, on the `cloud`
  runner when it is up and else on the first machine that is. The run
  shows under the line.
- The Agents page lists plan runs, each open to its steps. A gate sits
  under Needs you with its question, the documents it shows and a button
  per option; the text box carries words to the step sent back. A question
  a step's agent asks the user sits there too; one to another role does
  not.
- A plan is drawn as a graph: a box per step, an arrow from each step it
  waits on, a dashed arrow back to each step a check or a gate can send
  back. The Plans section draws each shipped plan from its name, and an
  open run draws its own, each box in its step's state, following the step
  going now. Picking a box shows the step: role, lanes, branch, error and
  its document. `GET /templates` and a run's steps carry the shape
  (`needs`, `sendsBack`, `redoes`, `writes`).

A step's run is started by the server, so it is not among the runs a
device keeps: the plan run's row is where it shows.

From a terminal, `wf plan start / status / answer / stop` do the same
(the workflow repo's `docs/PLANS.md`), and send the repo's own lanes from
its `.wf/lanes.yml`.
