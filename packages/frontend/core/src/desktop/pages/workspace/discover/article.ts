/** The text of a story, for Discover's "Save as note". */
import { linkCardReadEndpoint } from '../../../../modules/link-card/utils';

/** A slow page mustn't hold the save up for longer. */
const READ_TIMEOUT_MS = 15_000;
/** The reader's own ceiling: a whole article. */
const MAX_ARTICLE_CHARS = 100_000;

/**
 * The article behind `url` as markdown, or null when the page isn't one or
 * can't be read: the note then keeps the link alone.
 */
export async function fetchArticle(url: string): Promise<string | null> {
  try {
    const res = await fetch(linkCardReadEndpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        urls: [url],
        maxCharacters: MAX_ARTICLE_CHARS,
      }),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const { results } = (await res.json()) as {
      results: { markdown?: string; isArticle?: boolean }[];
    };
    const page = results[0];
    return page?.isArticle && page.markdown ? page.markdown : null;
  } catch {
    return null;
  }
}
