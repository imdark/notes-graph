# run-questions-and-approvals: sources

## Code

- `packages/backend/server/src/plugins/registry/jobs.ts`: `RegistryJobService`: `ask`, `answer`, `allowAll`, `openPermissions`, `steer`, `takeSteers`, `openQuestions`, the "Allow all" and fork parts of `enqueue`, `forkedJob`; `parseOptions`, `parseAttachments`, `ALWAYS_ALLOWED_PERMISSIONS`, `QuestionRouter`, `toQuestionDto`, `toSteerDto`, `toJobDto`, and the limits (`MAX_QUESTION`, `MAX_ANSWER`, `MAX_OPTIONS`, `MAX_OPTION`, `MAX_ATTACHMENTS`).
- `packages/backend/server/src/models/registry-job.ts`: `RegistryJobModel`: `ask`, `answer`, `allowAllTools`, `steer`, `takeSteers`, `openQuestions`, `listQuestions`, `ownArtifactKeys`; the kinds `QUESTION_KINDS`, `STEER_KIND`, `DECISION_KIND`, `HANDOFF_KIND`.
- `packages/backend/server/src/plugins/registry/controller.ts`: the routes `askQuestion`, `answerQuestion`, `allowAllTools`, `steerJob`, `openQuestions` and their permission checks.
- `packages/backend/server/src/plugins/registry/agent-profiles.ts`: `alwaysAsks`, `ALWAYS_ASK_COMMANDS`, `toolAlwaysAsks`, `MAX_DETAIL`, `WEB_READING_MODELS`, `ACCESS_LEVELS`, `parseAccess`.
- `packages/backend/server/src/plugins/registry/shell-commands.ts`: `shellCommands`: reads a Bash command through quotes, wrappers and nested shells.
- `packages/backend/server/src/plugins/registry/web-read.ts`: `readsPublicWeb`, `readOnlyCurlHosts`, `publicHost`, `PRIVATE_RANGES`: a curl that only reads public pages.
- `packages/backend/server/src/plugins/plans/service.ts`: registers itself as the question router; `route` and `handOff`.
- `packages/backend/server/src/plugins/registry/push.ts`: `questionAsked`, `questionsClosed`, called from here.
- `packages/backend/server/src/base/error/def.ts`: the status codes of the refusals: 400 for a bad request, 403 for a forbidden action, 404 for not found.

## Tests

- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: asking, choices, answering, "Allow all", the run's own tools, research reads, read-only refusal, messages to a run, plan routing, notifications.
- `packages/backend/server/src/plugins/registry/__tests__/agent-access.spec.ts`: what always asks and what "Allow all" covers.
- `packages/backend/server/src/plugins/registry/__tests__/paid-tools.spec.ts`: a paid tool always asks.
- `packages/backend/server/src/plugins/registry/__tests__/web-read.spec.ts`: which curl commands are a read of a public page.
- `packages/backend/server/src/plugins/registry/__tests__/artifacts.spec.ts`: a question's attachments.
- `packages/backend/server/src/plugins/registry/__tests__/job-forks.spec.ts`: a fork's access level, skills and "Allow all".
- `packages/backend/server/src/plugins/registry/__tests__/job-continues.spec.ts`: a follow-up's "Allow all".
- `packages/backend/server/src/plugins/registry/__tests__/job-lookups.spec.ts`: the list of waiting questions.
- `packages/backend/server/src/__tests__/models/registry-job-suspend.spec.ts`: "Allow all" and an answer on a suspended run.

## Related specs

- `runners/runner-protocol`: the runner's side: asking, polling for the answer, taking messages, suspending.
- `agents/agent-run-lifecycle`: the `waiting` state, and what suspending and waking do to a run.
- `agents/agent-definitions`: access levels, the tools a profile allows without asking, paid tools.
- `agents/plans`: whom a role may ask, and the run that answers a hand-off.
- `agents/run-review`: asking about a run (the forks) and a run's artifacts.
- `agents/run-move-and-checkpoint`: "Allow all" goes with a moved run.
- `apps/agent-push-notifications`: what is pushed for a question, and answering from the phone.
- `runners/cloud-agent-runner`: how the cloud runner puts a tool call to the server.
- `workflow: runner/agent-run-interaction`: the `run` MCP server (`ask_user`, `approve`, `set_title`, `upload_artifact`) and the steering hooks on `wf agent serve`.
- `workflow: runner/agent-job-runner`: `wf agent logs`, which prints a run's open questions.

## Requirements with no test

- Only a running run can ask, and what it asks is bounded: the route's permission check, the refusal of another `kind`, of empty text, and the 4,000 and 200,000 character cuts.
- A refusal's status code says what kind it is: the codes, and the 404 of a job that is not in the workspace (the tests call the service and check the messages).
- A question can show only the run's own files: that only the first 6 different keys are read.
- Only the starter answers, and a question is answered once: the route's permission check, and two answers arriving together.
- A permission is answered allow or deny and a question with text: the 20,000-character cut.
- Allow all can be turned on before the run asks anything: the route's permission check, and open permissions being allowed with it.
- The questions waiting across a workspace are listed oldest first: the order, the limit of 200 and what is left out (the test stubs the query).
- The starter can send a run a message while it works: the 20,000-character limit and the route's permission check.
- A message is delivered once and the transcript says so: the transcript line.

## Open questions

- A question of a run that has ended can still be answered: no check on the run's status stops it, and the answer is recorded.
- A question handed to another role (kind `handoff`) is not kept from the answer route as a message or a decision-log row is: its run's starter can answer it before the other role's run does. Whether that is meant is undecided.
- A question's attachments are cut to the first 6 keys before the keys of other runs are dropped, so a list that starts with 6 keys the job does not own shows none of its own that follow.
- "Allow all" from the start is set after the job is made, in a second write. A run claimed between the two could have a first permission wait.
- The read-only refusal covers only what reaches the server as a permission. A tool on the profile's own allow list never asks.
- `docs/reference/agent-push.md` describes answering from the phone and the push side. That is in `apps/agent-push-notifications`; nothing here rests on the doc.
- Mismatch with `workflow: runner/agent-run-interaction`: the `ask_user` tool on a wf device takes no `to`, so a plan step there cannot name the role it asks (see `agents/plans`).
- Mismatch with `workflow: runner/agent-job-runner`: `wf agent logs` prints an open `handoff` question as "? is asking you", though another role's run answers it.
