import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  createErrorLog,
  type ErrorLogOptions,
  MAX_PRINTED_CHARS,
  MAX_REPORT_BYTES,
  MAX_REPORTS_PER_MINUTE,
} from './error-log';

let dir: string;
let file: string;
let server: http.Server | undefined;
let printed: string[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'error-log-'));
  file = join(dir, 'errors.jsonl');
  printed = [];
});
afterEach(async () => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
  await rm(dir, { recursive: true });
});

/** The route on a real port; returns a way to post to it. */
async function serve(options: Partial<ErrorLogOptions> = {}) {
  const handle = createErrorLog({
    file,
    print: line => printed.push(line),
    ...options,
  });
  server = http.createServer((req, res) => void handle(req, res));
  await new Promise<void>(resolve => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return async (body: string) => {
    const res = await fetch(`http://127.0.0.1:${port}`, {
      method: 'POST',
      body,
    });
    return { status: res.status, body: await res.json() };
  };
}

const lines = async (path = file) =>
  (await readFile(path, 'utf8')).trimEnd().split('\n');

describe('POST /clip/log', () => {
  test('keeps a report whole in the file and prints it', async () => {
    const post = await serve({ now: () => Date.UTC(2026, 11, 31) });
    expect(await post('{"errors":[{"message":"boom"}]}')).toEqual({
      status: 200,
      body: { ok: true },
    });
    const line =
      '{"at":"2026-12-31T00:00:00.000Z","payload":{"errors":[{"message":"boom"}]}}';
    expect(await lines()).toEqual([line]);
    expect(printed).toEqual([`[NG-ERROR-REPORT] ${line}`]);
  });

  test('keeps text that is not JSON', async () => {
    const post = await serve();
    await post('oops');
    expect(JSON.parse((await lines())[0]).payload).toEqual({ raw: 'oops' });
  });

  test('takes the largest report the app sends, printing only its start', async () => {
    const post = await serve();
    const errors = Array.from({ length: 100 }, () => ({
      message: 'm'.repeat(4000),
      stack: 's'.repeat(8000),
    }));
    expect((await post(JSON.stringify({ errors }))).status).toBe(200);
    expect(JSON.parse((await lines())[0]).payload.errors).toHaveLength(100);
    expect(printed[0].length).toBeLessThan(MAX_PRINTED_CHARS + 200);
  });

  test('refuses a report over the limit and keeps none of it', async () => {
    const post = await serve();
    expect(await post('x'.repeat(MAX_REPORT_BYTES + 1))).toEqual({
      status: 413,
      body: { error: 'Report too large' },
    });
    expect(await readdir(dir)).toEqual([]);
    expect(printed).toEqual([]);
  });

  test('takes so many a minute, large ones included, then more the next', async () => {
    let now = 0;
    const post = await serve({ now: () => now });
    await post('x'.repeat(MAX_REPORT_BYTES + 1));
    for (let i = 1; i < MAX_REPORTS_PER_MINUTE; i++) {
      expect((await post('{}')).status).toBe(200);
    }
    now = 59_999;
    expect((await post('{}')).status).toBe(429);
    expect(await lines()).toHaveLength(MAX_REPORTS_PER_MINUTE - 1);
    now = 60_000;
    expect((await post('{}')).status).toBe(200);
  });

  test('never fills more than two files of the limit, sent at once or not', async () => {
    let now = 0;
    const post = await serve({ now: () => (now += 60_000), maxLogBytes: 1000 });
    const report = (n: number) => JSON.stringify({ n, pad: 'p'.repeat(200) });
    for (let i = 0; i < 20; i++) await post(report(i));
    await Promise.all([20, 21, 22, 23, 24].map(i => post(report(i))));

    expect((await readdir(dir)).sort()).toEqual([
      'errors.jsonl',
      'errors.jsonl.1',
    ]);
    for (const path of [file, `${file}.1`]) {
      expect((await stat(path)).size).toBeLessThanOrEqual(1000);
    }
    // The newest are the ones kept, each line whole.
    const kept = [...(await lines(`${file}.1`)), ...(await lines())].map(
      line => JSON.parse(line).payload.n
    );
    expect(Math.max(...kept)).toBe(24);
    expect(new Set(kept).size).toBe(kept.length);
  });

  test('answers even when the file cannot be written', async () => {
    const post = await serve({ file: join(dir, 'missing', 'errors.jsonl') });
    expect((await post('{}')).status).toBe(200);
    expect(printed).toHaveLength(1);
  });
});
