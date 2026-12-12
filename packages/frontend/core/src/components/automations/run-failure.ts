import type {
  Automation,
  AutomationRun,
  HealthFailure,
} from '@notesgraph/core/modules/agents';

/** The newest log lines handed to the fixing agent, each clipped. */
const LOG_LINES = 40;
const LINE_CHARS = 300;
const ERROR_CHARS = 1500;
const INPUT_CHARS = 600;
/** Most of the automation's code handed over; past it the end is dropped. */
const CODE_CHARS = 8000;

const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}…` : text;

/** A run that ended badly, so one worth a "Fix it". */
export const runFailed = (run: AutomationRun) =>
  run.status === 'failed' || run.status === 'timed_out';

const STATUS_WORDS: Partial<Record<AutomationRun['status'], string>> = {
  failed: 'failed',
  timed_out: 'timed out',
};

const startedBy = (run: AutomationRun) =>
  run.trigger.hook
    ? `the ${run.trigger.hook} hook`
    : run.trigger.type === 'call'
      ? 'another automation'
      : run.trigger.type === 'agent'
        ? 'an agent'
        : (run.trigger.event ?? run.trigger.type);

/**
 * A failed automation run as a failure for the Fix it agent. From the runs
 * list alone it has the error and where it ran; given the run read in full
 * (`logs`, `input`) and the automation's `code`, it carries those too. The
 * title is the same either way, so both are the same fix.
 */
export function automationRunFailure(
  automation: Pick<Automation, 'id' | 'name' | 'runtime'>,
  run: AutomationRun,
  deviceName: string,
  code?: string | null
): HealthFailure {
  const status = STATUS_WORDS[run.status] ?? run.status;
  const tail = (run.logs ?? '')
    .split('\n')
    .map(line => line.trimEnd())
    .filter(Boolean)
    .slice(-LOG_LINES)
    .map(line => clip(line, LINE_CHARS));
  const input =
    run.input === null || run.input === undefined
      ? null
      : typeof run.input === 'string'
        ? run.input
        : JSON.stringify(run.input);
  return {
    title: `Automation "${automation.name}" ${status} on ${deviceName} (${new Date(run.createdAt * 1000).toLocaleString()})`,
    details: [
      `Run ${run.id} of the automation "${automation.name}" (${automation.id}, ${automation.runtime}), ${status}${run.attempt > 1 ? ` on attempt ${run.attempt}` : ''}. Started by ${startedBy(run)}, on ${deviceName} (${run.target}).`,
      `Error: ${run.error ? clip(run.error, ERROR_CHARS) : 'none given'}`,
      ...(input ? [`Its input: ${clip(input, INPUT_CHARS)}`] : []),
      // One block each, so a long log or the code isn't a page of to-do lines.
      ...(run.logs === undefined
        ? []
        : [
            tail.length
              ? `End of its log:\n${tail.join('\n')}`
              : 'It printed nothing.',
          ]),
      ...(code ? [`Its code:\n${clip(code, CODE_CHARS)}`] : []),
      'Find why this run failed and fix the cause. On the device it may be a missing or outdated tool, a login that ran out or a full disk: check there first. If the cause is in the code, say exactly what to change; the code is edited on the Automations page. When it is fixed, say so and ask the user to run the automation again.',
    ],
    // On the device that ran it, where its tools and files are.
    deviceKey: run.target,
  };
}
