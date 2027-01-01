# wf learn (harness proposals)

Step 1 of the self-improving harness plan from the note "Self-improving harness
research (2026-11-01)". The command lives in the `wf` repo (imdark/workflow,
`workflow/learn.py`), not here.

`wf learn` mines captured sessions for repeated mistakes and writes proposals.
It never edits Agent rules, skills or Agent memory itself.

- Detectors (no model): the same tool call failing 3+ times, the same call
  repeated 3+ times, the same short user question in 2+ sessions.
- A model turns the findings into at most `--limit` one-line deltas, each
  targeting `agent_rules`, `skill` or `agent_memory`, with quoted evidence.
- Sessions that used WebFetch/WebSearch are flagged; proposals citing them are
  marked "review closely" (prompt-injection defence).
- Output: `~/.wf/learn/proposed-<date>.md` and, with NotesGraph publishing on,
  a note under `<project> / ai / proposals`.
- `wf learn --scan-only` shows the findings without calling a model.

Not built yet: the accept/reject panel on the Agents page, helpful/harmful
counters on proposals, and bench replay validation (steps 2 and 3 of the
plan). Agent lessons do have counters: the end-of-run extraction
(`plugins/registry/agent-memory.ts`) records whether a run applied a lesson,
found it did not fit, or the user corrected it, as "(applied 1, did not fit
2)" on the lesson's line. A lesson that reaches 3 not-fits with no apply
moves under its note's "Retired" heading, where it is kept but not recalled.

That extraction edits memory one line at a time (PERSONAL-606,
`plugins/registry/agent-memory-ops.ts`): it lists each fact and lesson with an
id and gets back `append`, `replace` and `remove` operations.

- A line no operation names is left alone, so a lesson the reply leaves out
  is never lost.
- `replace` and `remove` need a quote from the run that contradicts the line.
  Without one, a replace becomes an append and a remove is dropped.
- One invalid entry (unknown id or operation, no text, one line edited twice)
  and the whole reply changes nothing.
- A yes/no gate ("Could this change user memory") reads the start of the task
  and of the final answer first, and only a plain "no" skips the extraction.
  Runs where the person answered a question or sent a message, or whose
  answer mentions lessons, skip the gate instead. A fact that is only in the
  transcript can be missed when the gate says no.

## Nightly, as an automation (CLOUD-92)

The counting half of `wf learn` ships as an automation template, "Learn from
agent runs nightly" (`packages/backend/server/src/plugins/automations/
nightly-templates.ts`, see `automations.md`). Start it from the Automations
page: it runs on a device the workspace registered (the cloud runner on a
self-hosted box) every night at 4am, reads the last 14 days of agent runs
with their transcripts and questions through the registry API as its
creator, applies its six detectors (below), and keeps a note titled
"Proposed harness changes" current under `ai / proposals`, with at most 10
findings as to-dos, the ones that cost the most time first. A to-do the person ticked stays ticked on later nights; a
finding no longer seen is dropped. A finding whose runs read web content
says "review closely". Pause, reschedule, run now and read its log like any
automation.

The detectors:

- **stuck**: one tool failing the same way 3+ times in one run;
- **recurring error**: the same failure in 3+ runs;
- **repeated question**: the same question asked of the person in 2+ runs;
- **reread**: one file or note read 3+ times with no write in between;
- **invented api**: a tool, option, argument or method that does not exist,
  called 2+ times (PERSONAL-687). Grouped by the name, whatever the error's
  wording, and then not counted again as stuck or recurring. A missing
  install ("command not found") and a type checker's report are not this;
- **repeated failure**: the very same call failing 2+ times with nothing
  changed in between (PERSONAL-687). A successful call that is not a plain
  read or search, or a question to the person, starts the count again. An
  input the log cut short is skipped, since two of those may differ.

Time lost comes from the stamps on a run's log lines, good to about 2 s:

- a failed call costs from its start to the run's next step, a reread or a
  repeated failure only its repeats, a question the wait for its answer;
- calls made side by side count once, and one call or wait counts for 15
  minutes at most, so a sleeping laptop does not top the list;
- ties go to the finding seen in more runs, then to the higher count;
- conversation notes carry no times. A finding seen only there says "not
  measured" and comes after the timed ones; one seen in both says how many
  runs its time covers.

The local `wf learn` and a monitor made for the same job have their own rules:
this list and order are the template's. An automation saved from an older
version of the template keeps its old code until its code is replaced.

Each finding also carries what ECC's growth-log and continuous-learning
skills ask of a lesson (PERSONAL-580), still without a model:

- a confidence from the runs it was seen in: 0.3 for one run, 0.15 more per
  run, at most 0.9 (five or more);
- a "next time" line, fixed per kind: stop after the second identical failure
  (stuck), fix it where it starts (recurring error), write the answer into
  Agent memory (repeated question), read it once (reread), look the name up
  first (invented api), don't resend it unchanged (repeated failure);
- "in N repos (…)" when its runs worked in two or more repos: a rule for
  every repo rather than one repo's own.

Proposals only: it never edits Agent rules, skills or Agent memory, and no
model is called; the local `wf learn` can still turn the findings into worded
deltas. The Harness²-style baseline-vs-edited comparison stays a `wf bench`
job because of its per-task cost.
