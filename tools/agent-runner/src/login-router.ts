/**
 * Which sign-in a run's Claude Code gets: the Anthropic API key, or the
 * Claude subscription token when the key is out of credit.
 *
 * The key wins when both are set, so task runs are billed to the API. Its
 * balance is prepaid and separate from the subscription: on 2026-12-28 it
 * ran out and every run failed with "Credit balance is too low" while the
 * token beside it still worked. A run that meets that error goes on with the
 * token, and the runs after it start on the token until the key is tried
 * again.
 */

export type ClaudeLogin = 'key' | 'token';

/** How long runs skip a key found out of credit before one tries it again. */
export const CREDIT_RETRY_MS = 30 * 60 * 1000;

/** Whether a run's error is the API account's balance, as the API words it. */
export const isOutOfCredit = (text: string | null | undefined): boolean =>
  !!text && /credit balance is too low/i.test(text);

export class LoginRouter {
  /** Until when the key is skipped; 0 when it isn't. */
  private skipKeyUntil = 0;

  constructor(
    private readonly logins: {
      anthropicApiKey?: string;
      claudeOauthToken?: string;
    },
    private readonly now: () => number = Date.now
  ) {}

  /** Whether there is a token to go on with when the key has no credit. */
  get canFallBack(): boolean {
    return !!this.logins.anthropicApiKey && !!this.logins.claudeOauthToken;
  }

  /** The sign-in the next conversation starts on. */
  pick(): ClaudeLogin {
    if (!this.logins.anthropicApiKey) return 'token';
    return this.canFallBack && this.now() < this.skipKeyUntil ? 'token' : 'key';
  }

  /** A run on the key was refused for its balance: skip the key for a while. */
  keyOutOfCredit(): void {
    this.skipKeyUntil = this.now() + CREDIT_RETRY_MS;
  }

  /** The one credential Claude Code is given for a sign-in. */
  env(login: ClaudeLogin): Record<string, string | undefined> {
    return login === 'key'
      ? { ANTHROPIC_API_KEY: this.logins.anthropicApiKey }
      : { CLAUDE_CODE_OAUTH_TOKEN: this.logins.claudeOauthToken };
  }
}
