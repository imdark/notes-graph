# Automations: what the code can reach

An automation is JavaScript that runs on a device the workspace registered
(a machine with `wf`, or the cloud runner on a self-hosted box) when a
trigger fires: a cron or interval schedule, a workspace event, a webhook, a
hook around an agent run, or "Run now". Each run is a registry job of kind
`automation`; its log and output are on the Automations page.

The server side is `packages/backend/server/src/plugins/automations`; the
runner side is `tools/agent-runner/src/code-runner.ts`, which runs the code
as the body of an async function in a `vm` sandbox. The return value is the
run's output.

## Globals

- `input`: what triggered the run (the event, the webhook body, the agent
  job for a hook), or null.
- `secrets`: the workspace secrets the automation names, by name.
- `console`: each line goes to the run's log.
- `fetch`, `Headers`, `URL`, `TextEncoder`, `crypto`, timers, `atob`/`btoa`.
- `notesgraph`: the workspace API as the automation's creator (below).

## Tools a shell automation needs (`requires`)

A `shell` automation can list the commands its code runs and how to install
each: `requires: [{command: 'yt-dlp', install: 'brew install yt-dlp'}]`
(`plugins/automations/requires.ts`). In the editor it is the "Tools it needs
on the device" box, one `command: install command` a line; a template can
carry the list. A name is letters, digits and `. _ + -`; an install command
is one line.

- **Every run checks first.** The server puts a one-line check in front of
  the code it sends (`preflightPrefix`): `command -v` for each, with
  Homebrew's folders on `PATH`. A run on a device missing one fails at once
  with "Missing on this device: yt-dlp (brew install yt-dlp), ...". The
  code's own line numbers are unchanged.
- **Check tools.** `POST .../automations/:id/tools {target}` runs the check
  alone on the device, as a run with trigger `check` whose output is
  `{missing: [{command, install?}], found: [names]}`. The app does this
  after saving a deployed automation and from "Check tools on <device>" in
  its More menu.
- **Install, once the person says yes.** With something missing the app
  shows the exact install commands and asks. `POST .../tools {target,
install: true}` then runs the install command of each missing one (30
  minutes at most) and checks again: a run with trigger `install` and output
  `{installed, missing, failed: [{command, error}]}`. A tool with no install
  command is only reported.
