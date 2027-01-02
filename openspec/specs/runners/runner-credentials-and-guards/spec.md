# runner-credentials-and-guards Specification

## Purpose
What keeps a cloud agent run from holding secrets or shipping unreviewed changes on its own. The credential proxy puts API keys into a run's HTTPS requests on the way out, so the run holds placeholders. Isolation, when it is on, gives runs a user of their own that cannot read the runner's secrets and can reach nothing but that proxy. The push guard asks a person before a run pushes files that run by themselves, in CI or when someone opens the repository. The approval gate holds a tool back until the person approved that very call. Which files count for the push guard, and which fields a skill may carry, are wf's rules, asked of the wf installed beside the runner.

## Requirements

### Requirement: The credential proxy is off unless a policy file is named

The runner SHALL start the credential proxy only when `RUNNER_CREDENTIAL_PROXY` names a policy file. With the setting unset, a run SHALL get no `HTTPS_PROXY` and SHALL be started with the real key or token.

#### Scenario: the setting is unset

- **WHEN** a run starts on a runner with no `RUNNER_CREDENTIAL_PROXY` and the API key `sk-test`
- **THEN** Claude Code's environment has no `HTTPS_PROXY`, and `ANTHROPIC_API_KEY` is `sk-test`

### Requirement: The policy file is a list of host rules, checked at start

The policy file MUST be JSON of the form `{"rules": [...]}`, each rule with a `host` and optionally `header`, `prefix`, `keychain`, `env`, `account` and `placeholderEnv`. A `header` needs a `keychain` or an `env`, not both. The runner MUST NOT start on a file that cannot be read, is not JSON or has no `rules` ("credential policy: expected {"rules": [...]}"). A wrong rule MUST stop the start with "credential policy rule N:" and what is wrong.

#### Scenario: a header with no keychain

- **WHEN** the policy holds `{"host": "a.com", "header": "x-api-key"}`
- **THEN** it is refused with a message that says `header` and `keychain` go together

#### Scenario: two places for one key

- **WHEN** a rule has both `keychain` and `env`
- **THEN** the policy is refused with "not both"

#### Scenario: a placeholder name with a dash

- **WHEN** a rule's `placeholderEnv` is `a-b`
- **THEN** the policy is refused with a message that names `placeholderEnv`

#### Scenario: hosts that are not host names

- **WHEN** a rule's `host` is `a b`, or a bare `*`
- **THEN** the policy is refused with "bad host"

### Requirement: A rule's fields have a fixed form

A rule's `host` MUST be a host name of letters, digits, dashes and dots, with an optional leading `*.`; it is compared in lower case without a trailing dot. `header` MUST be a valid HTTP header name and is used in lower case. `env` and `placeholderEnv` MUST be upper-case variable names (`A-Z`, digits and `_`, not starting with a digit). `prefix` MUST be text when given, and every other field given MUST be text that is not empty.

#### Scenario: a header written with capitals

- **WHEN** a rule's `header` is `X-Api-Key`
- **THEN** the secret goes out in the header `x-api-key`

#### Scenario: a prefix that is a number

- **WHEN** a rule's `prefix` is `1`, written as a number
- **THEN** the policy is refused with `"prefix" must be a string`

### Requirement: A host is matched by its exact rule first, then by the longest wildcard

For a host the proxy SHALL use the rule whose `host` equals it, ignoring case and a trailing dot; else the rule `*.<suffix>` with the longest suffix that the host ends with. A wildcard SHALL NOT match the bare domain itself. A host no rule matches is not allowed.

#### Scenario: an exact rule and two wildcards

- **WHEN** the policy has rules for `*.example.com`, `*.api.example.com` and `api.example.com`
- **THEN** `api.example.com` uses the exact rule, `v2.api.example.com` the `*.api.example.com` rule, and `cdn.example.com` the `*.example.com` rule

#### Scenario: hosts that only look alike

- **WHEN** the same policy is asked about `example.com`, `example.com.evil.com` and `notexample.com`
- **THEN** none of them matches a rule

### Requirement: NotesGraph and OmniSeek are always allowed through untouched

