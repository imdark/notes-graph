import type { LocalChatMessage } from './local-llm';

/**
 * The context window the on-device model is loaded with. WebLLM's prebuilt
 * models default to 4,096 tokens, which a run's transcript alone can fill
 * (an "Ask" chat about an ended run is seeded with all of it). Llama 3.2
 * takes far more; 8,192 costs about 128 MB more of the GPU's memory for the
 * default 1B model.
 */
export const LOCAL_CONTEXT_WINDOW = 8_192;

/** Room kept for the reply out of the window. */
export const LOCAL_REPLY_TOKENS = 1_024;

/**
 * Characters per token assumed when counting, with no tokenizer to hand:
 * English prose runs about 4, code and JSON nearer 3, so 3 keeps most prompts
 * inside the window. A retry after the model still says no uses 2.
 */
export const CHARS_PER_TOKEN = 3;
export const CHARS_PER_TOKEN_TIGHT = 2;

const CUT_MARK = '\n\n[… cut to fit the on-device model …]\n\n';

const charsOf = (messages: LocalChatMessage[]) =>
  messages.reduce((n, m) => n + m.content.length, 0);

/** Keep the start and the end of a text, the middle replaced by a mark. */
function cutMiddle(text: string, keep: number): string {
  if (text.length <= keep) return text;
  const room = Math.max(0, keep - CUT_MARK.length);
  const head = Math.ceil(room / 2);
  const tail = room - head;
  return `${text.slice(0, head)}${CUT_MARK}${tail ? text.slice(-tail) : ''}`;
}

/**
 * The conversation cut down to fit `maxTokens`, counted as `charsPerToken`
 * characters a token.
 *
 * What it opens with (the system prompt and the first message after it,
 * which carries the task or a run's record) and the newest message are
 * kept. Turns between them go first, oldest first. If it still doesn't fit,
 * the longest message loses its middle, again and again, until it does; the
 * system prompt last.
 */
export function fitToWindow(
  messages: LocalChatMessage[],
  maxTokens: number,
  charsPerToken = CHARS_PER_TOKEN
): LocalChatMessage[] {
  const budget = Math.floor(maxTokens * charsPerToken);
  if (charsOf(messages) <= budget) return messages;

  const out = messages.map(m => ({ ...m }));
  const firstTurn = out.findIndex(m => m.role !== 'system');
  // Drop the turns between the opening and the newest message.
  while (charsOf(out) > budget) {
    const drop = out.findIndex(
      (m, i) => i > firstTurn && i < out.length - 1 && m.role !== 'system'
    );
    if (drop < 0) break;
    out.splice(drop, 1);
  }
  // Then shorten the longest message until the whole fits.
  while (charsOf(out) > budget) {
    // The system prompt (an agent's rules and tools) is cut only once the
    // other messages are gone.
    const longestOf = (system: boolean) =>
      out.reduce(
        (best, m, i) =>
          (m.role === 'system') === system &&
          m.content.length > (best < 0 ? 0 : out[best].content.length)
            ? i
            : best,
        -1
      );
    const turn = longestOf(false);
    const longest = turn >= 0 ? turn : longestOf(true);
    if (longest < 0) break;
    const text = out[longest].content;
    const target = text.length - (charsOf(out) - budget);
    // Too little would be left for a mark: keep what fits of its start, and
    // the next longest pays for the rest.
    out[longest].content =
      target > CUT_MARK.length
        ? cutMiddle(text, target)
        : text.slice(0, Math.max(0, target));
  }
  return out;
}

/** WebLLM's ContextWindowSizeExceededError, by its message. */
export const isContextWindowError = (err: unknown) =>
  err instanceof Error && /exceed context window/i.test(err.message);
