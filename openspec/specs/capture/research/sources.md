# research: sources

## Code

- `packages/backend/server/src/plugins/research/controller.ts`: the research API, `GET /tools` and `POST /tools/:name`, with `assertReady`.
- `packages/backend/server/src/plugins/research/omniseek.ts`: `OmniSeekClient`, `RESEARCH_TOOLS`, `MAX_RESULT_CHARS`, `resultText`, `rpcReply`, the 10 minute tool list.
- `packages/backend/server/src/plugins/research/config.ts`: the config keys `research.omniseekUrl` and `research.omniseekToken`.
- `packages/backend/server/src/plugins/research/index.ts`: `ResearchModule`, which also hands the client to the chat's web tools.
- `packages/backend/server/src/core/auth/guard.ts`: `AuthGuard`, the server-wide sign-in check that runs before the research API.
- `packages/frontend/core/src/modules/agents/services/research-tools.ts`: `ResearchToolsService`, `toToolSpec`, `RESEARCH_TOOL_RULES`, `CALL_TIMEOUT_MS`, the messages when research cannot be reached.
- `packages/frontend/core/src/modules/agents/services/executor.ts`: `placeRun`, `researchOnDevice`, `RESEARCH_WALL_CLOCK_MS`, `modelLabel`, `searchKey`, `searchLabel`, `runWithTools` (the tool loop of a research run in the app).
- `packages/frontend/core/src/modules/agents/services/cloud-runner.ts`: `CloudAgentRunnerService.available`, whether the server lists the Copilot feature.
- `packages/frontend/core/src/modules/agents/services/remote-runner.ts`: `RESEARCH_MODEL` and `CLOUD_DEVICE_KEY`.
- `packages/backend/server/src/plugins/registry/agent-profiles.ts`: `RESEARCH_SYSTEM_PROMPT`, the method a research run on a runner is told, and `WEB_READING_MODELS`.
- `packages/backend/server/src/plugins/registry/fan-out.ts`: `FAN_OUT_TOOLS` (`plan_fan_out`, `submit_answer`, `check_fan_out`), `FAN_OUT_SCRIPT` (the prompts, the schema check, the report) and `FAN_OUT_LIMITS`.
- `packages/backend/server/src/plugins/registry/web-read.ts`: `readsPublicWeb`, `readOnlyCurlHosts`, `shellWords`, `CURL_SWITCHES`, `SHORT_SWITCHES`, `CURL_OPTIONS`, `JQ_UNSEEN`, `publicHost`, `PRIVATE_RANGES`, `LOCAL_NAME`.
- `packages/backend/server/src/plugins/registry/jobs.ts`: `ask`, where a research run's `Allow Bash?` question is checked with `readsPublicWeb`.
- `tools/agent-runner/src/query-log.ts`: `QueryLog`, `lookupsOf`, `isGap`, open and closed gaps, the rounds of searching again, the rendered table and `query-log.md`.
- `tools/agent-runner/src/run-job.ts`: makes the query log for a profile that names `omniseek`, hooks it to tool calls, keeps its rows over a wait and saves it at the end.
- `tools/agent-runner/src/run-tools.ts`: the `query_log` tool.
- `tools/agent-runner/src/narrate.ts`: `countFound`, the hit count of a note search.
- `packages/backend/server/src/plugins/registry/research-reviews.ts`: `ResearchReviewService`, `REVIEWERS`, `reviewInstructions`, `researchNoteOf`, `REVIEW_MAX_COST_USD`.
- `packages/backend/server/src/plugins/registry/config.ts`: the config key `registry.researchReviews`.
- `packages/backend/server/src/core/doc/blocksuite-headless.ts`: `appendSection`, which adds a review section at the end, makes its top headings level 3 and skips one whose run link is already in the note.
- `scripts/prod/omniseek-sidecar.md`: how the OmniSeek service is run beside the server (a document, not code).

## Tests