When the policy has no rule that covers the host of the NotesGraph server or of the OmniSeek server the runner is set up with, the runner SHALL add a rule for that host with no header, so connections to it pass through the proxy unchanged.

#### Scenario: the policy does not name the NotesGraph host

- **WHEN** the policy covers `*.example.com` and the runner's servers are at `app.notesgraph.example` and `cdn.example.com`
- **THEN** one rule is added, for `app.notesgraph.example`, with no header

### Requirement: Each run goes through the proxy with credentials of its own

With the proxy on, Claude Code SHALL be started with `HTTPS_PROXY` and `https_proxy` set to `http://<job id>:<random token>@127.0.0.1:<port>`, `NO_PROXY` and `no_proxy` set to `localhost,127.0.0.1,::1`, and `NODE_EXTRA_CA_CERTS` set to the proxy's CA file. The transcript SHALL say "  Credential proxy: API keys are added on the way out; this run holds placeholders.". The run's credentials SHALL be taken away when the run ends, however it ends.

#### Scenario: a run on a proxied runner

- **WHEN** the job `job-1234abcd-ffff` runs with the proxy on
- **THEN** the run is signed in to the proxy under its job id, and signed out once when it ends

### Requirement: A placeholder stands in for each key the policy names

For each rule with a `placeholderEnv`, Claude Code's environment SHALL hold that variable with the value `credential-proxy-placeholder`, in place of a real value of the same name. A variable no rule names SHALL keep its value. When the run is signed in with the subscription token, `ANTHROPIC_API_KEY` SHALL be left out, a placeholder too.

#### Scenario: the policy names the API key

- **WHEN** the runner's API key is `sk-test` and a rule's `placeholderEnv` is `ANTHROPIC_API_KEY`
- **THEN** the run's `ANTHROPIC_API_KEY` is `credential-proxy-placeholder`, and no variable of the run holds `sk-test`

#### Scenario: a policy with one named variable

- **WHEN** one rule of the policy has `placeholderEnv: "EXAMPLE_TOKEN"`
- **THEN** the run gets `EXAMPLE_TOKEN=credential-proxy-placeholder` and no other placeholder

### Requirement: The proxy serves only runs that are going

The proxy MUST answer a `CONNECT` with 407 "Proxy Authentication Required" and `Proxy-Authenticate: Basic realm="agent-runs"` when it carries no credentials, a wrong token, or the credentials of a run that has ended. A request on an intercepted connection that stayed open past the run's end SHALL get 407 "credential proxy: the run is over".

#### Scenario: no credentials, a wrong token, and an ended run

- **WHEN** a `CONNECT` arrives with no credentials, then with the token `nope`, then with a run's own credentials after the run ended
- **THEN** each is answered 407

### Requirement: A host no rule allows is refused

The proxy MUST answer a `CONNECT` to a host no rule matches, or to a target that is not `host:port` with a port from 1 to 65535, with 403 "Forbidden" and write "! Credential proxy: refused <target> (no rule in the policy allows it)" to the run's transcript.

#### Scenario: a host outside the policy

- **WHEN** a run connects to `example.invalid`, which no rule names
- **THEN** the answer is 403 and the transcript says the proxy refused `example.invalid`

### Requirement: The proxy sets the secret header on the way out

For a rule with a `header`, the proxy SHALL end the run's TLS itself with a certificate for that host signed by its own CA, set the header to `<prefix><secret>` in place of any value the run sent in any letter case, and send the request on over TLS to the real host with the method, path, body and other headers unchanged. When the host cannot be reached the answer SHALL be 502 "credential proxy: <host> could not be reached".

#### Scenario: the run sends its placeholder

- **WHEN** a run posts `{"hi":1}` to `/v1/messages` with `X-Api-Key` set to its placeholder and `accept: text/x`
- **THEN** the host receives `x-api-key` with the real secret, `accept: text/x`, the same body and path, and no `proxy-authorization`

#### Scenario: the run sends no key

- **WHEN** a run sends a request with no `x-api-key`
- **THEN** the host still receives `x-api-key` with the real secret

#### Scenario: a header sent twice in two cases

- **WHEN** a request carries both `Authorization` and `authorization` and the rule's prefix is `Bearer `
- **THEN** one `authorization: Bearer <secret>` goes out

