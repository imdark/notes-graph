/**
 * The workspace's automations as MCP tools: each one an agent can run is a
 * tool of its own (`automation_<name>`), so an agent sees them beside its
 * other tools and calls one as it would any of them. Kept apart from the
 * provider so the rules can be tested alone.
 */

interface AutomationRow {
  id: string;
  name: string;
  description?: string | null;
  runtime: string;
  enabled: boolean;
  triggers: unknown;
  docId: string | null;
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

export const AUTOMATION_TOOL_PREFIX = 'automation_';
/** Longest slug of a name in a tool's name; MCP clients cap the whole name. */
const MAX_SLUG_CHARS = 40;

const slug = (name: string) =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, MAX_SLUG_CHARS)
    .replace(/_+$/, '');

/**
 * Each automation's tool name: `automation_` and its name in lower case
 * with underscores. Automations whose names come out the same (or empty)
 * each carry the start of their id, so a name never moves to another
 * automation when one of them is renamed or deleted.
 */
export function automationToolNames<T extends { id: string; name: string }>(
  automations: T[]
): Map<string, T> {
  const slugs = automations.map(automation => slug(automation.name));
  const count = new Map<string, number>();
  for (const one of slugs) count.set(one, (count.get(one) ?? 0) + 1);
  const named = new Map<string, T>();
  automations.forEach((automation, index) => {
    const one = slugs[index];
    const id = automation.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
    const unique = one && count.get(one) === 1;
    let name =
      AUTOMATION_TOOL_PREFIX + (unique ? one : one ? `${one}_${id}` : id);
    // Two ids that start alike: the whole id settles it.
    if (named.has(name))
      name = `${name}_${automation.id.replace(/[^a-zA-Z0-9]/g, '')}`;
    named.set(name, automation);
  });
  return named;
}

/** What an agent reads to decide whether this tool is the one it wants. */
export function automationToolDescription(
  automation: AutomationRow,
  targets: string[]
): string {
  const types = triggerTypes(automation.triggers).filter(
    type => type !== 'manual'
  );
  return [
    automation.description?.trim()
      ? `Run the workspace automation "${automation.name}". ${automation.description.trim()}`
      : `Run the workspace automation "${automation.name}": saved code a person set up to do this one job.`,
    automation.docId
      ? `The note ${automation.docId} describes it and the input it takes: read it first when you are unsure.`
      : '',
    types.length ? `It also runs by itself (${types.join(', ')}).` : '',
    `input is handed to its code as it is; the usual shape is {text, docId, blockIds, url}, with only the fields that apply.`,
    targets.length > 1
      ? `It is deployed to ${targets.join(', ')} and runs on ${targets[0]} unless you name another.`
      : `It runs on ${targets[0]}.`,
    `It runs as the person who made it, with the secrets it was given, and may send messages or deploy: run it only when the task calls for it.`,
    `The call waits for the run to end and returns {status, output, error}; when the run takes longer it returns ended: false with a runId to follow with automation_run_status.`,
  ]
    .filter(Boolean)
    .join(' ');
}

const ENDED = new Set(['succeeded', 'failed', 'timed_out', 'cancelled']);
export const runEnded = (run: { status: string }) => ENDED.has(run.status);
/** The end of a run's log an answer carries. */
const LOG_TAIL_CHARS = 1500;

/** A run as an automation's tool and automation_run_status show it. */
export function automationRunAnswer(run: RunRow) {
  const logs = run.logs ?? '';
  return {
    automationId: run.automationId,
    runId: run.id,
    status: run.status,
    ended: runEnded(run),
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

/**
 * Read a run until it ends, the caller gives up, or `waitMs` has passed;
 * the answer is the run as last read.
 */
export async function waitForRun<T extends { status: string }>(
  first: T,
  read: () => Promise<T | null>,
  {
    waitMs,
    everyMs,
    signal,
  }: { waitMs: number; everyMs: number; signal?: AbortSignal }
): Promise<T> {
  let run = first;
  const until = Date.now() + waitMs;
  while (!runEnded(run) && Date.now() < until && !signal?.aborted) {
    await new Promise(resolve => setTimeout(resolve, everyMs));
    run = (await read()) ?? run;
  }
  return run;
}
