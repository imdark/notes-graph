import { Logger } from '@nestjs/common';
import { ExaError } from 'exa-js';

const logger = new Logger('ExaTools');

const EXA_TIMEOUT_MS = 60_000;
const EXA_RETRIES = 2;
const EXA_BACKOFF_MS = 1000;

/**
 * exa-js parses the body before it looks at the status, so a gateway's HTML
 * 502 page arrives as a SyntaxError rather than as an ExaError.
 */
const isTransient = (error: unknown) =>
  error instanceof ExaError
    ? error.statusCode >= 500
    : error instanceof SyntaxError;

/**
 * Runs an Exa request, repeating it twice (after 1 s, then 2 s) when Exa
 * answers 5xx. The 60 s limit covers all the tries together. exa-js takes no
 * signal, so a request given up on is left to end by itself.
 */
export async function callExa<T>(
  request: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  signal?.throwIfAborted();
  const timeout = new AbortController();
  const timer = setTimeout(
    () =>
      timeout.abort(
        new Error(`Exa did not answer within ${EXA_TIMEOUT_MS / 1000} s`)
      ),
    EXA_TIMEOUT_MS
  );
  const stop = signal
    ? AbortSignal.any([signal, timeout.signal])
    : timeout.signal;
  const stopped = new Promise<never>((_, reject) => {
    stop.addEventListener('abort', () => reject(stop.reason), { once: true });
  });

  const tries = async () => {
    for (let retry = 0; ; retry++) {
      try {
        return await request();
      } catch (error) {
        if (retry >= EXA_RETRIES || !isTransient(error)) throw error;
      }
      await new Promise(resolve =>
        setTimeout(resolve, EXA_BACKOFF_MS * 2 ** retry)
      );
      stop.throwIfAborted();
    }
  };

  try {
    return await Promise.race([tries(), stopped]);
  } finally {
    clearTimeout(timer);
  }
}

/** Fields the API sends that exa-js 2.4.0 has no types for. */
interface ExaNotes {
  warnings?: { code: string; path: string; message: string }[];
  notices?: { message: string }[];
  statuses?: { id: string; status: string; error?: { tag?: string } | null }[];
}

/**
 * What the model sees: the bare list of results, or `{notices, errors,
 * results}` when Exa has something to say about them. Notices tell how the
 * results came about (say, a filter was relaxed) and are written for a model;
 * errors name the pages that could not be read. Warnings are about our
 * request, so they are only logged.
 */
export function exaAnswer<T>(response: object, results: T[]) {
  const { warnings, notices, statuses } = response as ExaNotes;
  for (const { code, path, message } of warnings ?? []) {
    logger.warn(`Exa API warning ${code} at ${path}: ${message}`);
  }
  const messages = (notices ?? []).map(notice => notice.message);
  const errors = (statuses ?? [])
    .filter(({ status }) => status === 'error')
    .map(({ id, error }) => `${id}: ${error?.tag ?? 'unknown error'}`);
  if (!messages.length && !errors.length) return results;
  return {
    ...(messages.length ? { notices: messages } : {}),
    ...(errors.length ? { errors } : {}),
    results,
  };
}

export const exaErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** A count the model sent, which nothing has checked against the schema. */
export function exaCount(value: unknown, fallback: number, max: number) {
  const count = Math.floor(Number(value));
  return count >= 1 ? Math.min(count, max) : fallback;
}

/** A list the model sent, which may be a single string or null instead. */
export const exaStrings = (value: unknown): string[] =>
  [value]
    .flat()
    .filter((item): item is string => typeof item === 'string' && !!item.trim())
    .map(item => item.trim());