### Requirement: Headers about the hop are not passed on

On an intercepted connection the proxy SHALL NOT pass on the headers `connection`, `keep-alive`, `proxy-authorization`, `proxy-connection`, `te`, `trailer` and `upgrade`, neither from the run's request to the host nor from the host's answer to the run.

#### Scenario: the run's proxy credentials

- **WHEN** a run's request goes through the proxy to a host with a `header` rule
- **THEN** the host receives no `proxy-authorization` header

### Requirement: A rule with no header lets the connection through untouched

For a rule with no `header` the proxy SHALL connect the run to the host and pass bytes both ways without reading them, so the run sees the host's own certificate and its headers arrive as sent. When the host cannot be reached the answer SHALL be 502.

#### Scenario: a tunnelled host

- **WHEN** a run sends `x-api-key: mine` to a host whose rule has no header
- **THEN** the host receives `x-api-key: mine`, and the run sees the host's certificate, not the proxy's

### Requirement: A secret that cannot be read stops the request

When the secret for a rule cannot be read, the proxy MUST answer the request with 503 "the credential provider is unavailable", send nothing to the host, and write "! Credential proxy: couldn't read <keychain or env> for <host> (...)" to the run's transcript.

#### Scenario: the keychain is locked

- **WHEN** reading the secret fails with "keychain locked"
- **THEN** the run gets 503 and the transcript line carries "keychain locked"

### Requirement: Secrets come from the macOS Keychain or the runner's environment and are kept for a minute

The proxy SHALL read a rule's secret from the runner's own variable named by `env`, or as the generic password of the Keychain service named by `keychain` (and the account `account` when given), with a 10 second limit, and reuse it for 60 seconds. An empty item or variable counts as one that cannot be read. On a host that is not macOS the runner SHALL log a warning at start that names the hosts whose rule has a `keychain` and says requests there will get 503.

#### Scenario: a key in the runner's environment

- **WHEN** a rule has `env: "THE_KEY"` and the runner's `THE_KEY` is `from-the-env`
- **THEN** the host receives `from-the-env` in the rule's header

#### Scenario: two requests within a minute

- **WHEN** two requests for the same rule arrive within a minute, and then one for a rule with another `keychain`
- **THEN** the Keychain is read once for the first rule and once for the second

### Requirement: The proxy listens on the local machine and takes only CONNECT

Without isolation the proxy SHALL listen on `127.0.0.1` on a port chosen at start. A plain HTTP request to it MUST be answered 403 "only HTTPS through CONNECT goes through this proxy". At start the runner SHALL log "credential proxy on <url>: N host rule(s); runs that ignore HTTPS_PROXY are not stopped".

#### Scenario: a plain HTTP request

- **WHEN** a client sends `GET http://example.com/` to the proxy
- **THEN** the answer is 403 with "only HTTPS through CONNECT goes through this proxy"

### Requirement: The proxy's CA is kept on the work volume, readable by the runner only

The proxy SHALL keep its CA and host keys in `<RUNNER_WORK_ROOT>/credential-proxy/`, a folder with mode 0700 and key files with mode 0600, and reuse them across restarts. The CA certificate is valid for 3,650 days and a host's certificate for 397 days. When a host's certificate cannot be made the `CONNECT` SHALL be answered 500.

#### Scenario: a restart

- **WHEN** the runner starts again with the same work volume
- **THEN** it uses the CA already in `credential-proxy/` and makes no new one

### Requirement: Isolation gives runs a user of their own

With `RUNNER_ISOLATE=1` the runner SHALL run Claude Code, setup and teardown steps, the profile's tools and git in a job as the user `agent`, with no capabilities, none of the runner's environment and `HOME` at `<work root>/agent`, and SHALL read and write a job's files as that user. With the setting unset, runs SHALL run as the runner's user.

#### Scenario: a run looks for the runner's secrets

- **WHEN** a command in an isolated run reads `/proc/<runner>/environ`, the proxy's CA key or `/work/home`
- **THEN** each is refused

### Requirement: A runner that cannot isolate runs does not start