- **Update, when asked.** A tool can also say how to bring itself up to
  date: `{command: 'yt-dlp', update: 'brew upgrade yt-dlp'}`, in the editor
  `yt-dlp: brew install yt-dlp; update: brew upgrade yt-dlp`. "Update tools
  on <device>" in the More menu shows the commands and asks; `POST .../tools
{target, update: true}` then runs the update of each tool that has one and
  is on the device: a run with trigger `update` and output `{updated,
failed: [{command, error}], missing}`. Nothing updates by itself. Use it
  when a run fails in a stale tool (an old yt-dlp gets HTTP 403).

Install and update commands run in the device's shell, so they are written
for its system: `brew` exists only on a Mac. One line can pick, as the
YouTube template's do: `if command -v brew >/dev/null; then brew install
yt-dlp; else pipx install yt-dlp; fi`.

Check, install and update runs are on the automation's Runs list, are never
retried, and leave its last-run time alone. Only `shell` has the `sh` the
checks are run with, so a list on a `node` or `actions` automation does
nothing. The app's side is behind the `enable_automation_tools` flag; the
install commands are written by a workspace admin, who can already run any
command on the device through the automation's own code.

## `notesgraph`: the workspace API as the creator

When the server hands a run to a runner, it mints an access token for the
automation's creator that expires at the run's timeout plus two minutes and
is revoked when the run ends (`RegistryJobService.runIdentity`,
`AutomationService.finishRun`). The runner gives the sandbox:

- `notesgraph.url`: the server's base url.
- `notesgraph.workspaceId`.
- `notesgraph.fetch(path, init?)`: `fetch` against the server with the
  token's `Authorization` header. `path` is a path under the server such
  as `/api/notes/workspaces/<id>/docs`. An object `body` is sent as JSON. The
  reply is returned parsed when it is JSON, as text otherwise; a non-2xx
  reply throws an Error whose message carries the method, path, status and
  the server's message, with `status` set on it.

So an automation reads and writes notes, lists agent runs with their
transcripts, or calls anything else the creator may, with no secret to set
up. The reserved secret names `NOTESGRAPH_TOKEN` and `NOTESGRAPH_WORKSPACE`
carry the same identity for code that wants raw `fetch`; a workspace secret
cannot shadow them.

Because the token acts as the creator, only workspace admins may write
automations, and a run can do nothing its creator could not.

## Asking before a step that sends, spends or deploys

- `await notesgraph.approve(text, {detail?})`: put an Approve / Deny
  question on this run and wait. True only when the answer is Approve; a
  Deny or a typed reply is false. The decision goes to the run's log.
- `await notesgraph.ask(text, {options?, detail?})`: any question; returns
  the answer as text.

The question is the run's own (`POST /api/registry/.../jobs/:jobId/questions`,
the job id comes with the run), so it shows under Needs you on the Agents
page and goes to the creator's phone, and only the creator can answer it.
The wait counts against the run's time limit (at most 15 minutes), so give
an automation that asks some room; a run cancelled or timed out while
waiting throws. Adapted from LifeOS's human-approval workflow step
(danielmiessler/LifeOS `LIFEOS/WORKFLOWS/engine/human.ts`).

```js
const invoice = await buildInvoice();
if (await notesgraph.approve(`Email invoice ${invoice.id} to ${invoice.to}?`)) {
  await sendInvoice(invoice);
}
```

This is the cloud runner's helper; code run by a wf device doesn't have it.

For edits to many notes, propose them instead (`POST .../batches`, see
[note-edits.md](note-edits.md)): the run ends without waiting, the person
picks which edits to make whenever they get to it, and can undo them later.

## Run from Ctrl+K, a line or a capture

An automation that is on, deployed, and not only a hook or an event
follower (`automationRunsByHand`) shows in three more places, beside the
agents, behind the `enable_automation_hand_off` flag:

- the Cmd/Ctrl+K palette of an open note, as "Run automation: <name>";
- a line's "Assign to agent" menu (the pill on the line, and on a phone the
  keyboard toolbar), under the agents and marked "Automation"; it gets that
  one block (`blockTextWithLinks` of it);
- the capture page's hand-off list.

Each is a manual run (the Run now endpoint) whose `input` is:

```js
{
  source: 'palette' | 'line' | 'capture',
  docId,      // the note
  blockIds,   // the blocks under the caret or selection, or the capture's bullets
  text,       // their text; a titled link or a bookmark adds its address on a line
  url,        // the first link in text, when there is one
}
```

`url` is there so code written for a webhook body of `{"url": "..."}` works
unchanged. Starting a run needs the right to manage automations, so other
members see none.

## Calling other automations

`notesgraph.automations` lets one automation run another, so small ones
can be put together:

- `await notesgraph.automations.run(nameOrId, input?, {target?})`: start
  it and wait. Returns its output; throws when the run fails, times out or
  is cancelled (the error's `run` holds the run with its error).
- `await notesgraph.automations.start(nameOrId, input?, {target?})`: start
  it and go on. Returns `{automationId, runId, status}`.
- `await notesgraph.automations.wait(handle)`: wait for a started run, as
  `run` does. Start several, then `Promise.all` their `wait`s to run them
  side by side.
- `await notesgraph.automations.list()`: the workspace's automations.

A name must match exactly one automation; when two share it, call by id.
The called automation runs its deployed version on its own device, with
its own secrets and time limit, as a run of kind `call` on its Runs list.

The runner names the calling run in the request (`caller` on
`POST .../automations/:id/run`), and the server refuses a call whose
caller has already ended, one that would call an automation already in the
chain (a cycle, including calling itself), and a chain of more than five
automations (`MAX_CALL_DEPTH`). A caller waiting on `run` counts against
its own time limit, so give it room for what it calls. Calling needs the
same right as Run now: the automation's creator must be a workspace admin.

This is the cloud runner's helper (`tools/agent-runner`). Code run by a wf
device can call the same endpoint with `NOTESGRAPH_TOKEN`, but without
`caller` its run counts as a manual one and no cycle check applies.

## Running one from an agent session

Each automation an agent may run is a tool of its own on the workspace's
MCP server (`/api/workspaces/:id/mcp`), so it reaches every session that
uses that server: cloud agent runs, runs on a wf device and wf terminal
sessions. The agent sees them beside its other tools and needs no list.

- **Name**: `automation_` and the automation's name in lower case with
  underscores ("Morning digest" is `automation_morning_digest`, cut at 40
  characters). Automations whose names come out the same, or empty, each
  carry the start of their id (`automation_deploy_abc12345`).
- **Description**: its name and its own description (below), then the
  note that describes it (`docId`), what else triggers it and the devices
  it is deployed to.
- **Arguments**: `input` (any JSON, handed to its code), `target` (one of
  its devices; default the first) and `wait` (default true).
- **Answer**: `{automationId, runId, status, ended, target, output, error,
logTail?}`. The call waits up to 45 seconds for the run to end. A run
  still going comes back with `ended: false`; follow it with
  `automation_run_status {automationId, runId}`.

What is offered is what a person may run from Ctrl+K: an automation that
is on, deployed, and not one with only hook or event triggers. None is
offered unless the session's token has the right Run now needs (workspace
admin), or where the server offers no MCP write tools. The run is the
deployed version, on its own device, as the automation's creator and with
its own secrets, and shows on the Runs list as "run by an agent" (trigger
type `agent`, with the agent run's `jobId` when the session is one).

The tools are made when a session lists them, which most clients do once,
at the start: an automation made, renamed or deployed later shows in the
next session. One deleted meanwhile is refused when called.

An agent run that an automation started cannot run that same automation
again. Longer loops (A starts an agent that runs B, which starts an agent
that runs A) are not caught.

The tools are not put to the person for approval first: agents are told to
run only what the task calls for.

### Its description

An automation has a `description` (at most 600 characters, one paragraph):
what it does, the input it takes and what it returns. It is the Description
field of the editor and `description` on the create and update endpoints.

One made without a description gets one from an agent. When its first code
is saved, the server queues an agent run on the `cloud` device, as the
person who made it ("Describe <name>" on the Agents page, profile
`describe-automation`: Claude Code with no repo, setup or skills). The run
is given the code, writes the description and saves it with the MCP tool
`set_automation_description {automationId, description, replace?}`. That
tool fills in a missing description and keeps one already there unless
`replace` is true, so a description typed while the run is going is not
overwritten. A workspace with no `cloud` device gets no run, and the
description stays empty. Emptying the field later does not start another.

## Useful endpoints

- `GET /api/notes/workspaces/:id/docs?q=&limit=1000`: docs by title match
  (`q` empty for all), as `{docs: [{docId, title}]}`. `limit` up to 1000.
- `GET /api/notes/workspaces/:id/docs/:docId/markdown`.
- `PUT /api/notes/workspaces/:id/docs/:docId` with `{markdown?, title?}`.
- `DELETE /api/notes/workspaces/:id/docs/:docId`: moves the doc to the trash
  (restorable).
- `POST /api/notes/workspaces/:id/docs` with `{title, markdown, folder?: string[]}`.
- `POST /api/notes/workspaces/:id/docs/:docId/blocks/:blockId/children` with
  `{items: [{text, docId?, children?: string[]}]}`: adds each item as a line
  under that block and answers `{blockIds}`. Nothing else in the note is
  touched (a `PUT` of the note's markdown rewrites all of it). `docId` links
  that note at the end of the line; with `children` the line is a folded
  bullet with those paragraphs under it. A block that shows no children (a
  bookmark, an embed) gets the lines right after it. This is how an
  automation run from a line (`input.docId`, `input.blockIds`) shows its
  result there.
- `GET /api/registry/workspaces/:id/jobs?kind=agent&since=<iso>&limit=200`:
  runs, newest first, at most 500. For the next page add
  `createdUntil=<iso>` with the last run's `createdAt`; that run comes back
  again, so drop ids already seen. `GET .../jobs/:jobId?logFrom=0` for one
  run with its transcript and questions.

## Fix it on a failed run

A run that failed or timed out has a "Fix it" button in the automation's
Runs list, for workspace owners and admins (flag
`enable_automation_run_fix`). It is Monitoring's Fix it
(`FixTaskService`): the failure becomes a to-do in the Fix-ups note and the
Fix it agent starts on it, on the device the run was on, with "Show agent"
beside the button to watch it. What the agent is given
(`components/automations/run-failure.ts`) is the run's error, its input,
the last 40 lines of its log and the automation's code, read on the click.
The agent can fix the device (a missing or outdated tool, a login); a fix
to the code it describes, for the person to make on the Automations page.

## Templates

`AUTOMATION_TEMPLATES` (`plugins/automations/hooks.ts`, with
`nightly-templates.ts`) is what the app offers to start from. The two
nightly passes live there as code the person can read and change:

- **Title untitled notes nightly** (cron `0 3 * * *`): proposes a title from
  the first sentence of each untitled note's body, and the trash for notes
  with no body. Nothing changes until the person approves it on the Agents
  page ([note-edits.md](note-edits.md)). An automation saved from an older
  version of the template keeps its old code until its code is replaced.
- **Learn from agent runs nightly** (cron `0 4 * * *`): the counting half of
  `wf learn` (see `wf-learn.md`) over the last 14 days of runs, kept as
  to-dos in "Proposed harness changes" under `ai / proposals`, the ones that
  cost the most time first. Infrastructure failures are not counted, and what
  a rule, a lesson or an open task already says is not filed again. Proposals
  only.

A third is weekly:

- **Audit the model router weekly** (cron `0 5 * * 1`): writes
  `GET /api/registry/workspaces/:id/router-audit?days=28` to a note titled
  "Model router audit <date>" under `ai / proposals`. The server does the
  counting (`plugins/registry/model-router-audit.ts`): each ended run's
  route, kept on its job at the first claim (`registry_jobs.route`), beside
  its cost, turns, outcome and any retry on a bigger model, with proposed
  changes to `DEFAULT_ROUTES` and the word lists and their numbers before and
  after. It proposes dropping words, never adding one. Proposals only.

All three are tested by running their code under node against a fake
`notesgraph` (`plugins/automations/__tests__/nightly-templates.spec.ts`).

The **Tag interview events** template (`interview-template.ts`, every 30
minutes) reads the workspace calendar over `/graphql`, keeps events whose
title or description looks like an interview, and queues one agent run per
new event through `POST /api/registry/workspaces/:id/devices/:key/jobs`. The
agent classifies the event, tags its note `#interview` and adds the
candidate's CV and LinkedIn link from the Slack-synced notes. Set
`AGENT_DEVICE` (and `CALENDAR`, default `pantheon`) at the top of the code.
Events already handed over are listed in the "Interview events handed to the
agent" note. Tested in `__tests__/interview-template.spec.ts`.

