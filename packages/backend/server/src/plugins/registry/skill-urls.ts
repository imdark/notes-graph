import { setTimeout as sleep } from 'node:timers/promises';

import type { AgentSkill } from './agent-profiles';

const TIMEOUT_MS = 10_000;
/** The waits before the second and third try. */
const RETRY_AFTER_MS = [2_000, 10_000];

/** What is wrong with the URL, or null; `retry` when it may pass on its own. */
async function problemWith(
  url: string
): Promise<{ problem: string; retry: boolean } | null> {
  try {
    const { ok, status } = await fetch(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (ok) return null;
    return { problem: `${status}`, retry: status === 429 || status >= 500 };
  } catch (err) {
    // fetch says only "fetch failed"; its cause says why.
    const { message, cause } = err as Error;
    const why = cause instanceof Error ? `: ${cause.message}` : '';
    return { problem: `${message}${why}`, retry: true };
  }
}

/**
 * Sends a HEAD request to each skill's URL and returns a line for each that
 * doesn't answer. A run whose skill can't be fetched goes on without it, so
 * nothing else reports a dead URL. Run daily by
 * .github/workflows/check-skill-urls.yml.
 */
export async function brokenSkillUrls(
  skills: readonly AgentSkill[],
  retryAfterMs: readonly number[] = RETRY_AFTER_MS
): Promise<string[]> {
  const lines = await Promise.all(
    skills.map(async ({ name, url }) => {
      let found = await problemWith(url);
      for (const ms of retryAfterMs) {
        if (!found?.retry) break;
        await sleep(ms);
        found = await problemWith(url);
      }
      return found && `${name}: ${found.problem} from ${url}`;
    })
  );
  return lines.filter(line => line !== null);
}
