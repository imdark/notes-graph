/**
 * Hold a tool back until the person has approved: the profile's `gates`.
 *
 * A prompt that says "wait for approval" is a request; a run can still
 * render before anyone answered. Here the runner keeps the record itself,
 * from the answers ask_user got, and a PreToolUse hook refuses the gated
 * tool until the approving one is there.
 *
 * The record lasts as long as the run, through a suspension too. One moved here from another device
 * asks again.
 */
import type { HookCallback, Options } from '@anthropic-ai/claude-agent-sdk';

import type { ToolGate } from './api';

/** An option as compared: any case, without "(Recommended)" or end punctuation. */
const plain = (answer: string) =>
  answer
    .replace(/\(recommended\)\s*$/i, '')
    .trim()
    .replace(/[.!]+$/, '')
    .toLowerCase();

export class ApprovalGate {
  private readonly answers: Set<string>;

  /** `before`: `state()` from before the run was suspended. */
  constructor(
    private readonly gates: ToolGate[],
    before: string[] = []
  ) {
    this.answers = new Set(before);
  }

  state(): string[] {
    return [...this.answers];
  }

  /**
   * Record an answer to ask_user. `to` is whom it was put to: in a plan
   * another agent may answer, and that is not the person's approval.
   */
  answered(answer: string | null, to?: string) {
    if (to?.trim() && to.trim().toLowerCase() !== 'user') return;
    if (answer) this.answers.add(plain(answer));
  }

  hooks(): Options['hooks'] {
    if (!this.gates.length) return {};
    const beforeTool: HookCallback = async input => {
      if (input.hook_event_name !== 'PreToolUse') return {};
      const missing = this.gates.find(
        gate =>
          gate.tool === input.tool_name && !this.answers.has(plain(gate.answer))
      );
      if (!missing) return {};
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason:
            `${missing.tool} waits for the person's approval, and none is on ` +
            'record in this run. Say what you will do and ask with ' +
            `mcp__run__ask_user, with "${missing.answer}" as one of the ` +
            'options, worded exactly so. Call the tool again once they ' +
            'have picked it; do not look for a way around it.',
        },
      };
    };
    return { PreToolUse: [{ hooks: [beforeTool] }] };
  }
}
