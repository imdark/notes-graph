# Charter: {{change}} ({{date}})

Written before any attack; shown to the user, who said go (or the brief that
named these attacks).

- **Change:** the task, PR and merge commit. **Base:** the commit before it.
- **Stack:** this checkout at `<commit>` through `verify-app.sh` on `:<port>`;
  signed-out local workspace, or the local backend on :3010 as the dev user.
  Model calls: the stub, or none.
- **Marker:** `brk-<time>`. **Run folder:** `.verify/breaks/<run>/`.
- **Time estimate:** minutes per attack.

## Seams

The slice of `seams.md` this change touches: actors, state, and the moments
between steps, each with the interleaving to force.

## Hypotheses, worst first

| id  | If (fault)  | During (moment) | Then after settling (rule) | Starting states | Attempts |
| --- | ----------- | --------------- | -------------------------- | --------------- | -------- |
| A1  |             |                 |                            |                 |          |

## Guarantees

| name             | rule, in data terms | read that checks it (eval, MCP call, SQL) |
| ---------------- | ------------------- | ----------------------------------------- |
| `no_lost_text`   |                     |                                           |

## Considered and skipped

One line each: the attack and why (no second actor, covered by a named e2e
test, needs a setup this stack lacks).

---

# Report: {{change}} ({{date}})

Commit `<sha>` on `:<port>`; base `<sha>`. Marker `brk-<time>`. Ran
`<start>` to `<end>`.

## Findings

Worst first. None is a valid answer when the Held list backs it.

### F1: <one-line headline>

- **Who gets hurt:** the person, and how.
- **Label:** new / not fixed by the change / pre-existing / base not checked (why).
- **Severity:** high / medium / low, from who gets hurt.
- **Seen on:** attack A1 attempts 2 and 3, each from a clean state.
- **Steps:** in words; the commands are in `repro/f1.sh`.
- **Window:** how it was widened, and what makes it happen in production.
- **Rule broken:** the guarantee, with the read before and after.
- **Shots:** names and what each shows.
- **Task:** the key, or "drafted in bug-1.md" (duplicate check: what was searched).

## Suspicions

From the code, not made to happen: what, where (file:line), and what it would
take to show it.

## Guarantees

`break-app.sh tally`, pasted.

## Held

One line per attack that broke nothing.

## Not attempted

Each hypothesis from the charter that didn't run, and why.

## Spend

Model calls (the stub's log count); paid calls: none, or each with its cost
and the user's yes.

## Setup gaps

What the stack lacked, and the workaround.

## Harness findings

What failed in the scripts or the reads, and what was fixed.

## Data coverage

Producers and shapes produced, consumers read, and the ones not reached.