With `RUNNER_ISOLATE=1` the container MUST stop with exit code 2 and the reason when it is not started as root, when the firewall rules cannot be set, or when `RUNNER_CREDENTIAL_PROXY` is not set. Before it takes a job the runner MUST try, as `agent`, to read its own environment and to connect to NotesGraph, and stop with exit code 2 when either works.

#### Scenario: the container has no NET_ADMIN

- **WHEN** it starts with `RUNNER_ISOLATE=1` as root without that capability
- **THEN** it exits with code 2, says the firewall rules could not be set, and no job is claimed

#### Scenario: the firewall rule is missing

- **WHEN** the runner starts isolated and `agent` can connect to NotesGraph
- **THEN** it exits with code 2 and "RUNNER_ISOLATE=1, but a run is not shut in: it can reach <host>:<port> without the credential proxy"

### Requirement: An isolated run reaches the network through the credential proxy alone

With isolation on, a connection the user `agent` opens SHALL be rejected unless it goes to the proxy at `127.0.0.1` on port `RUNNER_CREDENTIAL_PROXY_PORT` (default 3128); DNS, IPv6 and other local ports are rejected too. The run SHALL be signed in to the proxy before its first setup step and signed out after its last teardown step, and its steps and tools SHALL get the proxy's variables as Claude Code does.

#### Scenario: curl past the proxy

- **WHEN** a command in an isolated run connects to a host by name, by IPv4 or by IPv6 address without the proxy
- **THEN** no connection is made

#### Scenario: the same host through the proxy

- **WHEN** it asks the proxy for `api.anthropic.com`, then for a host no rule names
- **THEN** the first gets the real key in its header, and the second gets 403

### Requirement: The proxy forwards plain HTTP for isolated runs

With isolation on, `HTTP_PROXY` and `http_proxy` SHALL be set too, and the proxy SHALL send a plain HTTP request on to a host whose rule has no `header`, and answer 403 for any other. `NODE_EXTRA_CA_CERTS` SHALL name a copy of the CA certificate that every user can read.

#### Scenario: NotesGraph over plain HTTP

- **WHEN** Claude Code calls the NotesGraph MCP server at `http://notesgraph:3010`
- **THEN** the call goes through the proxy and reaches it, without the run's proxy credentials

#### Scenario: a host with a key asked for over plain HTTP

- **WHEN** a run asks for `http://` on a host whose rule has a `header`
- **THEN** the answer is 403 and no key is sent

### Requirement: Only the runner's own record of a suspended run is believed

The runner SHALL read `suspended.json` only when it is a regular file, not a symlink, owned by the runner's user, and SHALL write it to a file it makes anew. Any other SHALL count as no record.

#### Scenario: a run leaves its own record

- **WHEN** `suspended.json` in a job's folder is a symlink, or was written by another user
- **THEN** the job is not resumed from it

### Requirement: A proxied run goes without context compression

With the credential proxy on, the runner SHALL NOT send a run through the Headroom proxy, even when its profile asks for compressed context, and SHALL write "  Headroom: skipped, because it would send the credential proxy's placeholder key to the API; this run's context is not compressed.".

#### Scenario: a profile that asks for compression

- **WHEN** a run whose profile asks for compressed context starts with the credential proxy on
- **THEN** Headroom is not probed, `ANTHROPIC_BASE_URL` is not set, and the transcript holds the "Headroom: skipped" line

### Requirement: Secret files are closed to the agent's file reads

Every run SHALL be started with read denials for `~/.ssh/**`, `~/.aws/**`, `~/.config/gh/**`, `~/.netrc`, `~/.wf/terminal/**`, `/proc/**/environ`, and, in any folder, `.env`, `.env.local`, `.env.*.local`, `.env.production`, `.env.prod`, `.env.staging`, `.env.development` and `.credentials.json`. `.env.example` SHALL stay readable.

#### Scenario: the agent reads a production env file

- **WHEN** the agent calls `Read` on a file named `.env.production`
- **THEN** Claude Code refuses the call

#### Scenario: the agent reads the example file

- **WHEN** the agent calls `Read` on `.env.example`
- **THEN** no denial applies

### Requirement: A push of files that run by themselves waits for the person's yes

