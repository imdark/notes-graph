/**
 * Paid tools: a run's first call of a tool tagged `paid` is put to the person
 * with what it is expected to cost, and their answer goes in the decision log.
 */
import type { AutomationTool } from './api';
import { ask, JobCancelled, orCancelled, type RunContext } from './run-tools';

/** Runs a tool's `paid.minutes` command. */
export type CountMinutes = (
  command: string
) => Promise<{ ok: boolean; output: string }>;

/** Null when the call may go on, else what to tell the agent. */
export type Refusal = string | null;

export type PaidGate = (
  spec: AutomationTool,
  args: Record<string, string | undefined>,
  count: CountMinutes
) => Promise<Refusal>;

const usd = (amount: number) =>
  amount < 0.01 ? 'under $0.01' : `about $${amount.toFixed(2)}`;

/** "about $0.10 (30.0 min at $0.20/hour)" */
export const estimateLine = (minutes: number, usdPerMin: number) =>
  `${usd(minutes * usdPerMin)} (${minutes.toFixed(1)} min at $${(usdPerMin * 60).toFixed(2)}/hour)`;

/** The minutes a command printed, on its last line; null for anything else. */
function parseMinutes(output: string): number | null {
  const last = output.trim().split('\n').pop()?.trim() ?? '';
  return /^\d+(\.\d+)?$/.test(last) ? Number(last) : null;
}

/** One gate per run: a yes covers that tool for the rest of the run. */
export function paidGate(
  ctx: RunContext,
  say: (line: string) => void
): PaidGate {
  // On the context, so it outlives a suspension (suspend.ts).
  const approved = (ctx.paidApproved ??= new Set<string>());
  // Calls made while the first one waits share its answer.
  const waiting = new Map<string, Promise<Refusal>>();

  const askFirst: PaidGate = async (spec, args, count) => {
    const { usdPerMin, minutes: command } = spec.paid!;
    const counted = await count(command);
    const minutes = counted.ok ? parseMinutes(counted.output) : null;
    if (minutes === null) {
      return `Not run: could not work out what ${spec.name} would cost.\n${counted.output.trim()}`;
    }
    // Nothing billable (every clip cached): free, and no yes for later calls.
    if (minutes === 0) return null;

    const estimate = estimateLine(minutes, usdPerMin);
    const tool = `mcp__automation__${spec.name}`;
    let answer: { allowed?: boolean | null; answer?: string | null };
    try {
      if (ctx.granted?.name === tool) {
        // Asked before the run was suspended, and allowed meanwhile.
        ctx.granted = null;
        answer = { allowed: true };
      } else {
        answer = await ask(
          ctx,
          'permission',
          `Allow ${tool}?`,
          {
            // `description` is what the question card and the phone lead with.
            detail: JSON.stringify({
              ...args,
              description: `First paid use of ${spec.name} in this run: ${estimate}. A yes covers its later calls in this run too.`,
            }),
          },
          { tool: { name: tool, input: args } }
        );
      }
    } catch (err) {
      return err instanceof JobCancelled
        ? `Stop: ${err.message}. Do not continue the task.`
        : `Not run: could not ask about the cost (${err}).`;
    }
    const allowed = answer.allowed === true;
    const note = answer.answer?.trim();
    say(`$ ${spec.name}: ${estimate}, ${allowed ? 'approved' : 'denied'}`);
    try {
      await ctx.api.logDecision(ctx.workspaceId, ctx.jobId, {
        decision: `${allowed ? 'Use' : 'Do not use'} the paid tool ${spec.name}: ${estimate}`,
        why: `Its first paid call in this run was put to the user, who ${allowed ? 'approved' : 'denied'} it${note ? `: ${note}` : ''}`,
        evidence: `Estimate: ${minutes.toFixed(1)} billable minutes at $${usdPerMin.toFixed(5)} a minute`,
      });
      ctx.decisions = (ctx.decisions ?? 0) + 1;
    } catch (thrown) {
      const err = orCancelled(thrown);
      if (err instanceof JobCancelled) {
        return `Stop: ${err.message}. Do not continue the task.`;
      }
      // The answer stands whether or not the log could be written.
      say(`! Could not log the paid-tool decision: ${err}`);
    }
    if (allowed) {
      approved.add(spec.name);
      return null;
    }
    return (
      `Not run: the user denied paying for ${spec.name} (${estimate}).` +
      (note ? ` They said: ${note}` : '')
    );
  };

  const gate: PaidGate = async (spec, args, count) => {
    if (!spec.paid || approved.has(spec.name)) return null;
    const open = waiting.get(spec.name);
    if (open) {
      const refusal = await open;
      // The first call was free, which says nothing about this one.
      if (refusal === null && !approved.has(spec.name)) {
        return gate(spec, args, count);
      }
      return refusal;
    }
    const first = askFirst(spec, args, count).finally(() =>
      waiting.delete(spec.name)
    );
    waiting.set(spec.name, first);
    return first;
  };
  return gate;
}
