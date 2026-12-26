/**
 * The skill-usage ledger, from the runner's side: each Skill() call the run
 * makes, subagents' included, is sent to NotesGraph once its result is in
 * (registry/skill-usage.ts on the server). Only dimensions go: the skill's
 * name, whether the session had it, the args' length and the session; never
 * the args themselves.
 *
 * Read from the run's messages rather than a tool hook: a Skill() call naming
 * a skill the session doesn't have fails Claude Code's input check before
 * any hook runs, and that miss is the row skill gaps are mined from.
 *
 * Best effort: a write that fails is logged and the run goes on.
 */
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';

import { toolResultText } from './changes';

export const SKILL_TOOL = 'Skill';

export interface SkillUse {
  skill: string;
  found: boolean;
  argsLen: number;
  sessionId?: string;
}

type Part = {
  type?: string;
  id?: string;
  name?: string;
  input?: unknown;
  content?: unknown;
  is_error?: boolean;
  tool_use_id?: string;
};

const nameOf = (skill: string) => skill.trim().replace(/^\/+/, '');

/**
 * Whether a Skill() call found its skill. A call that succeeded did. One that
 * failed did if the session lists the skill (it failed for another reason, a
 * denied permission), or, from a CLI that lists none, if the error doesn't
 * say the skill is unknown.
 */
export function skillFound(
  skill: string,
  isError: boolean,
  resultText: string,
  sessionSkills: ReadonlySet<string> | null
): boolean {
  if (!isError) return true;
  if (sessionSkills) return sessionSkills.has(nameOf(skill));
  return !/unknown skill|skill .*not found/i.test(resultText);
}

export class SkillLedger {
  private sessionId: string | null = null;
  /** The session's skills, from its init; null from a CLI that lists none. */
  private sessionSkills: Set<string> | null = null;
  /** Skill() calls awaiting their result, by tool_use id. */
  private readonly calls = new Map<
    string,
    { skill: string; argsLen: number }
  >();
  private readonly writes: Promise<void>[] = [];

  constructor(
    private readonly record: (use: SkillUse) => Promise<unknown>,
    private readonly warn: (line: string) => void = line => console.warn(line)
  ) {}

  /** Every message the run sends, in order. Never throws. */
  feed(message: SDKMessage): void {
    try {
      this.read(message);
    } catch (err) {
      this.warn(`skill ledger: couldn't read a message (${err})`);
    }
  }

  /** Wait for the writes sent so far; never rejects. */
  async flush(): Promise<void> {
    await Promise.allSettled(this.writes);
  }

  private read(message: SDKMessage) {
    const event = message as {
      type?: string;
      subtype?: string;
      session_id?: unknown;
      parent_tool_use_id?: string | null;
      skills?: unknown;
      message?: { content?: Part[] | string };
    };
    if (!event.parent_tool_use_id && typeof event.session_id === 'string') {
      this.sessionId = event.session_id;
    }
    if (
      event.type === 'system' &&
      event.subtype === 'init' &&
      !event.parent_tool_use_id &&
      Array.isArray(event.skills)
    ) {
      this.sessionSkills = new Set(
        event.skills
          .filter((s): s is string => typeof s === 'string')
          .map(nameOf)
      );
      return;
    }
    const parts = Array.isArray(event.message?.content)
      ? event.message.content
      : [];
    if (event.type === 'assistant') {
      for (const part of parts) {
        if (part.type !== 'tool_use' || part.name !== SKILL_TOOL || !part.id)
          continue;
        const input = (part.input ?? {}) as { skill?: unknown; args?: unknown };
        const skill =
          typeof input.skill === 'string' ? nameOf(input.skill) : '';
        if (!skill) continue;
        const argsLen =
          typeof input.args === 'string'
            ? input.args.length
            : input.args === undefined || input.args === null
              ? 0
              : JSON.stringify(input.args).length;
        this.calls.set(part.id, { skill, argsLen });
      }
    } else if (event.type === 'user') {
      for (const part of parts) {
        if (part.type !== 'tool_result' || !part.tool_use_id) continue;
        const call = this.calls.get(part.tool_use_id);
        if (!call) continue;
        this.calls.delete(part.tool_use_id);
        this.send({
          skill: call.skill,
          found: skillFound(
            call.skill,
            !!part.is_error,
            toolResultText(part.content),
            this.sessionSkills
          ),
          argsLen: call.argsLen,
          ...(this.sessionId ? { sessionId: this.sessionId } : {}),
        });
      }
    }
  }

  private send(use: SkillUse) {
    let write: Promise<void>;
    try {
      write = this.record(use).then(
        () => {},
        err => this.warn(`skill ledger: couldn't record ${use.skill} (${err})`)
      );
    } catch (err) {
      this.warn(`skill ledger: couldn't record ${use.skill} (${err})`);
      return;
    }
    this.writes.push(write);
  }
}