Before each `Bash` call of the agent, the runner SHALL work out what the pushes in the command would send. When that holds unapproved files that run by themselves, it SHALL ask a question, not a permission: "This push changes files that run by themselves, in CI or when someone opens the repository:", a "- <path>" line each and "Push it?", with the options `Push it` and `Don't push` and the diff as detail (cut at 12,000 characters). The call waits up to 7 days. Other commands go ahead unasked.

#### Scenario: a push without such files, and a command that is no push

- **WHEN** the agent pushes a change to `b.txt`, and later runs `git status` with a changed `.github/workflows/x.yml`
- **THEN** neither is held and no question is asked

#### Scenario: a push that adds a workflow

- **WHEN** the agent runs `git push` with a new `.github/workflows/x.yml` holding `on: push`
- **THEN** a question with the options `Push it` and `Don't push` is put to the person, with `+on: push` in its detail

#### Scenario: a push that deletes such a file

- **WHEN** every version of a listed file in the push is a deletion
- **THEN** its line in the question reads "- <path> (deleted)"

### Requirement: A yes covers the file versions that were shown, for the rest of the run

When the person answers exactly `Push it`, the push SHALL go ahead, and later pushes of the same versions of those files SHALL go ahead in that run without a question. A changed version SHALL be asked about again. Any other answer SHALL refuse the push with "The user did not approve this push." followed by the files, "Their answer: <answer>" ("none" for an empty one) and "Take those changes out, or do what they say, before pushing again.".

#### Scenario: the same push twice

- **WHEN** the person approves a push of the workflow and the agent pushes again without changing it
- **THEN** the second push goes ahead and one question was asked

#### Scenario: the file changes after the yes

- **WHEN** the workflow is changed to `on: pull_request`, the agent pushes, and the person answers "Take the workflow out"
- **THEN** a second question is asked, and the push is refused with a reason that holds "Take the workflow out"

### Requirement: A push that cannot be checked or asked about is refused

When what a `Bash` command would push cannot be worked out, the runner MUST refuse the call with "Not pushed: what it changes could not be checked (<why>).". When the person cannot be asked, it MUST refuse with a reason that says the push needs the user's yes and they could not be asked. When the run is stopped while the question waits, the reason SHALL start "Not pushed, and stop here:".

#### Scenario: wf cannot be asked

- **WHEN** working out the push fails with "no wf"
- **THEN** every `Bash` call, `ls` included, is refused with "could not be checked (no wf)"

#### Scenario: the server is away

- **WHEN** a push changes a workflow and the question cannot be sent
- **THEN** the push is refused with a reason that holds "could not be asked"

### Requirement: A plan step's push is asked about as the agent ends

For a plan step whose branch the runner pushes, the runner SHALL ask the same question when the agent is about to end, about everything in the step's checkout, uncommitted changes included. A no SHALL send the agent back once with the refusal; when it ends again with the same file versions it may end. When nobody can be asked, or the checkout cannot be checked, the agent may end. The question SHALL NOT be asked while a background task of the run works or the run is being stopped.

#### Scenario: the person says no

- **WHEN** a step changed `.github/workflows/x.yml`, the agent ends and the person answers `Don't push`
- **THEN** the agent is sent back; when it ends again unchanged it ends, and one question was asked

#### Scenario: nobody can be asked

- **WHEN** the question cannot be sent as the agent ends
- **THEN** the agent ends and is not kept going

### Requirement: The runner does not push a plan step's unapproved files

Before the runner pushes the branch of a plan step that ended with a result, it MUST check the step's checkout again. When it holds files that run by themselves which nobody approved, nothing is pushed and the run MUST fail with "Not pushed: nobody approved its changes to files that run by themselves, in CI or when someone opens the repository:" and the paths. When the checkout cannot be checked, nothing is pushed and the run fails with the reason.

#### Scenario: the person said no

- **WHEN** the person answered `Don't push` and the step's files are unchanged
- **THEN** the runner's push fails with a message that holds "nobody approved"

#### Scenario: the person said yes

- **WHEN** the person answered `Push it`
- **THEN** the runner's push goes ahead

### Requirement: Teardown does not push unapproved files, and saves the work as a patch

