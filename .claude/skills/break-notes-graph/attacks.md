# notes-graph seams and attack recipes

Leads for break-notes-graph, from the code at 2d6d245e (2026-12-22). Open
each cited line before you build an attack on it; the code moves.

## Seam map

| Seam                  | Actors and state                                                                                                                                                                                                                                    | Where                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Tabs, local workspace | One SharedWorker per browser holds the doc store; with `localStorage.disableSharedWorker === 'true'` each tab gets its own Worker. Doc updates also go over a BroadcastChannel per IndexedDB database. No polling.                                  | `packages/frontend/apps/web/src/app.tsx:30-41`; `packages/common/nbstore/src/impls/idb/db.ts:36`, `impls/idb/doc.ts:74,189`                     |
| Cloud sync            | socket.io gateway: `space:join`, `space:load-doc`, `space:push-doc-update` (then broadcast to the others), `space:load-doc-timestamps`. Client pushes from `impls/cloud/doc.ts:132`.                                                                | `packages/backend/server/src/core/sync/gateway.ts:583-754`                                                                                      |
| Offline and reconnect | socket.io's own reconnection is off; the connection retries after 3 s; the sync loop retries every 5 s until a permission error. No queue: unsent edits stay in IndexedDB and are pushed when the local clock beats the pushed one.                 | `nbstore/src/impls/cloud/socket.ts:210`, `connection/connection.ts:37`, `sync/doc/peer.ts:291-310,608-653`                                      |
| What the person sees  | `data-testid="network-status"` with `data-online` (navigator.onLine, then a `/info` probe every 15 s); "Syncing..." and offline in the workspace card (no testid).                                                                                  | `frontend/core/src/components/root-app-sidebar/network-status/index.tsx:88-91`, `components/workspace-selector/workspace-card/index.tsx:54-141` |
| Journals              | `ensureJournalByDate` checks the day's journals, then adopts a page titled with the day or creates one: check, then write, no lock across tabs or devices. The /journals page subscribes and opens the day's journal when it shows up (#578).       | `frontend/core/src/modules/journal/services/journal.ts:159-165`; `desktop/pages/workspace/journals/use-open-day-journal.ts`                     |
| MCP writes            | `POST /api/workspaces/:id/mcp`, stateless JSON-RPC, bearer token. `create_document` makes a new `nanoid()` doc every call; `append_to_section` has no request key either. Only `ensure_journal` dedupes, by title.                                  | `backend/server/src/plugins/copilot/mcp/controller.ts:48-123`, `mcp/provider.ts:2088-2156,2678-2751`, `core/doc/writer.ts:138`                  |
| Agent runner          | Claude Code through `@anthropic-ai/claude-agent-sdk` `query()`. Its env is built by the runner; `ANTHROPIC_BASE_URL` is set only for the Headroom proxy. Turn limit then 10 wrap-up turns; `maxBudgetUsd`; no retry around the model in the runner. | `tools/agent-runner/src/run-job.ts:292-313,482-559`; result handling `narrate.ts:223-266`                                                       |
| Jobs and leases       | Ends: `done`, `error`, `cancelled`, `moved`. Claimed with a conditional update; lease 300 s, heartbeat 60 s; a job whose lease ran out is claimable again and starts over. `JobWatchCron` flags lost jobs every 5 min.                              | `backend/server/src/models/registry-job.ts:16,231-234,340-379`; `tools/agent-runner/src/serve.ts:17-18`; `plugins/registry/job-watch.ts`        |
| Automations           | Runs `queued, running, succeeded, failed, timed_out, cancelled`; cron books `nextRunAt` before starting; a failed or timed-out run is retried while `attempt <= maxRetries`; the code runs in the agent runner under the same lease.                | `backend/server/src/plugins/automations/service.ts:224-318,361-370,464-522`; `tools/agent-runner/src/code-runner.ts`                            |

Already covered elsewhere, so skip or name these: two browser contexts
syncing collections and SVG (`tests/notesgraph-cloud/e2e/collaboration.spec.ts`),
blocksuite's own two-tab playground tests (`tests/blocksuite/e2e/cross-platform/basic.spec.ts`),
`setOffline` around a PDF preview (`tests/notesgraph-local/e2e/attachment-preview.spec.ts:413`).
No e2e test has two tabs on one note in the app, or a note edited offline
and synced after.

## Reads

Paste these into `break-app.sh tab eval <n> '…'`. Confirm each on the normal
path first: a read that matches nothing proves nothing.

The marker lines of the open note, waiting up to 10 s for at least `N`:

```js
(async () => {
  const read = () => [...document.querySelectorAll('notesgraph-paragraph [contenteditable=true]')].map(e => e.innerText.trim()).filter(t => t.includes('MARKER'));
  for (let i = 0; i < 20 && read().length < N; i++) await new Promise(r => setTimeout(r, 500));
  return read();
})();
```

Put the caret at the end of the last marker line, or of the first paragraph
when there is none yet (`tab front <n>` first, then `tab type <n>
'{Enter}MARKER-t1-1'`). It has to sit inside the text node: a range on the
element around it is one the editor doesn't map, and the keys go nowhere. Not
"the last paragraph": in a journal that read also matches the Inbox's to-do,
which nests under its heading (checked 2026-12-21).

```js
(async () => {
  const ps = [...document.querySelectorAll('notesgraph-paragraph [contenteditable=true]')];
  const el = ps.filter(e => e.innerText.includes('MARKER')).at(-1) ?? ps[0];
  el.scrollIntoView({ block: 'center' });
  el.focus();
  const n = [...[...el.querySelectorAll('[data-v-text]')].at(-1).childNodes].filter(c => c.nodeType === 3).at(-1);
  getSelection().collapse(n, n.length);
  await new Promise(r => setTimeout(r, 300));
  return el.innerText;
})();
```

Focus sometimes drops between two calls (journal.md): read the line back
before you count it as typed.

Whether the tab is cut off (run in each tab after `net offline`):

```js
fetch('/info', { cache: 'no-store' }).then(
  r => 'reached ' + r.status,
  e => 'cut off: ' + e.message
);
```

All docs draws its rows only in the tab in front: `tab front <n>` before
counting `[data-testid=doc-list-item]` (its `data-doc-id` is the note's id).

What the sidebar says: `document.querySelector('[data-testid=network-status]')?.dataset.online`.

## Two tabs on one note

From qa-skills (petrkindlmann) research item 2. Guarantees: `no_lost_text`,
`tabs_agree`, `survives_reload`.

1. In tab 1, make a note and title it with the marker:
   `tab eval 1 "(async () => { document.querySelector('[data-testid=sidebar-new-page-button]').click(); await new Promise(r => setTimeout(r, 1500)); return location.pathname; })()"`,
   then `tab type 1 'MARKER two tabs{Enter}MARKER-t1-0'`.
2. Open the same note in tab 2: `tab open @/<docId>` (the last part of tab 1's path).
3. Take turns: caret to the end, then one line, in tab 1, then tab 2, three
   rounds (`MARKER-t1-1`, `MARKER-t2-1`, ...).
4. Settle: the read with `N` = 7 in each tab. Then reload both
   (`tab eval <n> 'location.reload(); 1'`) and read again.

Variants, one per attempt: both tabs type into the **same** paragraph (caret
to the end of line 1 in both); the second tab opened while the first is still
typing; `localStorage.disableSharedWorker = 'true'` in both tabs before the
reload, so the BroadcastChannel carries the edits instead of one worker.

## Two tabs press the same create button

A check-then-write with no lock (`ensureJournalByDate`). Guarantees:
`one_journal_per_day`, `tabs_agree`.

1. Pick a day with no journal: `open @/journals?date=2027-01-15` in tab 1 and
   `tab open '@/journals?date=2027-01-15'`. Both show "No Journal".
2. Press `[data-testid=confirm-create-journal-button]` in tab 1, then in tab 2
   straight after (two `tab eval` calls; the action log gives the gap).
3. Count the day's journals: All docs (`@/all`, see all-docs.md) rows titled
   with the day, after 10 s, in both tabs.

The same with tab 2 creating while tab 1 sits on "No Journal": since #578,
tab 1 should open the new journal by itself; before #578 it kept the Create
button live. Across two devices (two Chrome profiles on a cloud workspace,
both offline), the window is as wide as the time offline.

## Offline mid-edit, then reconnect

From qa-skills research item 2. Guarantees: `no_lost_text`,
`told_offline` (network-status says false while cut off, true after),
`no_stuck_spinner`, `survives_reload`; on a cloud workspace also
`all_consumers_agree` (the server's copy, read through MCP).

1. A note with a marker line typed online.
2. `break-app.sh net offline`, then the cut-off read in each tab (must say
   "cut off"; `net.jsonl` must list every tab and worker).
3. Type three marker lines. Shot.
4. Wait 30 s (an `eval` that awaits 30 s), so the sync loop and the 15 s
   status probe have both run while cut off.
5. `break-app.sh net online`. Settle with the read; shot.
6. Reload, read again.

On a cloud workspace (signed in to the local backend as the dev user, the
Demo Workspace moved to the cloud with "Enable Cloud"), add a second writer
while cut off: `append_to_section` on the same note through MCP (below).
After reconnect both the offline lines and the appended line must be in the
tab and in `read_document`, in an order both agree on.

`net offline` covers pages, shared and service workers, and notes any it
couldn't reach; a dedicated worker is cut off with its page and noted as
`inherited`. It holds `navigator.onLine` false on pages, because Chrome resets
it after each CDP command (checked 2026-12-21). Chrome
refuses new WebSockets under emulation but leaves open ones running, so going
offline also closes the app's (`closed` in `net.jsonl`; seen 2026-12-21: before
that, offline lines reached the server). It is a clean close: a link that dies
without one, where the client keeps sending into nothing until its ping times
out, is not covered. The cut-off read and "nothing reached the server while
offline" are what prove the fault held.

## Close the tab mid-typing

Guarantees: `no_lost_text` (every line whose keys were sent before the close,
minus at most the one being typed), `survives_reload`.

1. Note open in tabs 1 and 2. In tab 2, `tab type 2` a long line (a few
   hundred characters; `type` sends a key every ~18 ms).
2. While it types, `tab close 2` (closed window) or `tab crash 2` (renderer
   killed: nothing on the page runs). Run them together with `&` and `wait`.
3. Read tab 1, then reopen the note in a new tab and read there.

## Double actions

Guarantees: one note per click that should make one, no lost or doubled
lines.

- Double-click New page: `tab eval 1 "(() => { const b = document.querySelector('[data-testid=sidebar-new-page-button]'); b.click(); b.click(); return 'ok'; })()"`, then count new notes in All docs.
- Double Enter at the end of a line, then type: one empty paragraph, not two
  notes or a lost line.

## Backend restarted mid-save

Local backend only. Guarantees: `no_lost_text`, `all_consumers_agree`,
`told_the_truth` (no "saved" shown for something lost).

Type into a cloud note, `scripts/debug-local-server.sh stop`, type more,
`scripts/debug-local-server.sh up` (the containers keep the data), then
settle and read the tab and MCP `read_document`. For a hang instead of a
refusal: `docker pause ng-local-pg` while typing, unpause after 30 s.

## Lost reply on MCP writes

From qa-skills research item 5. Guarantees: `one_note_per_write` (what the
product promises today: there is no request key, so expect a second note on
retry, and report what you see), `all_consumers_agree`.

```bash
scripts/debug-local-server.sh token            # TOKEN
node scripts/lib/lost-reply-proxy.mjs --listen 3011 --upstream http://localhost:3010 \
  --match '"name":"create_document"' --path /api/workspaces/ --drop 1 --log <run>/attacks/A7/proxy.jsonl
```

Run the proxy in the background. Write the call to a file and post it
through the proxy, twice (the second is the client's retry):

```json
{ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "create_document", "arguments": { "title": "MARKER lost reply", "content": "MARKER body", "agent": "break-notes-graph" } } }
```

```bash
curl -sS -i -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  --data @<run>/attacks/A7/create.json http://127.0.0.1:3011/api/workspaces/<ws>/mcp
```

The first answers `curl: (52) Empty reply from server`; `proxy.jsonl` shows
it committed upstream (`"lost":true,"status":200`). Count notes titled with
the marker through `keyword_search` on :3010 directly, and in the app's All
docs. Then the same for `append_to_section` (count the lines). Curl the
endpoint with `-i` first: on a backend without the MCP plugin it answers 404,
which is a setup gap, not a finding.

## Agent runner

Every model call goes to the stub. The runner hands Claude Code
`ANTHROPIC_BASE_URL` only through its Headroom route, so point that route at
the stub:

1. Backend with Headroom turned on for agent runs:
   `NOTESGRAPH_HEADROOM_AGENT_RUNS=true scripts/debug-local-server.sh up`
   (or that line in `packages/backend/server/.env`).
2. The stub, in the background:
   `node scripts/lib/model-stub.mjs --listen 8787 --script finish --marker MARKER --log <run>/attacks/A8/stub.jsonl`
3. The runner from source, with its own device key and work folder:
   `RUNNER_NG_URL=http://localhost:3010 RUNNER_NG_TOKEN=$TOKEN RUNNER_WORKSPACES=<ws> RUNNER_DEVICE_KEY=break-MARKER RUNNER_HEADROOM_URL=http://127.0.0.1:8787 ANTHROPIC_API_KEY=stub-key RUNNER_WORK_ROOT=<run>/runner yarn workspace @notesgraph/agent-runner start`
4. Start a run on a to-do in a local note through MCP `start_agent_run` with
   `device` set to the key above, and follow it with `agent_run_status`.

The transcript must say "Headroom: compressing this run's context through
http://127.0.0.1:8787"; if it says no proxy, the model calls went nowhere
(the runner has no real key) and nothing was attacked.

Script one ending per attempt (`--script`, restart the stub between runs):

| Ending             | Script                                                         | What must happen                                                                         |
| ------------------ | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| finished           | `finish`                                                       | `done`, the stub's text as the result                                                    |
| refused            | `refusal`                                                      | `error`, no result. Claude Code reports it as `is_error: true` with `subtype: "success"` |
| cut off            | `max_tokens`, `cut`                                            | not `done` with half an answer as the result                                             |
| empty              | `empty`                                                        | not `done` with an empty result                                                          |
| errored            | `error500`, `overloaded`                                       | `error` in bounded time; count the stub's calls (Claude Code retries with backoff)       |
| hanging            | `hang`                                                         | the run ends, or stays `running` with a live lease and says why; never `done`            |
| loop               | `tool:Read`                                                    | stops at the turn limit, wraps up in 10 turns, says it was cut short                     |
| bad tool arguments | `tool:mcp__notesgraph__read_document` with `--tool-input '{}'` | the tool refuses clearly and the run goes on                                             |

Seen with Claude Code 2.1.292 against the stub (2026-12-22, outside the
runner): a `tool:Read,finish` script made two calls, the second carrying the
file's text as the tool result, and ended `success`. `refusal` was called
twice and came back `is_error: true`, `subtype: "success"`,
`stop_reason: "refusal"`. `error500` was retried with a growing backoff,
7 calls in 75 s, still retrying when stopped.

Lease attacks: kill the runner mid-run (`kill` its node process), wait out
the 300 s lease or move `leaseExpiresAt` into the past with SQL, start it
again, and count how many times the job's work ran (stub calls, notes written
with the marker). Guarantee: a job's side effects happen once, or the
transcript says they may repeat.

## Automations

Guarantees: `runs_end` (every run reaches a status from the list),
`retries_bounded` (no more than `maxRetries` + 1 attempts), `effects_once`
(a note an automation writes is written once per successful run).

- Poison: an automation whose code throws. Count attempts against
  `maxRetries`.
- Runner killed mid-run: as for agent jobs; the code runs again from the
  start after the lease, so count its side effects.
- Two at once: a manual run while the cron run of the same automation is
  going.
- Cron booking: stop the backend just after a scheduled run starts
  (`nextRunAt` is booked before the run), start it again, and check the next
  run neither doubles nor goes missing.
