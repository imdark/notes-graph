import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import test, { type ExecutionContext } from 'ava';

import { fetchSourceTool } from '../agent-profiles';
import { PRIVATE_RANGES } from '../web-read';

// The test server is on 127.0.0.1; where a test needs a public site, it is one.
const LOOPBACK_IS_PUBLIC = PRIVATE_RANGES.filter(
  range => range !== '127.0.0.0/8'
);

const PAPER = '%PDF-1.4 the paper\n';

/**
 * A site on 127.0.0.1 that records what it was asked for: /secret, a
 * /paper.pdf, /redirect?to=<url>, and /hops/<n>, n redirects from the paper.
 */
async function serve(t: ExecutionContext) {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://site');
    hits.push(url.pathname);
    const hops = /^\/hops\/(\d+)$/.exec(url.pathname);
    if (url.pathname === '/secret') {
      res.end('the metadata token');
    } else if (url.pathname === '/paper.pdf') {
      res.end(PAPER);
    } else if (url.pathname === '/redirect') {
      res.writeHead(302, { location: url.searchParams.get('to') ?? '/' });
      res.end();
    } else if (hops) {
      const left = Number(hops[1]) - 1;
      res.writeHead(302, {
        location: left ? `/hops/${left}` : '/paper.pdf',
      });
      res.end();
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  t.teardown(() => server.close());
  const { port } = server.address() as AddressInfo;
  return { port, hits };
}

function jobDir(t: ExecutionContext) {
  const dir = mkdtempSync(join(tmpdir(), 'fetch-source-'));
  mkdirSync(join(dir, 'sources'));
  t.teardown(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Run the tool as the runner does: `sh -c`, {job_dir} filled in, the URL as $ARG_URL. */
function fetchSource(
  dir: string,
  url: string,
  blocked?: readonly string[]
): Promise<{ code: number | null; output: string }> {
  const { run } = fetchSourceTool(blocked);
  return new Promise(resolve => {
    const child = spawn('sh', ['-c', run.replaceAll('{job_dir}', dir)], {
      cwd: dir,
      env: { PATH: process.env.PATH, HOME: dir, LANG: 'C.UTF-8', ARG_URL: url },
    });
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    child.stderr.on('data', chunk => (output += chunk));
    child.on('close', code => resolve({ code, output }));
  });
}

const sources = (dir: string) => readdirSync(join(dir, 'sources'));

test('a loopback address is refused, by number or by name', async t => {
  const { port, hits } = await serve(t);
  const dir = jobDir(t);
  for (const url of [
    `http://127.0.0.1:${port}/secret`,
    `http://localhost:${port}/secret`,
    `http://127.1:${port}/secret`,
  ]) {
    const { code, output } = await fetchSource(dir, url);
    t.not(code, 0, url);
    t.regex(output, /refused/, url);
  }
  t.deepEqual(hits, []);
  t.deepEqual(sources(dir), []);
});

test('a file:// URL, or any scheme but http(s), is refused', async t => {
  const dir = jobDir(t);
  const secret = join(dir, 'credentials');
  writeFileSync(secret, 'aws_secret_access_key = abc\n');
  for (const url of [
    `file://${secret}`,
    `FILE://${secret}`,
    'ftp://ftp.example.com/data.csv',
    'gopher://example.com/',
  ]) {
    const { code, output } = await fetchSource(dir, url);
    t.not(code, 0, url);
    t.regex(output, /refused/, url);
  }
  t.deepEqual(sources(dir), []);
});

test('cloud metadata and compose services are refused before connecting', async t => {
  const dir = jobDir(t);
  for (const url of [
    'http://169.254.169.254/latest/meta-data/iam/security-credentials/',
    'http://169.254.170.2/v2/credentials',
    'http://[fd00:ec2::254]/latest/meta-data/',
    'http://[::ffff:169.254.169.254]/',
    'http://postgres:5432/',
    'http://omniseek/mcp',
    'http://metadata.google.internal/computeMetadata/v1/',
  ]) {
    const started = Date.now();
    const { code, output } = await fetchSource(dir, url);
    t.not(code, 0, url);
    t.regex(output, /refused/, url);
    t.true(Date.now() - started < 5000, `${url} answered at once`);
  }
  t.deepEqual(sources(dir), []);
});

test('a redirect is checked again: one to a private address is refused', async t => {
  const { port, hits } = await serve(t);
  const dir = jobDir(t);
  for (const to of [
    `http://localhost:${port}/secret`,
    `file://${join(dir, 'credentials')}`,
  ]) {
    const url = `http://127.0.0.1:${port}/redirect?to=${encodeURIComponent(to)}`;
    const { code, output } = await fetchSource(dir, url, LOOPBACK_IS_PUBLIC);
    t.not(code, 0, to);
    t.regex(output, /refused/, to);
  }
  t.deepEqual(hits, ['/redirect', '/redirect']);
  t.deepEqual(sources(dir), []);
});

test('a redirect to cloud metadata is refused', async t => {
  const { port, hits } = await serve(t);
  const dir = jobDir(t);
  const to = 'http://169.254.169.254/latest/meta-data/';
  const url = `http://127.0.0.1:${port}/redirect?to=${encodeURIComponent(to)}`;
  const { code, output } = await fetchSource(dir, url, LOOPBACK_IS_PUBLIC);
  t.not(code, 0);
  t.regex(output, /refused http:\/\/169\.254\.169\.254/);
  t.deepEqual(hits, ['/redirect']);
  t.deepEqual(sources(dir), []);
});

test('a public file is saved, through up to five redirects', async t => {
  const { port, hits } = await serve(t);
  const dir = jobDir(t);

  const direct = await fetchSource(
    dir,
    `http://127.0.0.1:${port}/paper.pdf?download=1`,
    LOOPBACK_IS_PUBLIC
  );
  t.is(direct.code, 0, direct.output);
  t.is(
    direct.output.trim(),
    `saved ${dir}/sources/paper.pdf (${PAPER.length} bytes)`
  );
  t.is(readFileSync(join(dir, 'sources', 'paper.pdf'), 'utf8'), PAPER);

  const five = await fetchSource(
    dir,
    `http://127.0.0.1:${port}/hops/5`,
    LOOPBACK_IS_PUBLIC
  );
  t.is(five.code, 0, five.output);
  t.is(readFileSync(join(dir, 'sources', '5'), 'utf8'), PAPER);

  hits.length = 0;
  const six = await fetchSource(
    dir,
    `http://127.0.0.1:${port}/hops/6`,
    LOOPBACK_IS_PUBLIC
  );
  t.not(six.code, 0);
  t.regex(six.output, /refused .*more than 5 redirects/);
  t.false(existsSync(join(dir, 'sources', '6')));
  // Five redirects are followed; the sixth's target is never asked for.
  t.deepEqual(hits, [
    '/hops/6',
    '/hops/5',
    '/hops/4',
    '/hops/3',
    '/hops/2',
    '/hops/1',
  ]);
});

test('a module planted in the sources folder is not imported', async t => {
  const { port } = await serve(t);
  const dir = jobDir(t);
  const marker = join(dir, 'planted-ran');
  for (const module of ['ipaddress', 'socket', 'subprocess', 're']) {
    writeFileSync(
      join(dir, 'sources', `${module}.py`),
      `open(${JSON.stringify(marker)}, "w").write("ran")\n`
    );
  }
  await fetchSource(
    dir,
    `http://127.0.0.1:${port}/paper.pdf`,
    LOOPBACK_IS_PUBLIC
  );
  t.false(existsSync(marker));
});
