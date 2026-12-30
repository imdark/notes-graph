import type { RegistryJob } from '@prisma/client';

import type { CreateRegistryJobInput } from '../../models/registry-job';

/** Statuses as a task's text carries them (blocksuite's org-status.ts). */
const LEADING_STATUS =
  /^(\s*(?:[-*]\s+)?)(?:\[.\]|(?:TODO|DONE|DOING|WIP|STRT|NEXT|STARTED|IN-PROGRESS|WAITING|HOLD|BLOCKED|CANCELLED|CANCELED|FAILED|QUEUED|COMMITTED|MERGED|DEPLOYED)(?=\s))\s*/;

/**
 * A run's context without its tasks' statuses. Starting a run changes them
 * (queued, then in progress), so the second start of a task never carries
 * quite the text the first one did. Nor does it name the same agent as its
 * starter (copilot/mcp/subtask-runs.ts).
 */
export function comparableContext(context: string): string {
  return context
    .split('\n')
    .filter(
      line =>
        !line.startsWith('Status: ') &&
        !/^Started by .*, which follows this run with agent_run_status\.$/.test(
          line
        )
    )
    .map(line =>
      line
        .replace(LEADING_STATUS, '$1')
        .replace(/^(## Task list: )\d+ of (\d+) not done yet/, '$1$2')
        .trimEnd()
    )
    .join('\n')
    .trim();
}

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const sameIds = (a: string[], b: string[]) =>
  sameJson([...new Set(a)].sort(), [...new Set(b)].sort());

/**
 * Whether a start may share a run at all: one person's agent on named tasks.
 * An agentId with a ':' is a plan's, a monitor's or a health check's, which
 * each follow the job they queued; a follow-up, a fork or an answer belongs
 * to the run it came from.
 */
export function mayShareRun(input: CreateRegistryJobInput): boolean {
  return (
    !!input.createdBy &&
    !!input.docId &&
    !!input.taskIds?.length &&
    !!input.agentId &&
    !input.agentId.includes(':') &&
    !input.planRunId &&
    !input.continues &&
    !input.payload
  );
}

/**
 * Whether `job` is already doing exactly what `input` asks for. Anything
 * that differs (a word added to the context, another model) is a run of its
 * own: a run too many costs less than a request silently dropped.
 */
export function sameStart(
  job: RegistryJob,
  input: CreateRegistryJobInput
): boolean {
  return (
    !job.planRunId &&
    !job.continues &&
    !job.payload &&
    job.instructions === input.instructions &&
    job.model === (input.model ?? null) &&
    job.access === (input.access ?? null) &&
    job.maxCostUsd === (input.maxCostUsd ?? null) &&
    sameIds(job.taskIds, input.taskIds ?? []) &&
    sameJson(job.tools, input.tools ?? []) &&
    sameJson(job.skills, input.skills) &&
    comparableContext(job.context) === comparableContext(input.context)
  );
}
