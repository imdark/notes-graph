---
name: troubleshoot
description: Find out why something in NotesGraph is broken, before anyone fixes it. Use when the user reports a symptom and the cause is unknown - the site is down or slow, a deploy or an agent run failed, sync stopped, email didn't arrive. Collects the facts, picks the area skill, looks for a known cause and reports with evidence. Read-only.
---

# Troubleshoot

Find the area a problem is in, follow that area's skill, and report the cause
with evidence. The area skills named `*-triage` are this skill's children:
they inherit its rules, facts, known-issue search and report, and add only what
is particular to their area.

## Rules

1. **Read-only.** Look at state, logs, history and code. Restarting, killing,
   re-running, answering a run's question, deploying, rolling back, pruning,
   editing a file on the box and changing AWS all need the user's yes first.
   Put them in the report as the next step instead.
2. **Cite evidence.** Each conclusion rests on something you read in this
   investigation: an error text, a log line with its time, a field, a
   `file:line`. Mark an inference as one.
3. **Try to refute your first cause.** Before you report it, name the other
   causes that would look the same and check at least one of them.
4. **An empty answer is not a clean one.** When a search or a count comes back
   empty, show that it could have found something (a wider window, a line you
   know is there) before you rely on it.
5. **Keep private things private.** This repo is public. Note titles, run
   prompts, email addresses, tokens and IP addresses stay out of any PR, issue
   or commit. Leave out of the report any secret a log shows, and leave `.env`
   files, `compose.yml` and `docker inspect` output unread: they hold secrets.

## 1. Collect facts

Take these from the request, then from the system. Ask only for what neither
can tell you.

- The exact error text, or what looks wrong and what was expected.
- When it started, and when it last worked. Logs here are in UTC or in local
  time; write every time with its zone.
- Scope: one run, one note, one device, one person, or everyone.
- What changed just before: a release, a setting, a new version of a tool.

What is live, and when it went live:

```bash
gh run list --workflow deploy-prod.yml --limit 5
```

The `deploy_info` NotesGraph tool gives the live commit and its pull requests.

Done when you can say in one sentence what failed, when, and for whom.

## 2. Pick the area

| What is wrong                                                                                                  | Follow                                                                    |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| An agent run or automation failed, never started, went quiet or lost its device; a device's queue stands still | [agent-run-triage](../agent-run-triage/SKILL.md)                          |
| The site is down, slow or answers 5xx; a deploy failed or hangs; the box is out of memory or disk              | [prod-triage](../prod-triage/SKILL.md)                                    |
| Something in the app looks or behaves wrong, and the server answers                                            | [verify-notes-graph](../verify-notes-graph/SKILL.md), to reproduce it     |
| The same, only in the Android app                                                                              | [test-mobile-emulator](../test-mobile-emulator/SKILL.md), to reproduce it |
| Email from the app doesn't arrive                                                                              | [setup-email-ses](../setup-email-ses/SKILL.md), its checks only           |

The last three are not children: take the method from them, and keep this
skill's rules and report.

When two rows fit, take the one nearer the cause: many runs failing at the
moment the site answered 502 is prod. When no row fits, read the matching spec
under `openspec/specs` for what should happen, find the code through its
`sources.md`, and go on with step 3.

Done when one area is picked, or you have said that none fits.

## 3. Look for a known cause

Search with the exact error text, then with the symptom in plain words:

```bash
git log origin/stage -S "<error text>" --format="%h %ad %s" --date=iso
gh pr list --state all --search "<words>" --json number,title,state,mergedAt
```

Run `git fetch origin stage` first. `-S` finds the commits that added or
removed the text, so it also finds the fix when the message is no longer in
the source. Leave out the parts of the message that are filled in at run time.
Keep the PR search to two or three words, or search for a commit's short hash to
get its PR.

If you have them, search earlier sessions (`search_past_conversations`), agent
runs (`list_agent_runs` with `search`) and the user's notes as well.

Then say which it is:

- **Match**: same symptom and same cause. If a commit fixes it, check that the
  fix was live at the time of the failure:
  `git merge-base --is-ancestor <fix> <live commit>` exits 0 when it is in. For
  the live commit at that time, take the deploys from
  `gh run list --workflow deploy-prod.yml --json headSha,updatedAt,conclusion`.
- **Similar**: same symptom, other trigger or cause. Say what differs.
- **Expected**: the system is meant to do this. Name the spec, comment or PR
  that says so.
- **None**: list the searches you ran.

## 4. Report

Answer with this block. The last three lines are always there, in this order.

```
Area:        <the skill you followed, or none>
Cause:       <one sentence; "not found" is an answer>
Seen:        <the error text or the wrong state, when, and for whom>
Evidence:    <log lines, fields and file:line, each with its source and time>
Known issue: <PR or commit> match | similar | expected | none found; live since <time> | not live
Ruled out:   <each other cause you checked, and what cleared it>
Confidence:  high | medium | low, because <what is proven and what is inferred>
Next step:   <one action, who takes it, and what it changes or risks>
```

- **Ruled out** lists only what you checked. A cause you thought of and did not
  check goes in Confidence, as what is still open.
- **Confidence** is high when the evidence shows the cause itself and it
  explains every symptom and its timing; medium when one link is inferred; low
  when it is the best guess so far.
- **Next step** is one action. If the cause is not proven, it is the check that
  would prove it. If the fix is already live, say that nothing is left to do.

Done when every claim under Cause has a line under Evidence.

## Adding a child

Add one when an area has causes you can't see from its error text alone. Name it
`<area>-triage`, open it with the line the other children open with, give it a
row in step 2, and write in it only what this file does not say. Then run:

```bash
node scripts/check-skills.mjs
```

It fails when a child does not inherit from this file, has no row here or
repeats the report, when the report no longer ends with its three lines, and
when a link between skills leads nowhere.

The router and its report follow the `troubleshoot` skill of
[Agent Substrate](https://github.com/agent-substrate/substrate) (Apache-2.0).
