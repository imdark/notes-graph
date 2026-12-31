/**
 * The error reports the app's ErrorReporter sends to /clip/log. Anyone may
 * send one, signed in or not, since an error can come before signing in, so
 * what they can cost is bounded here: the size of a report, how many are
 * taken a minute, and the disk they fill.
 */
import { appendFile, rename, stat } from 'node:fs/promises';
import type http from 'node:http';

import { BodyTooLargeError, readBody, sendJson } from './respond';

/** The app sends up to 100 errors of up to 12,000 characters each. */
export const MAX_REPORT_BYTES = 2 * 1024 * 1024;
export const MAX_REPORTS_PER_MINUTE = 20;
/** Past this the file becomes `<file>.1`, in place of the one before it. */
export const MAX_LOG_BYTES = 10 * 1024 * 1024;
/** How much of a report goes to the output, which the host may never trim. */
export const MAX_PRINTED_CHARS = 1000;

export interface ErrorLogOptions {
  file: string;
  now?: () => number;
  print?: (line: string) => void;
  maxLogBytes?: number;
}

/** The handler of POST /clip/log. */
export function createErrorLog({
  file,
  now = Date.now,
  print = line => console.log(line),
  maxLogBytes = MAX_LOG_BYTES,
}: ErrorLogOptions) {
  let taken: number[] = [];
  // One write at a time, so two reports can't both decide to rotate.
  let writing = Promise.resolve();

  const append = async (line: string) => {
    const size = await stat(file).then(
      found => found.size,
      () => 0
    );
    if (size && size + Buffer.byteLength(line) > maxLogBytes) {
      await rename(file, `${file}.1`);
    }
    await appendFile(file, line);
  };

  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const at = now();
    taken = taken.filter(time => at - time < 60_000);
    if (taken.length >= MAX_REPORTS_PER_MINUTE) {
      // The body is read and dropped, so the reply gets out.
      req.resume();
      sendJson(res, 429, { error: 'Too many reports; try again in a minute' });
      return;
    }
    taken.push(at);

    let raw: string;
    try {
      raw = (await readBody(req, MAX_REPORT_BYTES)) || '{}';
    } catch (err) {
      if (!(err instanceof BodyTooLargeError)) throw err;
      sendJson(res, 413, { error: 'Report too large' });
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = { raw };
    }
    const line = JSON.stringify({ at: new Date(at).toISOString(), payload });
    print(
      `[NG-ERROR-REPORT] ${line.slice(0, MAX_PRINTED_CHARS)}${line.length > MAX_PRINTED_CHARS ? `… (${line.length} characters, whole in ${file})` : ''}`
    );
    // A failure to write is no reason to fail the report: it was printed.
    writing = writing.then(() => append(line + '\n')).catch(() => {});
    await writing;
    sendJson(res, 200, { ok: true });
  };
}
