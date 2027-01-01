/**
 * Hold a tool back until the person has approved: the profile's `gates`.
 *
 * A prompt that says "wait for approval" is a request; a run can still
 * render before anyone answered. Here a PreToolUse hook refuses the gated
 * call and holds it. The next ask_user question that offers the approving
 * option shows the person that call, and their yes opens it alone: the same
 * tool with the same input, once, within APPROVAL_MS.
 *
 * Approvals and the call an open question is about last through a
 * suspension. A run moved here from another device asks again.
 */
import { createHash } from 'node:crypto';

import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import type { ToolGate } from './api';

/** How long a yes is good for, from when the run gets it. */
export const APPROVAL_MS = 10 * 60_000;

/** A yes not used yet. */
export interface Approval {
  /** `callId` of the call it opens. */
  call: string;
  /** When it lapses, in ms since the epoch. */
  until: number;
}

/** What a question asks the person to approve. */
export interface Asked {
  /** `callId` of the held call. */
  call: string;
  /** The answer that opens it. */
  answer: string;
}

/** An option as compared: any case, without "(Recommended)" or end punctuation. */
const plain = (answer: string) =>
  answer
    .replace(/\(recommended\)\s*$/i, '')
    .trim()
    .replace(/[.!]+$/, '')
    .toLowerCase();

/** Objects with their keys in order, so equal inputs read the same. */
const ordered = (_key: string, value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
      )
    : value;

const callId = (tool: string, input: unknown) =>
  createHash('sha256')
    .update(JSON.stringify([tool, input ?? {}], ordered))
    .digest('hex');

const isPerson = (to?: string) =>
  !to?.trim() || to.trim().toLowerCase() === 'user';

export class ApprovalGate {
  private approvals: Approval[];
  /** The last gated call refused: what the next approving question is about. */
  private held: (Asked & { shown: string }) | null = null;

  /** `before`: `state()` from before the run was suspended. */
  constructor(
    private readonly gates: ToolGate[],
    before: Approval[] = []
  ) {
    // A run suspended by an older runner kept bare answers, tied to no call.
    this.approvals = before.filter(a => typeof a === 'object');
  }

  state(): Approval[] {
    return this.approvals;
  }

  /**
   * The call a question to `to` with these options would approve, and how
   * it is shown with the question. Null when a yes to it opens nothing.
   */
  asking(
    options: string[],
    to?: string
  ): { approves: Asked; detail: string } | null {
    const { held } = this;
    if (!held || !isPerson(to)) return null;
    if (!options.some(option => plain(option) === plain(held.answer)))
      return null;
    return {
      approves: { call: held.call, answer: held.answer },
      detail: `"${held.answer}" allows this one call, once:\n${held.shown}`,
    };
  }

  /**
   * Record the answer to a question that was about the call `approves`.
   * `to` is whom it was put to: in a plan another agent may answer, and that
   * is not the person's approval.
   */
  answered(
    answer: string | null | undefined,
    approves: Asked | undefined,
    to?: string
  ) {
    if (!answer || !approves || !isPerson(to)) return;
    if (plain(answer) !== plain(approves.answer)) return;
    const { call } = approves;
    this.approvals = [
      ...this.approvals.filter(a => a.call !== call),
      { call, until: Date.now() + APPROVAL_MS },
    ];
    if (this.held?.call === call) this.held = null;
  }

  /** Whether the person said yes to this call; the yes is spent by asking. */
  private spend(call: string): boolean {
    const now = Date.now();
    const live = this.approvals.filter(a => a.until > now);
    this.approvals = live.filter(a => a.call !== call);
    return this.approvals.length < live.length;
  }

  hooks(): Options['hooks'] {
    if (!this.gates.length) return {};
    const beforeTool: HookCallback = async input => {
      if (input.hook_event_name !== 'PreToolUse') return {};
      const gate = this.gates.find(g => g.tool === input.tool_name);
      if (!gate) return {};
      const call = callId(gate.tool, input.tool_input);
      if (this.spend(call)) return {};
      this.held = {
        call,
        answer: gate.answer,
        shown: `${gate.tool}\n${JSON.stringify(input.tool_input ?? {}, null, 2)}`,
      };
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason:
            `${gate.tool} waits for the person's approval, and none is on ` +
            'record for this call. Say what you will do and ask with ' +
            `mcp__run__ask_user, with "${gate.answer}" as one of the ` +
            'options, worded exactly so; the question shows them this call. ' +
            'Once they have picked it, make the same call with the same ' +
            `input within ${APPROVAL_MS / 60_000} minutes. It opens this ` +
            'call once: another input, or a second time, needs a new ' +
            'question. Do not look for a way around it.',
        },
      };
    };
    return { PreToolUse: [{ hooks: [beforeTool] }] };
  }
}
