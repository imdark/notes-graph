import { Service } from '@notesgraph/infra';

import {
  type AgentRun,
  type AgentRunsStore,
  isLinkedRun,
} from '../stores/agent-runs';
import type {
  Automation,
  AutomationRun,
  AutomationsService,
} from './automations';
import type { AgentTarget } from './target';

/**
 * Automations started on a line go through the same run list as an agent's
 * run: one row each, on the line's runs chip and in the side panel. The
 * server runs them; this records the row as the start is answered and
 * settles it from the server once the run there has ended.
 *
 * (A plan needs none of this: each of its steps is a job on the server,
 * which every device takes on as an agent's run; see adopt-runs.ts.)
 */

/** How a run that ended went, to finish its row with; null while it goes. */
export type LinkedOutcome =
  | { status: 'done'; steps: number; output: string }
  | { status: 'cancelled'; steps: number }
  | { status: 'error'; steps: number; error: string };

/** An automation's output in a line, for the run list. */
const outputText = (output: unknown): string => {
  if (output === null || output === undefined) return 'Finished.';
  if (typeof output === 'string') return output.trim() || 'Finished.';
  try {
    return JSON.stringify(output);
  } catch {
    return 'Finished.';
  }
};

export function automationOutcome(run: AutomationRun): LinkedOutcome | null {
  switch (run.status) {
    case 'queued':
    case 'running':
      return null;
    case 'succeeded':
      return { status: 'done', steps: 0, output: outputText(run.output) };
    case 'cancelled':
      return { status: 'cancelled', steps: 0 };
    case 'timed_out':
      return { status: 'error', steps: 0, error: 'It ran out of time.' };
    default:
      return {
        status: 'error',
        steps: 0,
        error: run.error ?? 'The automation failed without a message.',
      };
  }
}

export class LinkedRunsService extends Service {
  constructor(
    private readonly runsStore: AgentRunsStore,
    private readonly automations: AutomationsService
  ) {
    super();
  }

  /** Run `automation` on `target` with `input` and record its run. */
  async startAutomation(
    automation: Pick<Automation, 'id' | 'name'>,
    input: unknown,
    target: AgentTarget,
    title?: string
  ): Promise<string> {
    const run = await this.automations.runNow(automation.id, input);
    return this.runsStore.startLinked(
      {
        kind: 'automation',
        name: automation.name,
        automationId: automation.id,
        automationRunId: run.id,
      },
      target,
      title
    );
  }

  private reconciling = false;

  /** Finish the rows whose automation run has ended on the server. */
  async reconcile(): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    try {
      const going = this.runsStore.runningRuns().filter(isLinkedRun);
      await Promise.all(
        going.map(run =>
          this.outcomeOf(run)
            .then(outcome => {
              if (outcome) this.runsStore.finish(run.id, outcome);
            })
            // Unreachable for now; the next pass tries again.
            .catch(() => {})
        )
      );
    } finally {
      this.reconciling = false;
    }
  }

  private async outcomeOf(run: AgentRun): Promise<LinkedOutcome | null> {
    if (run.automationId && run.automationRunId) {
      return automationOutcome(
        await this.automations.run(run.automationId, run.automationRunId)
      );
    }
    return {
      status: 'error',
      steps: 0,
      error: 'Its run on the server is not known here.',
    };
  }
}