The **Keep living answers current** template (`living-answers-template.ts`,
every 15 minutes) re-answers living answer notes: notes whose first line is a
question tagged `#living-answer`, such as "What are my open commitments to
Flora? #living-answer". The work is the server's (`plugins/living-answers`);
the code goes through `GET /api/notes/workspaces/:id/living-answers` and
posts to `.../living-answers/:docId/refresh` for each. A refresh:

- **Removes claims whose notes are gone.** A claim is a bullet under the
  note's "Answer" heading that links the notes it comes from. When all of
  those were deleted or are in the trash the claim goes, with no model
  involved; when some were, only their links go.
- **Asks the model only when something changed.** It reads the cited notes
  and the ones the question finds (12 at most, the relevant lines of a long
  one), hashes that with the question, and stops when the hash is the last
  refresh's, kept in the doc's `livingAnswer` property. Notes the automation's
  creator can't read, other living answers and wf's conversation notes are not
  read.
- **Edits one claim at a time.** The model replies with `append`, `replace`
  and `remove` (`answer.ts`), each with a quote from a note. The code checks
  the quote is in that note and leaves the edit out if it isn't. An invalid
  reply changes nothing, and after three in a row the note waits for a change.

The rest of the note, and lines under "Answer" that link no note, are left
alone. A line deleted from a cited note that still exists does not remove the
claim: absence is not contradiction. The template needs AI configured on the
server.

