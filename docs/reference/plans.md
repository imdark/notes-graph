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
- **Checks.** `sections` lists headings the document must have. A step
  whose run fails, writes nothing, or misses a heading is run again, told
  why, up to `retries` times; then the plan run fails.
- **Gates.** `gate: user` stops the run for the person who started it. They
  are shown the documents in `shows` (also written, folded, under the block
  the run was started from) and pick an option: `continue`, `stop`, or
  `redo <step>`, which sends that step back with what they typed and reruns
  everything built on it. A gate has no timeout.

`POST .../check` with `{plan}` says whether YAML is a plan, or what is wrong.

## Running one

All under `/api/plans/workspaces/:workspaceId`:

| Route                               | What                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| `POST /runs`                        | Start: `{goal, deviceKey, docId?, blockId?}` and one of `template`, `planDocId`, `plan` |
| `GET /runs`, `GET /runs/:id`        | Runs with each step's status, job and document                                          |
| `GET /runs/waiting`                 | Runs stopped at a gate                                                                  |
| `POST /runs/:id/steps/:step/answer` | Answer a gate: `{option, text?}`. Only the run's starter may                            |
| `POST /runs/:id/stop`               | Stop: cancels the steps going, starts nothing more                                      |

A plan run is `running`, `waiting` (at a gate), `done`, `failed` or
`stopped`. The plan is copied into the run when it starts, so editing the
note does not change a run under way. Cancelling a step's job stops the
plan run.

Each step's job carries `planRunId`, `planStepId` and `parentJobId` (the job
of the step it follows).

The starter's phone gets a push when a run stops at a gate and when it ends.