When a run's work (the agent's folder, or `<job folder>/repo`) holds unapproved files that run by themselves, or cannot be checked, the runner SHALL leave out every teardown step whose command contains `git push`, write "! Work left unpushed was not pushed: <why>" to the transcript, and upload the work since it left `origin/HEAD` (since `HEAD` without one), uncommitted changes included, as the artifact `not-pushed.patch`. Otherwise teardown runs as written.

#### Scenario: unpushed work holds a workflow

- **WHEN** a run ends with one commit and an uncommitted `.github/workflows/x.yml`, and teardown has the steps `keep` (`git push -q origin HEAD`) and `clean`
- **THEN** only `clean` runs, the transcript says "  It is on this run as not-pushed.patch (git apply).", and the patch applied to a fresh clone gives both the commit's file and the workflow

#### Scenario: unpushed work without such files

- **WHEN** a run ends with only `b.txt` changed
- **THEN** both `keep` and `clean` run and nothing is uploaded

### Requirement: A patch that cannot be saved is said in the transcript

When the patch of unpushed work cannot be made or uploaded, the runner SHALL write "! It could not be saved to this run either (<why>)." to the transcript and SHALL still leave the pushing teardown steps out.

#### Scenario: the upload is refused

- **WHEN** the work holds an unapproved workflow and the artifact upload fails
- **THEN** the transcript holds the "could not be saved" line and the `git push` step does not run

### Requirement: A push answer lasts through a suspension

When a run is suspended while its push question waits, the file versions asked about SHALL be kept with the run. A yes given meanwhile SHALL let the same push through when the run goes on, without a second question. A run stopped while it waits SHALL push nothing in its clean-up, and its work goes to `not-pushed.patch`.

#### Scenario: the yes arrives while the run is suspended

- **WHEN** a run suspended on the push question is claimed again after the person answered `Push it`
- **THEN** the agent is told nothing has been pushed yet, pushes without being asked again, and the teardown push goes ahead

#### Scenario: the run is stopped while it waits

- **WHEN** the job is cancelled while suspended on the push question
- **THEN** the branch is not pushed and the run has the artifact `not-pushed.patch`

### Requirement: A gated tool is refused until the person picks the approving answer

For each `{tool, answer}` in the profile's `gates`, the runner MUST refuse a call of that tool unless the person approved that call: the same tool with the same input, whatever the order of the input's keys. The refusal SHALL start "<tool> waits for the person's approval, and none is on record for this call. Say what you will do and ask with mcp__run__ask_user, with "<answer>" as one of the options, worded exactly so". Other tools are not held.

#### Scenario: the agent renders before asking

- **WHEN** the gate is `mcp__automation__render` with the answer `Approve` and the agent calls the tool with nothing on record
- **THEN** the call is refused with a reason that names `mcp__run__ask_user` and "Approve"

#### Scenario: the person changes something, then approves

- **WHEN** a call was refused, and the person answers "Change something" to one question about it and "Approve" to the next
- **THEN** the call is refused after the first answer and runs after the second

#### Scenario: other arguments

- **WHEN** the person approved the call with `preview` "1" and the agent calls the tool without it
- **THEN** that call is refused, and the approved one still runs

### Requirement: The question shows the held call, and a yes opens only that

The refused call is held, and the next `ask_user` question to the person that has `answer` among its options SHALL show it as the question's detail: ""<answer>" allows this one call, once:", the tool and its input. An approving answer SHALL open only the call the question showed; to a question that showed none, it opens nothing.

#### Scenario: the person sees the call

- **WHEN** a call with `profile` "shorts" was refused and the agent asks with `Approve` among the options
- **THEN** the question's detail names the tool and `"profile": "shorts"`

#### Scenario: approved before any call

- **WHEN** the person answers "Approve" to a question asked before any gated call was refused
- **THEN** the first call of the gated tool is refused

### Requirement: An approval is good for one call, within 10 minutes

An approval SHALL be spent when its call goes ahead, whether or not the tool then succeeds, and SHALL lapse 10 minutes after the run got the answer. The same call after either MUST be refused until the person approves it again.

#### Scenario: the same call twice

- **WHEN** the person approved a call and the agent makes it twice
- **THEN** the first runs and the second is refused