The **Turn YouTube links into transcript notes** template
(`youtube-transcript-template.ts`) is a `shell` automation, so it runs on a
wf device, not the cloud runner: YouTube refuses audio downloads from the
prod box. Every 15 minutes, and on a webhook with `{"url": "..."}`, it takes
the YouTube links in the "YouTube videos to transcribe" note. For each one it
asks the link-card sidecar for captions first (`/clip/transcript`). YouTube
often refuses that request, which comes from the server ("Sign in to confirm
you're not a bot"), so with none it asks again from the device (`yt-dlp
--skip-download --write-subs --write-auto-subs`, English). Only a video with
no captions either way has its audio downloaded with `yt-dlp`, converted with
`ffmpeg` and transcribes it with `whisper-cli` and the Whisper small.en model
(the three are its `requires`, so the app checks for them and offers to
install them with Homebrew; the 466 MB model is fetched into
`~/.cache/whisper` on first use). Each transcript is a note under
`transcripts`; finished video ids are listed in the "YouTube transcripts made"
note, and a run does at most three videos. Run from a line in a note (the
palette, the line's Assign menu, a capture), it also writes under that line:
the transcript's note, with the transcript folded under it, a link to the
note for a video done earlier, or why it failed. With several blocks handed
over, all of it goes under the first. A shell template carries its
`runtime` and the editor opens it as one. Tested in
`__tests__/youtube-transcript-template.spec.ts` against a fake `sh`.
