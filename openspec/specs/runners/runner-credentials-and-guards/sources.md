# runner-credentials-and-guards: sources

## Code

- `tools/agent-runner/src/credential-proxy.ts`: the proxy: a run's credentials, `CONNECT`, the intercepted, tunnelled and plain HTTP paths, the CA, the secret readers and their cache.
- `tools/agent-runner/src/credential-policy.ts`: the policy file's form, host matching, setting the header, the placeholder variables, the hosts always allowed.
- `tools/agent-runner/src/agent-user.ts`: runs as the user `agent`: starting a command, the job's files, the check before the first job.
- `tools/agent-runner/start.sh`: `RUNNER_ISOLATE`: the firewall rules, the folders' owners, the capabilities the runner keeps, the refused starts.
- `tools/agent-runner/src/push-guard.ts`: the push question, what a yes covers, the plan step's push, the teardown filter and `not-pushed.patch`.
- `tools/agent-runner/src/approval-gate.ts`: the profile's gates, the held call, how an answer is compared, and when an approval is spent or lapses.
- `tools/agent-runner/src/wf-rules.ts`: asking the wf in the image which files a push sends and what a skill header may hold; the denied secret files.
- `tools/agent-runner/src/run-job.ts`: where a run gets the proxy's environment, the denials, the push guard and the gate; the Headroom skip.
- `tools/agent-runner/src/main.ts`: `RUNNER_CREDENTIAL_PROXY`, `RUNNER_ISOLATE`, the start log and the warning off macOS.
- `tools/agent-runner/src/serve.ts`: the push filter for the clean-up of a run stopped while suspended.
- `tools/agent-runner/src/suspend.ts`: keeps the push answers and approvals of a suspended run; which `suspended.json` is believed.
- `tools/agent-runner/src/skills.ts`: cleans a skill's header before the run gets it.
- `tools/agent-runner/Dockerfile`: installs the pinned wf the rules are asked of; the user `agent` and iptables.
- `scripts/prod/agent-runner.md`: the operator's guide to the proxy and the push guard; read as a doc, not as evidence.

## Tests

- `tools/agent-runner/src/__tests__/credential-proxy.spec.ts`: a real proxy against a local HTTPS host: the placeholder, 403, 407, 503, the tunnel, the secret cache.
- `tools/agent-runner/container-test/isolation.mjs`: the image itself, isolated and not, on a network of stand-ins; needs Docker, so it is run by hand and not in CI.
- `tools/agent-runner/src/__tests__/agent-user.spec.ts`: whom a run's commands run as and when it is signed in to the proxy, the job's files, the check before the first job, a planted `suspended.json`.
- `tools/agent-runner/src/__tests__/credential-policy.spec.ts`: host matching, setting the header, refused policies, the hosts always allowed, placeholder variables.
- `tools/agent-runner/src/__tests__/push-guard.spec.ts`: the agent's push, a plan step's push, unpushed work, a run suspended on the question, and wf's own rules where `RUNNER_WF_PYTHON` is set.
- `tools/agent-runner/src/__tests__/approval-gate.spec.ts`: the gate and the answers that open it.
- `tools/agent-runner/src/__tests__/suspend.spec.ts`: approvals and answers that last through a suspension.
- `tools/agent-runner/src/__tests__/runner.spec.ts`: a run with the proxy off and on, the Headroom skip, a gated tool in a whole run.
- `tools/agent-runner/src/__tests__/skills.spec.ts`: a skill loads only with its grants out.

## Related specs

- `runners/cloud-agent-runner`: the runner these guards are part of: runs, questions, suspension, teardown, skills.
- `runners/runner-protocol`: the question and artifact calls the guards make.
- `agents/run-questions-and-approvals`: how a question and "Allow all" work on the server and in the app.
- `agents/agent-definitions`: the profile's `gates`.
- `agents/plans`: plan steps, whose branch the runner pushes.
- `agents/skill-library`: the skills whose headers are cleaned.
- `workflow: safety/push-guard`: which files run by themselves and how a push is read from a command; the runner asks wf and does not decide.
- `workflow: safety/repo-trust-limits`: the header fields a skill keeps, and the secret file list the runner copies.
- `workflow: runner/cloud-runner-contract`: the names the runner imports from wf (`pushes`, `Push`, `changes`, `GitError`, `without_grants`) and that they work in a bare environment.

## Requirements with no test

- The policy file is a list of host rules, checked at start: a file that cannot be read or is not JSON, and a bad `header`. The other refusals are tested.
- A rule's fields have a fixed form: a `prefix` that is not text, an empty value, and the lower-cased header.
- Each run goes through the proxy with credentials of its own: the `NO_PROXY` value and the transcript line.
- A placeholder stands in for each key the policy names: that `ANTHROPIC_API_KEY` is left out on a token sign-in with the proxy on.
- The proxy serves only runs that are going: the 407 "the run is over" on a connection that stayed open.
- A host no rule allows is refused: a target that is not `host:port`.
- The proxy sets the secret header on the way out: the 502.
- Headers about the hop are not passed on: the headers other than `proxy-authorization`, and the answer's headers.
- A rule with no header lets the connection through untouched: the 502.
- Secrets come from the macOS Keychain or the runner's environment and are kept for a minute: the Keychain read, its 10 second limit and the warning. The one minute reuse and `env` are tested.
- The proxy listens on the local machine and takes only CONNECT: the start log.
- The proxy's CA is kept on the work volume, readable by the runner only.
- Secret files are closed to the agent's file reads.
- A push of files that run by themselves waits for the person's yes: the 12,000 character cut and the "(deleted)" mark. That the wait is longer than a day is tested.
- A push that cannot be checked or asked about is refused: the run stopped while the question waits.
- A plan step's push is asked about as the agent ends: that nothing is asked while a background task works.
- The runner does not push a plan step's unapproved files: a checkout that cannot be checked.
- Teardown does not push unapproved files, and saves the work as a patch: work that cannot be checked.
- A patch that cannot be saved is said in the transcript.
- The runner takes the push and skill rules from the wf in its image: the 120 second limit and the bare environment; the rest runs only where `RUNNER_WF_PYTHON` is set, and is skipped elsewhere.
- A push is measured against the remote's default branch.

## Open questions

- A host's certificate is made once and reused from disk. Nothing renews it after its 397 days, or the CA after its 3,650.
- An approval covers a gated call's input, not the files it reads: `render` with the same arguments renders whatever `edit/edl.json` holds by then.
- The push guard takes only the exact answer `Push it`; `push it` or `Push it.` is a refusal, while the approval gate ignores case and end punctuation.
- A run moved here from another device starts with no approvals on record and asks again (stated in the code's notes; no test).
- The policy is read after the runner has registered its device, so a runner with a bad policy file registers as an agent target and then stops.
- When wf cannot be asked, the push guard refuses every `Bash` call of every run, not only pushes; a runner whose wf is broken can run no shell command.
- A plan step whose agent ended with no result is not checked again by the runner, because the runner does not push its branch then.