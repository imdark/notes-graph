/**
 * Web pages for agents: the link-card sidecar fetches each URL and returns
 * its article as markdown (/clip/read, tools/link-card-server). The sidecar
 * refuses private addresses, so an agent can't reach the server's network.
 */

export const READ_URL_LIMIT = 10;
export const READ_URL_DEFAULT_CHARS = 3000;
export const READ_URL_MAX_CHARS = 100_000;

const TIMEOUT_MS = 45_000;

type Result =
  | { url: string; error: string }
  | {
      url: string;
      finalUrl: string;
      title: string;
      markdown: string;
      characters: number;
      truncated: boolean;
    };

/**
 * Where the sidecar answers: NOTESGRAPH_LINK_CARD_URL (http://linkcard:8088
 * on the compose network), else the app's own address, which proxies /clip/*
 * to it, else its port on a development machine.
 */
export function linkCardUrl(appUrl: string | undefined, dev: boolean): string {
  const set = process.env.NOTESGRAPH_LINK_CARD_URL?.trim();
  const base = set || (dev || !appUrl ? 'http://localhost:8088' : appUrl);
  return base.replace(/\/+$/, '');
}

function pageText(result: Result): string {
  if ('error' in result) return result.error;
  const lines = [
    ...(result.title ? [`Title: ${result.title}`] : []),
    `URL: ${result.finalUrl}`,
    '',
    result.markdown,
  ];
  if (result.truncated) {
    lines.push(
      '',
      `[Cut at ${result.markdown.length} of ${result.characters} characters. Pass a larger maxCharacters for more.]`
    );
  }
  return lines.join('\n');
}

/** The pages as one text, in the order asked for, a failed one as its line. */
export async function readUrls(
  baseUrl: string,
  urls: string[],
  maxCharacters: number,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<{ text: string; failed: boolean }> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let results: Result[] | undefined;
  try {
    const response = await fetchImpl(`${baseUrl}/clip/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls, maxCharacters }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    // An older sidecar answers 404, and a server without one its web app.
    const body = (await response.json().catch(() => null)) as {
      results?: Result[];
    } | null;
    if (response.ok) results = body?.results;
  } catch {
    // Said below, as for any other answer that isn't the pages.
  }
  if (!Array.isArray(results)) {
    return {
      text: "Pages can't be read right now: the server's page reader didn't answer.",
      failed: true,
    };
  }
  return {
    text: results.map(pageText).join('\n\n---\n\n'),
    failed: results.every(result => 'error' in result),
  };
}