- `packages/backend/server/src/plugins/research/__tests__/controller.spec.ts`: the research API: off until configured, read access, the allowlist, args.
- `packages/backend/server/src/plugins/research/__tests__/omniseek.spec.ts`: JSON and event-stream replies, result text, the 40,000 character cap.
- `packages/frontend/core/src/modules/agents/services/executor.spec.ts`: "AgentExecutorService research runs": the tool loop, the run without a server model, unknown tools, searches run together and not repeated.
- `packages/backend/server/src/plugins/registry/__tests__/fan-out.spec.ts`: the three fan-out tools, run as the runner runs them, and the profile's words on them.
- `packages/backend/server/src/plugins/registry/__tests__/web-read.spec.ts`: which curl commands are a read of a public page.
- `packages/backend/server/src/plugins/registry/__tests__/jobs.spec.ts`: the research method in the profile's instructions, and a research run's curl in the question path.
- `tools/agent-runner/src/__tests__/query-log.spec.ts`: rows for each kind of look-up, the rendered log, the research loop and what closes a gap.
- `tools/agent-runner/src/__tests__/runner.spec.ts`: "the query log": the tool and the file on a research run, kept when the run fails, not kept for other runs.
- `tools/agent-runner/src/__tests__/suspend.spec.ts`: the query log has the rows from before a wait, and the research loop goes on where it was.
- `packages/backend/server/src/plugins/registry/__tests__/research-reviews.spec.ts`: when reviews are queued, the title rule, the sections added.
- `packages/backend/server/src/core/doc/__tests__/append-section.spec.ts`: the added section: last in the note, its headings lowered, not added twice for one link.

## Related specs

