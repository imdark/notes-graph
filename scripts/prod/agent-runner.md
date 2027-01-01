# Cloud agent runner on prod

Runs NotesGraph agent jobs on the server the way `wf agent serve` runs them on
a Mac, so agents keep working with the Mac off. To NotesGraph it is one more
device, **Cloud (server)** (key `cloud`): pick it in an agent's settings, and
its runs queue, log, ask, push to the phone and stop like a Mac's.

- **Code:** `tools/agent-runner`, which claims jobs over the same HTTP API wf
  uses. It runs Claude Code through the Claude Agent SDK, signed in with your
  Claude subscription (a `claude setup-token` token) or an Anthropic API key.
- **The agent:** the prompt, the pre-approved tools, the MCP servers and the
  **automation** (setup steps, tools, teardown) all come from the server with
  each job (`plugins/registry/agent-profiles.ts`). The Mac follows the same
  profile.
- **Runs here:**
  - Claude Code agents: notes, web, and code tasks. A code task gets a git
    worktree of `RUNNER_REPO` on a `cloud/<job>` branch, and tools to install,
    test and typecheck.
  - Workflow agents, as wf tasks in the runner's own wf project **CLOUD**
    (markdown backend). `wf agent prepare-task` makes the ticket (`CLOUD-n`),
    branch and worktree, then hands the agent `wf ai`'s prompt and the task's
    skills. Its tickets and branches (`cloud-n-…`) can't collide with a Mac's
    `personal-n` ones. wf's home is `/work/home/.wf`, on the volume.
  - Research agents, with OmniSeek.
- **Mac only:** monitor commands, and agents with no harness picked.

`compose.yml` and `.env` live only on the box, so this file is the record.
Back both up before editing (`*.bak-<timestamp>`).

## Isolation

Agents here run shell commands and edit files, so the runner gets its own
container, holding none of the server's secrets.

- **Network:** it is on the `agents` network with `notesgraph` (the API) and
  `omniseek`. Postgres and redis are not on that network, so it cannot reach
  them.
- **User:** it runs as the non-root `node` user (uid 1000), with memory and process limits.
- **Its secrets are only:**
  - the Claude subscription token (or API key)
  - a NotesGraph token for the user it acts for
  - a GitHub token scoped to the one repo
- **How Claude sees them:** Claude sees the GitHub token, so it can push its
  branch and open a PR. Setup steps and automation tools never see the Claude
  token or key.
- **Shut in (optional):** with `RUNNER_ISOLATE=1`, runs get a user of their own
  that can't read the runner's secrets and can reach only the credential proxy.
  See "Runs with their own user" below.

## What a run may not do by itself

