/** What a `Range` header asks for, before the object's size is known. */
export type ByteRangeRequest =
  | { start: number; end?: number }
  | { suffix: number };

/** The bytes to send. `end` is included, as in the header. */
export interface ByteRange {
  start: number;
  end: number;
  size: number;
}

/**
 * Reads a `Range` header that asks for one part. Anything else (several parts,
 * another unit, nonsense) is undefined, and the caller sends the whole object,
 * which HTTP allows.
 */
export function parseByteRange(
  header: string | undefined
): ByteRangeRequest | undefined {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return undefined;
  const [, from, to] = match;
  if (!from) return to ? { suffix: Number(to) } : undefined;
  if (!to) return { start: Number(from) };
  const start = Number(from);
  const end = Number(to);
  return end < start ? undefined : { start, end };
}

/** Undefined when no byte of an object this size is in the range (HTTP 416). */
export function resolveByteRange(
  request: ByteRangeRequest,
  size: number
): ByteRange | undefined {
  if ('suffix' in request) {
    if (!request.suffix || !size) return undefined;
    return { start: Math.max(0, size - request.suffix), end: size - 1, size };
  }
  if (request.start >= size) return undefined;
  return {
    start: request.start,
    end: Math.min(request.end ?? size - 1, size - 1),
    size,
  };
}
