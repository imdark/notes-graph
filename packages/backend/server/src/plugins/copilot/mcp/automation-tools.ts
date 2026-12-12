/**
 * What the MCP tools list_automations, run_automation and
 * automation_run_status answer with, and the rules for an agent starting an
 * automation. Kept apart from the provider so the rules can be tested alone.
 */

interface AutomationRow {
  id: string;
  name: string;
  runtime: string;
  enabled: boolean;
  triggers: unknown;
  docId: string | null;
  lastRunAt: Date | null;
}

interface RunRow {
  id: string;
  automationId: string;
  target: string;
  status: string;
  output: unknown;
  error: string | null;
  logs?: string | null;
  jobId: string | null;
  createdAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

const triggerTypes = (triggers: unknown): string[] =>
  Array.isArray(triggers)
    ? [
        ...new Set(
          triggers
            .map(trigger => (trigger as { type?: unknown } | null)?.type)
            .filter((type): type is string => typeof type === 'string')
        ),
      ]
    : [];

/**
 * Why an agent can't run this automation, or null when it can. The rule is
 * the one for a person's "Run automation" in the command palette: on,
 * deployed, and not one that only wraps agent runs or answers events.
 */
export function notRunnableReason(
  automation: AutomationRow,
  targets: string[]
): string | null {
  if (!automation.enabled) return 'it is turned off';
  if (!targets.length) return "it isn't deployed anywhere";
  const types = triggerTypes(automation.triggers);
  if (types.length && types.every(type => type === 'hook' || type === 'event'))
    return 'it only runs as a hook or on an event';
  return null;
}

/** One automation as list_automations shows it. */
export function automationAnswer(automation: AutomationRow, targets: string[]) {
  const reason = notRunnableReason(automation, targets);
  return {
    id: automation.id,
    name: automation.name,
    runtime: automation.runtime,
    triggers: triggerTypes(automation.triggers),
    targets,
    runnable: !reason,
    ...(reason ? { notRunnable: reason } : {}),
    docId: automation.docId,
    lastRunAt: automation.lastRunAt?.toISOString() ?? null,
  };
}

/**
 * The automation an agent named, by id or by name (any case). A name two
 * automations share is refused, so the agent asks for one by id.
 */
export function findAutomation<T extends { id: string; name: string }>(
  automations: T[],
  nameOrId: string
): { automation: T } | { error: string } {
  const wanted = nameOrId.trim();
  const byId = automations.find(automation => automation.id === wanted);
  if (byId) return { automation: byId };
  const named = automations.filter(
    automation => automation.name.toLowerCase() === wanted.toLowerCase()
  );
  if (named.length === 1) return { automation: named[0] };
  if (named.length > 1) {
    return {
      error: `${named.length} automations are named "${wanted}": pass the id of one (${named
        .map(automation => automation.id)
        .join(', ')}).`,
    };
  }
  return {
    error: `No automation "${wanted}" in this workspace. list_automations shows the ones there are.`,
  };
}

const ENDED = new Set(['succeeded', 'failed', 'timed_out', 'cancelled']);
/** The end of a run's log an answer carries. */
const LOG_TAIL_CHARS = 1500;

/** A run as run_automation and automation_run_status show it. */
export function automationRunAnswer(run: RunRow) {
  const logs = run.logs ?? '';
  return {
    automationId: run.automationId,
    runId: run.id,
    status: run.status,
    ended: ENDED.has(run.status),
    target: run.target,
    output: run.output ?? null,
    error: run.error,
    ...(logs ? { logTail: logs.slice(-LOG_TAIL_CHARS) } : {}),
    jobId: run.jobId,
    createdAt: run.createdAt.toISOString(),
    startedAt: run.startedAt?.toISOString() ?? null,
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}
