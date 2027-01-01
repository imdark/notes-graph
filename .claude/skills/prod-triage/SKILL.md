---
name: prod-triage
description: Find out why app.notesgraph.com is down, slow or answering 5xx, why a deploy failed or hangs, or what is using up the prod box's memory or disk. Child of troubleshoot. Read-only; deploy-prod does the deploying.
---

# Prod triage

Read [troubleshoot](../troubleshoot/SKILL.md) first and follow its rules, facts,
known-issue search and report. This file adds what is particular to production.

Production is one EC2 box running docker compose. GitHub Actions builds the
image and rolls the box (`.github/workflows/deploy-prod.yml`);
[deploy-prod](../deploy-prod/SKILL.md) describes that path.

## Extra rules

- `scripts/prod-exec.sh` is not always read-only. When SSH doesn't answer it
  adds this machine to the box's firewall. Run
  `nc -z -G 5 app.notesgraph.com 22` first (on Linux `-w 5`), and ask the user
  before you go on if that fails.
- `prod-exec.sh --file` writes to the box. Leave it alone here.
- Put `timeout 30` before a command on the box that reads logs. A box short of
  memory may never answer, and each waiting session makes it worse.
- Let a running deploy finish. Killing one can leave its lock held.

## Extra facts

From outside, before you log in:

```bash
curl -sS -i --max-time 20 https://app.notesgraph.com/info
```

Then the box. Load, memory, disk and containers in one call:

```bash
scripts/prod-exec.sh 'uptime; free -m; df -h /; docker ps -a --format "{{.Names}}\t{{.Status}}"; timeout 30 docker stats --no-stream'
```

The server's log. It starts again at each roll, so an older failure is gone from
it, and its first lines are the last boot:

```bash
scripts/prod-exec.sh 'timeout 30 docker logs --since 30m notesgraph_server 2>&1 | grep -iE "error|timed out" | tail -40'
```

Answers per minute by class (2 is 2xx, 5 is 5xx), from the access log:

```bash
scripts/prod-exec.sh 'timeout 30 docker exec notesgraph_caddy cat /data/logs/access.log | jq -r "[(.ts / 60 | floor * 60 | todate), (.status / 100 | floor)] | @tsv" | sort | uniq -c | tail -40'
```

To see only the minutes around failures, put `grep -C 3 "5$"` in place of
`tail -40`. That file rotates by size, often within the hour. For an earlier time, run
`docker exec notesgraph_caddy ls -ltr /data/logs` and read, with `zcat` in place
of `cat`, the first `.log.gz` whose name has a later time than the failure. URLs
in this log keep their query strings, so copy counts and paths into the report
and leave the rest.

A deploy's steps, with their times:

```bash
gh run view <id> --json jobs --jq '.jobs[].steps[] | select(.name | test("Build and push image|Roll|Verify")) | [.startedAt, .completedAt, .conclusion, .name] | @tsv'
```

`/home/ubuntu/deploy.log` on the box ends with `DEPLOY-DONE` when the roll
worked. `deployedAt` in `deploy_info` is when the deploy began; the new server
runs only after "Roll the box", minutes later.

## By symptom

| Symptom                                              | Usual cause                                                         | What tells it apart                                                                |
| ---------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 502 everywhere for up to about 30 seconds            | A release. It is expected                                           | They fall inside "Roll the box" and stop when the server's log says "Listening on" |
| 502 that goes on, server container up                | The server is still starting, or is short of memory                 | Its log, `free -m`, `docker stats`                                                 |
| Site, SSH and SSM all silent, AWS status checks pass | The box is swapping                                                 | EBS read operations and queue length in CloudWatch                                 |
| The roll fails with an SSM "ipc" timeout             | The disk is full                                                    | `df -h /`, `docker system df`                                                      |
| "another deploy is already running on the box"       | A deploy is running, or one was killed and left its lock            | `gh run list --workflow deploy-prod.yml`: is one in progress?                      |
| A deploy is "queued" for a long time                 | GitHub's limit on jobs at once. Nothing is broken                   | `gh run list --status in_progress`                                                 |
| Bursts of "Timed out fetching a new connection"      | The database connection pool is used up                             | What ran in that minute, in the server's log                                       |
| The deploy passed, the change isn't there            | An open tab keeps the old code, or the commit wasn't in the release | The live commit from `deploy_info`; then close every NotesGraph tab                |

These are causes seen before, so they are where to look first. Today's failure
still needs its own evidence.

## Easy to get wrong

- A failed roll leaves the previous build running. The site answering 200 does
  not mean the release is out.
- `docker ps` saying "Up" only means the process exists.
- High swap use alone is normal here. Swapping is a problem while reads from
  disk are high too: `vmstat 1 5`, columns `si` and `so`.
