/**
 * What a run has done, read from its log: tool calls, commits, note writes
 * and questions. Status text and summaries can hide a stuck run, so the job
 * watch and agent_run_status judge a run by these instead, against a quiet
 * limit for its kind of run taken from how long past runs of that kind took.
 * From pstack's autopilot playbook, which "judges each by its side effects,
 * because status text and summaries can hide a stuck child"
 * (github.com/cursor/plugins skills/poteto-mode/playbooks/autopilot-full.md).
 *
 * The lines are the runners' transcript lines (tools/agent-runner
 * narrate.ts, workflow deploy/job_exec.py), each stamped `[<ISO time>] ` by
 * the server: `→ <tool>  <input>` for a call, `? asking you: …` for a
 * question, `    ↳ ` in front of a subagent's.
 */
import { profileFor } from './agent-profiles';

/** The middle of the durations; null for none. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type RunKind = 'code' | 'research' | 'automation' | 'agent';

export const RUN_KINDS: readonly RunKind[] = [
  'code',
  'research',
  'automation',
  'agent',
];

export const RUN_KIND_NAMES: Record<RunKind, string> = {
  code: 'code task',
  research: 'research run',
  automation: 'automation',
  agent: 'agent run',
};

/** A length as a person reads it: minutes, or hours from two hours up. */
export const minutes = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m >= 120 ? `${Math.round(m / 60)} h` : `${m} min`;
};

/** What kind of run a job is, for its quiet limit. */
export function runKind(job: {
  kind?: string | null;
  model?: string | null;
}): RunKind {
  if (job.kind === 'automation') return 'automation';
  if (job.model === 'research') return 'research';
  if (profileFor(job.model)?.workdir === 'repo') return 'code';
  return 'agent';
}

export interface SideEffects {
  toolCalls: number;
  commits: number;
  noteWrites: number;
  questions: number;
  /** When the last of them happened; null when there was none. */
  lastAt: Date | null;
}

const LINE = /^\[(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\] (.*)$/;
const SUB = /^\s*(?:↳\s*)?/;
const TOOL_CALL = /^→ (\S+)(.*)$/;
const COMMIT = /\bgit commit\b|task-git\.sh commit\b|\bwf done\b/;
const NOTE_WRITE =
  /^mcp__notesgraph__(?:update_|create_|append_|delete_|link_|draw_|reply_|file_task|ensure_journal)/;

/**
 * The side effects in a stretch of log. An automation runs code, not an
 * agent: each line of its output counts as one.
 */
export function sideEffects(log: string, kind: RunKind): SideEffects {
  const found: SideEffects = {
    toolCalls: 0,
    commits: 0,
    noteWrites: 0,
    questions: 0,
    lastAt: null,
  };
  for (const raw of log.split('\n')) {
    const match = LINE.exec(raw);
    if (!match) continue;
    const text = match[2].replace(SUB, '');
    let effect = kind === 'automation' && text.trim() !== '';
    const call = TOOL_CALL.exec(text);
    if (call) {
      effect = true;
      found.toolCalls += 1;
      if (NOTE_WRITE.test(call[1])) found.noteWrites += 1;
      if (COMMIT.test(call[2])) found.commits += 1;
    } else if (text.startsWith('? asking you:')) {
      effect = true;
      found.questions += 1;
    }
    if (effect) {
      const at = new Date(match[1]);
      if (!Number.isNaN(at.getTime())) found.lastAt = at;
    }
  }
  return found;
}

/** The shortest a quiet limit gets, so a 1-minute kind isn't flagged at 2. */
export const QUIET_MIN_MS = 10 * 60_000;
/** The longest, and the limit until a kind has enough past runs: the old silent limit. */
export const QUIET_MAX_MS = 30 * 60_000;
/** Past runs of a kind needed before its own durations set the limit. */
export const QUIET_MIN_SAMPLES = 5;

/**
 * How long a run may go with no side effects: the middle length of its
 * kind's past runs (a run idle for as long as a whole usual run is stuck),
 * held between QUIET_MIN_MS and QUIET_MAX_MS.
 */
export function quietLimit(durations: number[]): number {
  if (durations.length < QUIET_MIN_SAMPLES) return QUIET_MAX_MS;
  const usual = median(durations) ?? QUIET_MAX_MS;
  return Math.min(QUIET_MAX_MS, Math.max(QUIET_MIN_MS, usual));
}

/** The quiet limit of each kind, from finished runs and how long each took. */
export function quietLimits(
  runs: Array<{ kind?: string | null; model?: string | null; ms: number }>
): Record<RunKind, number> {
  const byKind = new Map<RunKind, number[]>();
  for (const run of runs) {
    const kind = runKind(run);
    byKind.set(kind, [...(byKind.get(kind) ?? []), run.ms]);
  }
  return Object.fromEntries(
    RUN_KINDS.map(kind => [kind, quietLimit(byKind.get(kind) ?? [])])
  ) as Record<RunKind, number>;
}
