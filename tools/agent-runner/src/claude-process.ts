/**
 * Claude Code's process, started here instead of by the SDK so that a run can
 * be closed at once. The SDK's own abort ends the CLI's input and gives it
 * two seconds to exit; in those the CLI reads the open question as a failed
 * call, tells the model so and lets it work on, with nobody listening.
 */
import { type ChildProcess, spawn } from 'node:child_process';

import type { Query, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';

import type { Wrap } from './agent-user';
import { type Spent, tokensOf } from './narrate';

const STDERR_CHARS = 4000;
const SPENT_TIMEOUT_MS = 5000;

export class ClaudeProcess {
  /** The conversation it is having. */
  query: Query | null = null;
  /** What the session had spent when it was closed. */
  spentAtClose: Spent | null = null;
  private child: ChildProcess | null = null;
  private stderr = '';

  /** `wrap`: starts it as the agent's own user (agent-user.ts). */
  constructor(private readonly wrap?: Wrap) {}

  /** The SDK's `spawnClaudeCodeProcess`. */
  readonly spawn = ({ command, args, cwd, env, signal }: SpawnOptions) => {
    const [file, argv] = this.wrap?.(command, args) ?? [command, args];
    const child = spawn(file, argv, {
      cwd,
      env: env as NodeJS.ProcessEnv,
      signal,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    this.stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (text: string) => {
      this.stderr = (this.stderr + text).slice(-STDERR_CHARS);
    });
    return child;
  };

  /**
   * End it, without its own shutdown. Its session is kept, but not what the
   * session spent, which it saves only on a clean exit: so that is read first.
   */
  async close(): Promise<void> {
    this.spentAtClose = await this.spent();
    this.child?.kill('SIGKILL');
  }

  /** The session's spend so far; null when the CLI won't say. */
  async spent(): Promise<Spent | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const usage = await Promise.race([
        this.query?.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.(
          { skipBehaviors: true }
        ),
        new Promise<undefined>(resolve => {
          timer = setTimeout(() => resolve(undefined), SPENT_TIMEOUT_MS);
        }),
      ]);
      if (!usage) return null;
      return {
        costUsd: usage.session.total_cost_usd,
        tokens: tokensOf(usage.session.model_usage),
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The run's error with what the CLI last wrote to stderr, which the SDK
   * adds only for a process it started itself.
   */
  explain(err: unknown): unknown {
    const tail = this.stderr.trim();
    if (
      !tail ||
      !(err instanceof Error) ||
      !/^Claude Code process (exited|terminated)/.test(err.message)
    )
      return err;
    return new Error(`${err.message}. stderr: ${tail}`, { cause: err });
  }
}