#### Scenario: a late call

- **WHEN** the agent makes the approved call 10 minutes after the answer
- **THEN** it is refused

### Requirement: An approving answer is compared loosely, and only the person's counts

The runner SHALL compare an answer with the gate's `answer` ignoring letter case, surrounding spaces, a trailing "(Recommended)" and trailing `.` or `!`. An answer that only starts with the approving text SHALL NOT open the gate. An answer to a question put to another role of a plan (`to` other than `user`) SHALL NOT count.

#### Scenario: answers that approve

- **WHEN** the answer is `Approve`, `approve`, ` Approve. ` or `Approve (Recommended)`
- **THEN** the gate opens

#### Scenario: answers that do not

- **WHEN** the answer is "Change something", "Don't approve", "Approve the first half only" or empty
- **THEN** the gate stays shut

#### Scenario: another role approves

- **WHEN** the role `planner` answers `Approve` to a question put to it
- **THEN** the gate stays shut until the person answers `Approve`

### Requirement: An approval lasts through a suspension

Approvals not spent SHALL be kept with a suspended run and lapse at the same time as without the suspension. The call an open question showed SHALL be kept too, and an approving answer to it SHALL count from when the run goes on.

#### Scenario: approved while suspended

- **WHEN** a run is suspended on a question that showed a held call and the person answers `Approve` meanwhile
- **THEN** that call runs once when the run goes on

#### Scenario: approved before the suspension

- **WHEN** the person approved a call, and the run was suspended on another question before making it
- **THEN** the call runs after the run goes on within the 10 minutes, and is refused after them

### Requirement: The runner takes the push and skill rules from the wf in its image

To learn which files a push would send, and to clean a skill's header, the runner SHALL run the Python of the wf installed beside it (`RUNNER_WF_PYTHON`, default `/opt/wf/bin/python`) with only `PATH`, `HOME` and `LANG` in its environment and a limit of 120 seconds. It decides neither itself. When that Python cannot be started, exits with an error, answers something that is not JSON or answers an `error`, the push SHALL count as "could not be checked" with that reason.

#### Scenario: wf finds a workflow in a longer command

- **WHEN** the command is `git add -A && git commit -m x && git push`, or `sh -c 'git add . ; git push origin HEAD'`, with a changed workflow, on a runner with wf installed
- **THEN** wf's answer names the workflow with its diff, and the runner asks about it

#### Scenario: wf finds no push

- **WHEN** the command is `git status`
- **THEN** wf's answer holds no files and the call goes ahead

#### Scenario: wf answers an error

- **WHEN** the command is `cd $NOWHERE && git push` and wf answers that there is no such folder
- **THEN** the check fails with wf's reason, which holds "no folder"

### Requirement: A push is measured against the remote's default branch

Before the agent of a run that is not resumed starts, the runner SHALL set `origin/HEAD` in the run's checkout to the remote's default branch, as the remote says it. wf measures what a push would send from there, not from `RUNNER_REPO_BRANCH`. When the remote cannot be asked, the run goes on.

#### Scenario: a worktree of a bare mirror

- **WHEN** a run works in a worktree of the runner's bare mirror, which has no `origin/HEAD`, and the remote's default branch is `main`
- **THEN** `origin/HEAD` names `origin/main` before the agent starts

### Requirement: A skill loads only without the fields that grant tools or run hooks

Before a skill's `SKILL.md` is written for a run, the runner SHALL pass its text through wf's rule, which keeps only the header fields that describe or narrow a skill (such as `name` and `description`) and drops every other one, `allowed-tools` and `hooks` included, and write what comes back. A skill whose header cannot be cleaned SHALL NOT be loaded, and the transcript says "⚙ skill · <name> ✗ couldn't load it (...); going on without it".

#### Scenario: a skill that grants itself Bash

- **WHEN** a skill's header holds `allowed-tools: Bash` and `hooks: {}` above the body "Do it."
- **THEN** the file the run gets has neither field and still holds "Do it."

#### Scenario: the rule cannot be asked

- **WHEN** cleaning the header of skill `b` fails
- **THEN** `b` is not loaded and the transcript holds "skill · b ✗"