The same limits as runs on a Mac (imdark/workflow#137). What counts as such a
file or header is asked of the wf in the image, so raise `WF_REF` to change it.

- **Push files that run by themselves** (`.github/workflows`, `.claude/`,
  `.mcp.json`, `hooks.json`, an editor's tasks): the run asks first, with the
  diff, as a question, so "Allow all" doesn't answer it. A yes covers those
  versions of the files, for that run. A plan step asks as it ends.
  Work a run leaves unpushed is pushed when it is over, except with such files
  in it: then it is on the run as `not-pushed.patch`.
- **Read secret files:** `.env` files (not `.env.example`), `~/.ssh`, `~/.aws`,
  Claude's sign-in, the terminals' MCP config, `/proc/*/environ`. The run's
  own `GH_TOKEN` stays in its environment.
- **Take grants from a skill:** `allowed-tools` and `hooks` are left out of a
  skill's header, so its tools ask like any other. A repo's Claude settings
  were never loaded.

It reads a command's words, so a push hidden in a script gets past it. It
stops a run that was misled, not one built to get out.

## 1. `/opt/notesgraph/compose.yml`

```yaml
agent-runner:
  image: notesgraph-agent-runner:prod
  container_name: notesgraph_agent_runner
  env_file: .env.agent-runner
  volumes:
    # Job directories, and the repo mirror kept between jobs.
    - /opt/notesgraph/data/agent-runner:/work
  networks: [agents]
  # The box has 7.8 GB and the app, search and embeddings need about 4 of
  # them, so the runner gets 4 GB and no swap: when a job goes over, the job
  # is what the kernel stops, not the app. At 6g with swap (2026-11-28 to
  # 2026-12-14) a job's two dev servers filled RAM and all 8 GB of swap and
  # the app answered 502. tsc on packages/frontend/core peaks at ~2.5 GB, so
  # there is room for one at a time: keep RUNNER_MAX_JOBS=1.
  mem_limit: 4g
  memswap_limit: 4g
  pids_limit: 512
  restart: unless-stopped
  depends_on: [notesgraph]
```

Add `agents` to the `networks:` of `notesgraph`, and of `omniseek` (see
`omniseek-sidecar.md`). Both keep `default` too. Declare the network at the
end:

```yaml
networks:
  agents: {}
```

The volume must be writable by the container's `node` user (uid 1000):
`sudo install -d -o 1000 -g 1000 /opt/notesgraph/data/agent-runner`.

## 2. `/opt/notesgraph/.env.agent-runner`

This is a separate env file, so the runner never gets the server's `.env`.
Make it mode 600.

```
RUNNER_NG_URL=http://notesgraph:3010
RUNNER_NG_TOKEN=<NotesGraph access token of the user agents run as>
RUNNER_WORKSPACES=<workspace id>[,<workspace id>…]
# Claude: an API key, billed per use. Task runs use it whenever it is set …
ANTHROPIC_API_KEY=<key from console.anthropic.com>
# … and without one, your subscription (run `claude setup-token` on your
# Mac; runs share its session limits). Set both and a run whose key is out
# of credit ("Credit balance is too low") goes on with the subscription; the
# key is tried again 30 minutes later:
# CLAUDE_CODE_OAUTH_TOKEN=<token from claude setup-token>
RUNNER_REPO=https://github.com/imdark/notes-graph
# Fine-grained token, that repo only. Read and write on Contents, Pull
# requests and Actions. Deploys start deploy-prod.yml, which needs Actions.
GH_TOKEN=<fine-grained token>
OMNISEEK_URL=http://omniseek:8765
OMNISEEK_TOKEN=<from /opt/notesgraph/data/omniseek/credentials/omniseek_http.json>
# One agent run at a time: two typechecks do not fit in the runner's 4 GB.
# This is also the default. Leave Cloud's "jobs at once" blank in the app: a
# number there overrides it.
RUNNER_MAX_JOBS=1
# Automations (workspace code, no model) run beside it in a lane of their
# own, so a run that takes all night doesn't hold them up. Also the default.
RUNNER_AUTOMATION_JOBS=1
# No web/mobile dev servers on this box (`yarn notesgraph dev`,
# `notesgraph bundle --dev`, so each app's own `dev` script, and
# scripts/debug-local-web-dev.sh refuse): one takes 1-2.5 GB. Jobs check with
# tests, typecheck and lint, and say the change was not seen in a browser.
NOTESGRAPH_NO_DEV_SERVER=the cloud runner shares the production host
# The Headroom proxy Claude Code goes through when the server's Headroom
# plugin has agentRuns on (see "Headroom" below). Default http://127.0.0.1:8787.
# RUNNER_HEADROOM_URL=http://headroom:8787
# A policy file turns on the credential proxy (see "Credential proxy" below).
# RUNNER_CREDENTIAL_PROXY=/etc/notesgraph/credential-policy.json
# Runs with their own user, reaching only that proxy (see "Runs with their own
# user" below; it also needs a change in compose.yml).
# RUNNER_ISOLATE=1
# RUNNER_CREDENTIAL_PROXY_PORT=3128
```

## Suspended runs

A run that has waited 10 minutes for an answer is suspended: its Claude
process is killed and the job's slot goes to the next job. The answer queues
the job again, and the claim that follows resumes the same Claude session.

- **The limit** is the server's `NOTESGRAPH_AGENT_SUSPEND_WAITING_MINUTES` (in
  the server's `.env`; `registry.suspendWaitingMinutes` in its config). `0`
  turns suspending off.
- **A run is only suspended when it is idle.** With another tool call, a
  subagent or a background task still going, it keeps waiting as before.
- **What is kept:** the job's directory with `suspended.json` in it, under
  `/work/jobs/<job id>`, and Claude's session in `/work/home` (`/work/agent`
  with `RUNNER_ISOLATE=1`). Both are on the
  volume, so a suspended run outlives a restart or a new image. Don't delete
  them while the job waits. If the session is gone, the run starts over in the
  files it left.
- **Stopped while suspended:** the runner removes the directory within 10
  minutes. The log says `removed <job id>: it ended while suspended`.
- **Mac devices** (`wf agent serve`) don't suspend yet.

To measure it, on a Mac with the repo:
`npx tsx scripts/measure-suspended-run.mts` (no server, no model cost).

## Headroom (optional)

[Headroom](https://github.com/headroomlabs-ai/headroom) compresses what the
model reads (tool output, logs, JSON) in a local proxy. The server's
`headroom` settings (admin settings, or `NOTESGRAPH_HEADROOM_*` env) turn it on:

- `copilot`: the AI assistant's Anthropic/OpenAI calls go to `proxyUrl`.
  Providers with a custom base URL are skipped.
- `agentRuns`: runs are told to send Claude Code to the runner's
  `RUNNER_HEADROOM_URL`. If nothing answers there, the run goes on without it
  and says so in its log.
- `terseResponses`: adds a "be concise" line to the end of the system prompt,
  for chat and for runs. Headroom does not have to be running for this one.

Run the proxy with telemetry off. Its own response steering
(`HEADROOM_OUTPUT_SHAPER`) is not needed: `terseResponses` does that job.

```sh
uv tool install --python 3.13 "headroom-ai[proxy]"
HEADROOM_TELEMETRY=off headroom proxy --port 8787
```

## Credential proxy (optional, off by default)

With `RUNNER_CREDENTIAL_PROXY=<policy.json>` set, the runner starts a local
HTTPS proxy and Claude Code goes out through it with placeholders where the
API keys were. The proxy reads the real key, from the macOS Keychain or from
the runner's own environment, and puts it in the request's header, replacing
any value the run sent.

```json
{
  "rules": [
    {
      "host": "api.anthropic.com",
      "header": "x-api-key",
      "keychain": "notesgraph-agent-anthropic",
      "placeholderEnv": "ANTHROPIC_API_KEY"
    },
    {
      "host": "api.github.com",
      "header": "authorization",
      "prefix": "Bearer ",
      "keychain": "notesgraph-agent-github",
      "placeholderEnv": "GH_TOKEN"
    },
    { "host": "*.githubusercontent.com" }
  ]
}
```

- Each rule names a host (`*.example.com` matches subdomains, not
  `example.com`). An exact host beats a wildcard, and among wildcards the
  longest wins. A host no rule names is refused with 403. NotesGraph's and
  OmniSeek's hosts are added on their own, without a key.
- A rule with `header` and `keychain` intercepts TLS and injects the generic
  password whose service is `keychain` (`account` narrows it). A rule without
  them only tunnels the connection.
- Where there is no Keychain (this box), give `env` instead of `keychain`: the
  name of the runner's variable that holds the key. Use it with
  `RUNNER_ISOLATE=1`; without it a run can read that variable from the
  runner's process.
- `placeholderEnv` vars get `credential-proxy-placeholder` in the run's env,
  in place of the real key.
- Store a key with `security add-generic-password -s notesgraph-agent-anthropic
-a agent -w`. The runner reads it with `security find-generic-password`.
- Each run signs in to the proxy with its own credentials, set in its
  `HTTPS_PROXY`. They stop working when the run ends: 407.
- The proxy's CA is in `$RUNNER_WORK_ROOT/credential-proxy/` and goes to
  Claude Code as `NODE_EXTRA_CA_CERTS`. Clients that don't read that variable
  (curl, git, Python) reject intercepted hosts. Tunnelled hosts work for them.
- Other answers: 503 when the key can't be read, 502 when the host can't be
  reached.

Limits:

- **By itself it doesn't stop a process that ignores `HTTPS_PROXY`**, and the
  run is still the runner's own user. `RUNNER_ISOLATE=1` closes both on Linux.
  On a Mac both stay open: that takes pf rules and a separate user.
- Without `RUNNER_ISOLATE=1`, plain HTTP doesn't go through the proxy, and
  Claude Code can't reach a NotesGraph whose address is `http://` on another
  host, as it is on this box. Turn the two on together here.
- Headroom is turned off for runs while the proxy is on. Claude Code would
  reach it directly, and it would send the placeholder key on to the API.
- Claude Code's own extras (npm update checks, telemetry hosts) are refused
  unless the policy names them. With them refused, Claude Code still made
  its API call through the proxy in testing.

## Runs with their own user (optional, off by default)

With `RUNNER_ISOLATE=1`, Claude Code and everything else a run starts (setup
steps, tools, git, teardown) run as the user `agent` (uid 1001), not as the
runner's `node`:

- **The runner's secrets are closed to it.** It can't read the runner's
  environment, the proxy's CA key, or `/work/home`. Its own home is
  `/work/agent`.
- **The credential proxy is its only way out.** A firewall rule on that user
  (`iptables -m owner`) lets it connect to `127.0.0.1:3128` and rejects the
  rest: DNS, IPv6 and other local ports too. The runner's own calls are not
  limited.
- **It fails shut.** The container stops with exit code 2 and the reason when
  it isn't root, has no `NET_ADMIN` or has no policy. Before its first job the
  runner also tries both as `agent`, reading its environment and connecting to
  NotesGraph, and stops if either works.

`start.sh` needs root for the firewall and the folders' owners. It then drops
to `node`, keeping the four capabilities it takes to start and stop a process
as `agent` and give it its folder. The run gets none.

### Turning it on

1. Write `/opt/notesgraph/credential-policy.json`. Everything a run may reach
   has to be in it; NotesGraph and OmniSeek are added on their own:

   ```json
   {
     "rules": [
       {
         "host": "api.anthropic.com",
         "header": "x-api-key",
         "env": "ANTHROPIC_API_KEY",
         "placeholderEnv": "ANTHROPIC_API_KEY"
       },
       { "host": "github.com" },
       { "host": "*.github.com" },
       { "host": "*.githubusercontent.com" },
       { "host": "registry.npmjs.org" }
     ]
   }
   ```

   A host has one rule, so one key. To run on the subscription instead, leave
   `ANTHROPIC_API_KEY` out of the env file and use `"header": "authorization"`,
   `"prefix": "Bearer "` and `CLAUDE_CODE_OAUTH_TOKEN` in both `env` and
   `placeholderEnv`. Don't set both here: the change to the other sign-in when
   a key is out of credit doesn't work behind such a rule.

2. In `compose.yml`, on `agent-runner`:

   ```yaml
   user: root
   cap_add: [NET_ADMIN]
   volumes:
     - /opt/notesgraph/data/agent-runner:/work
     - /opt/notesgraph/credential-policy.json:/etc/notesgraph/credential-policy.json:ro
   ```

3. In `.env.agent-runner`: `RUNNER_ISOLATE=1` and
   `RUNNER_CREDENTIAL_PROXY=/etc/notesgraph/credential-policy.json`.
4. Apply (below). The first start hands `/work/cache` and the job folders to
   `agent` and copies the wf home and Claude's sessions to `/work/agent`. With
   a large cache that takes a while; suspended runs go on afterwards.

To turn it off, set `RUNNER_ISOLATE=0` and start it once **with `user: root`
still there**, which gives the folders back to `node`. Then take the compose
lines out.

### What changes for a run

- A host missing from the policy gets 403, and the run's log names it:
  `Credential proxy: refused <host>`. Add it to the policy and restart.
- A server a run starts for its own tests can't be reached on `127.0.0.1`.
- `GH_TOKEN` and the tokens of the run's MCP servers are still handed to it.
- Runs share the one user, so `RUNNER_MAX_JOBS` above 1 doesn't keep them from
  each other.
- Terminals are not runs: they stay on `node`, with the runner's secrets.
  `RUNNER_TERMINALS=0` turns them off.

### Checking it

`node tools/agent-runner/container-test/isolation.mjs <image>` starts the image
with stand-ins for the API, NotesGraph and the internet, in about 40 seconds,
with no keys. It runs one probe with isolation off, on, after a restart and off
again, and tries three starts that must be refused.

## Interactive terminals

Beside its jobs the runner serves terminals, as `wf terminal serve` does on a
Mac: "New session" in the app (or the editor) can open Claude Code on
**Cloud (server)** and type into it live, with every Mac off.

- **Code:** `tools/agent-runner/terminal-serve.py`, started by `start.sh`
  next to the job runner and started again if it stops. It runs wf's own
  server loop with the runner's NotesGraph token, for each of
  `RUNNER_WORKSPACES`, as the runner's device.
- **Claude:** the same binary the Agent SDK brings, as `claude`, signed in by
  the same API key (or `CLAUDE_CODE_OAUTH_TOKEN`) and given the workspace's
  NotesGraph MCP tools. Codex and Gemini are not installed here.
- **Where a session starts:** `/work/terminal/<repo>`, a clone of
  `RUNNER_REPO` made on first start. It is never pulled or reset by the
  runner: it is a working copy, and what a session leaves in it stays.
- **What a session can reach:** everything the container can. Unlike a job's
  setup steps, a terminal session's environment holds the runner's secrets
  (the Claude token, the NotesGraph token, `GH_TOKEN`). Opening one needs
  workspace settings access, the same as on a Mac.
- **Settings:** `RUNNER_TERMINALS=0` turns terminals off;
  `RUNNER_TERMINAL_SHELL=1` also serves a plain shell.
- **Check:** `docker logs notesgraph_agent_runner | grep terminal-serve` says
  `serving terminals for cloud in <workspace>`, and the device shows as
  connected under Sessions.

## 3. Apply

```sh
cd /opt/notesgraph
docker compose -f compose.yml --env-file .env up -d omniseek agent-runner
docker compose -f compose.yml --env-file .env up -d --force-recreate notesgraph   # joins `agents`
docker logs -f notesgraph_agent_runner   # "serving cloud for 1 workspace(s)"
```

The image is built by each deploy (`redeploy.sh`, "agent runner image"),
and only when `tools/agent-runner` or `yarn.lock` changed.

## Check

- **The device:** "Cloud (server)" appears in an agent's device picker.
- **A run:** a Claude Code agent on it runs with the Mac's runner stopped. Its
  log starts `$ claude … (claude-code, job …, cloud)`.
- **Deploys:** the runner's log has no "GH_TOKEN can't start workflows"
  warning. To check by hand, ask for a workflow that doesn't exist; a 404
  means the token may start workflows, a 403 means it lacks Actions write:
  `docker exec notesgraph_agent_runner gh api -X POST repos/imdark/notes-graph/actions/workflows/no-such.yml/dispatches -f ref=main`
- **Isolation:** from inside the runner, postgres is unreachable:
  `docker exec notesgraph_agent_runner sh -c 'timeout 3 bash -c "</dev/tcp/postgres/5432"' && echo REACHABLE || echo blocked`
- **Runs with their own user:** the log says `runs are isolated: user agent
(uid 1001)`, and as that user nothing answers directly:
  `docker exec -u agent notesgraph_agent_runner curl -sS -m 5 https://api.github.com`
  fails with "Could not resolve host".

## Disk

A code task's tools (`install_deps`, `run_tests`, `typecheck` and the
`code_*` ones) don't install into its worktree. They link one install shared by every job with
the same `yarn.lock` and `package.json` files (`scripts/shared-deps.sh`).
That install is a few GB in `/work/cache/deps/<key>`. The first job after a
manifest change makes it, in a few minutes; later jobs link it in seconds.
A new install deletes the ones nobody has linked for two days. Keep the
space for two of them free.

The `code_*` tools (`scripts/code-graph.mjs`, `scripts/code-mentions.mjs`) keep parsed files in
`/work/cache/code-graph`: about 30 MB for one checkout, and at most about three
times that as branches differ. It is safe to delete: the next call
parses the repo again.