- `runners/cloud-agent-runner`: the check of OmniSeek before a research run and the run that goes on without it, the `run` tools and `verify_sources`.
- `agents/agent-definitions`: the `research` profile (servers, allowed tools, the `omniseek-investigate` skill, `fetch_source`) and the "Research (OmniSeek)" harness of an agent.
- `agents/run-questions-and-approvals`: what the server does with a permission question (allowed at once for a research run's read of a public page, at every access level); this spec only says which curl commands count as a read.
- `agents/ai-chat`: the chat's `web_search` and `web_crawl`, which use the same OmniSeek client.
- `agents/agent-spend-and-routing`: which model a research run gets, and the rule that gives a run with a spend limit under $1 a cheaper model (why a reviewer's limit is $0.90).
- `agents/agent-run-lifecycle`: queued and finished runs, and the quiet limit of a research run.
- `agents/skill-library`: skills in the prompt of a run in the app.
- `agents/agent-memory-and-rules`: the rules in the prompt of a run in the app.
- `inherited/accounts-workspaces-sharing`: sign-in and the workspace roles behind `Workspace.Read` and `Doc.Update`.
- `runners/runner-credentials-and-guards`: the runner's network policy lets OmniSeek through.
- `platform/production-operations`: the OmniSeek service on the production host.

## Requirements with no test

- The research API is off until OmniSeek is configured: the 404 of the `POST` route (the test lists the tools).
- The research API needs a signed-in user with read access: the signed-out caller, and the refusal of a user without access (the test only sees that the check is made).
- Only the read-and-search tools of OmniSeek are offered: the filter of OmniSeek's own list, the empty defaults and the 10 minutes it is kept.
- A research tool is called by name with its arguments: the dropped request.
- A tool result is returned as capped text: a part that is not text, and "Error: the tool failed".
- The server reaches OmniSeek by JSON-RPC over HTTP: all of it (address, headers, token, "OmniSeek answered").
- The reply is read from JSON or from an event stream: the "OmniSeek: <message>" failure.
- A research run in the app gets its tools from the research API: the 300 and 120 character cuts, the type of an argument with no description, and the 3 minute limit.
- A tool the run was not offered is refused in the app: the failed call of an offered tool.
- A research run in the app fails with the reason when research cannot be reached.
- A research run goes to the server's runner or the device when the server has no model: a device list that cannot be read.
- A research run in the app is stopped after 20 minutes: the stop. The model label is tested.
- Look-ups in one reply run together and a repeated search is not run again: a repeat inside one reply, a tool named for "gather", and the `q` argument.
- A research run on a runner is told the research method: the confidence tags.
- A research run is told to keep a gap ledger and a list of dropped ideas: the words on `mcp__run__query_log`.
- A fan-out plan that could not be checked is refused: the limits on an item's, the prompt's and the schema's length.
- Every value in a helper's answer has evidence: a row with no values.
- A fan-out schema uses only keywords that are checked: `const`, `minLength`, `maxLength`, `minItems`, `maximum` and `additionalProperties: true`.
- A research run is told how to read pages and check its sources.
- A jq that could read the environment or load a file is not a read: `import`, `include`, `-L`, `--from-file` and `--library-path` are in no tested command.
- A reading curl uses only switches that send and write nothing: only `--silent`, `--head` and `--compressed` are in a tested command.
- One-letter switches may be joined in one word: only `-s`, `-S` and `-I` are in a tested command.
- A reading curl may shape its request only as a GET or HEAD: `-e`, and the header names other than `X-HTTP-Method-Override`.
- A reading curl may limit itself and print to standard output only: `--connect-timeout`, `--max-filesize`, `--limit-rate`, `--retry`, `--retry-delay`, `--retry-max-time` and `-r` are in no tested command.
- A research run on a runner records its searches and fetches: `search`, `semantic_search`, `search_blocks` and `slack_search`, and a `wget` row.
- A row says where it looked, for what and what came back: the cut to 300 characters.
- An OmniSeek row says which sources fell short: sources that errored, were skipped as down, were empty or were turned off in a sweep.
- An OmniSeek read is a fetch and its other tools are searches: the row of a tool other than search, read and gather, and a result that carries an `error`.
- A gather gives one row for each call inside it: an inner error with no text ("errored").
- The query_log tool lists gaps first: the escaping of `\` and a note in brackets.
- The query log is kept with the run as query-log.md: that nothing is saved when the run is suspended.
- A finished run that wrote a research note gets three reviews: the model, the skills, the titles, the parent and the $0.90 limit of the queued runs (the test checks the agent ids, the starter, the device, the note and the access).
- A reviewer is told to read, not to write or ask: the test only sees that the three instructions differ and name the note.
- A reviewer's answer becomes a section of the note: "The reviewer gave no answer." and "no reason given".
- A review section is added once and never without access: a reviewer run with no target note or no starter, and the logged failure.

## Open questions

- A review is queued for any agent run that creates a note titled "... research (YYYY-MM-DD)", whatever its model or profile. Whether only runs of the `research` model were meant is not stated.
- Reviews are queued on the device of the finished run with the model `claude-code`. The code reviewer's brief says "You are in a checkout of the user's repo"; on a device with no repository set up that is not true, and nothing checks it.
- The set that stops one run's end from being handled twice at once lives in one server process. With more than one process the checks on existing children and on the run link in the note are the only guard.
- `scripts/prod/omniseek-sidecar.md` says a signed-out `curl` of the tool list tells research on (401) from research off (404). The code refuses a signed-out caller before the "not set up" check, so that call answers the same on both; only a signed-in call shows the 404.
- `scripts/prod/omniseek-sidecar.md` quotes the app's message as "Research isn't set up on this server"; the app's full message is "Research isn't set up on this server: it needs OmniSeek (NOTESGRAPH_OMNISEEK_URL)."
- In the app the tool list is read with the default request limit, not the 3 minutes a tool call gets, so a slow OmniSeek fails the run at the start.
- The 20 minute clock of a run in the app has code to pause while a question waits, but only a run on a device raises a question, and such a run has no clock. Whether a run in the app was meant to ask questions is not stated.
- The runner checks that the lookup named in `closed` came later and found something, not that it answers the gap.
- The query log reads only `http` and `https` addresses out of a `curl` or `wget` command with a pattern; an address built by the shell is not recorded.
- The research API cuts a result to 40,000 characters, but the chat's web tools read the uncapped JSON of the same client.
