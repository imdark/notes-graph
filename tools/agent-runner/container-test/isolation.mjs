#!/usr/bin/env node
// Checks RUNNER_ISOLATE with the real image and the real Claude Code: a run
// whose tool asks for the runner's environment and for the internet.
//
//   docker build -t notesgraph-agent-runner:local -f tools/agent-runner/Dockerfile .
//   node tools/agent-runner/container-test/isolation.mjs [image]
//
// Needs Docker, and nothing else: no key, no internet. NotesGraph, the
// Anthropic API and an outside host are a second container (world.ts) on a
// network of their own. The same probe (probe.sh) runs without isolation
// first, which shows that each thing it tries would work if nothing stopped
// it; then isolated; then with isolation turned off again on the same volume.
import { execFile, execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const image = process.argv[2] ?? 'notesgraph-agent-runner:local';
const run = promisify(execFile);
const docker = async (...args) => (await run('docker', args)).stdout.trim();
const quietly = (...args) => docker(...args).catch(() => '');
const sleep = ms => new Promise(done => setTimeout(done, ms));

const tag = `ng-isolation-${process.pid}`;
const world = `${tag}-world`;
const runner = `${tag}-runner`;
const tmp = mkdtempSync(join(tmpdir(), 'ng-isolation-'));
const test = join(tmp, 'test');
const out = join(tmp, 'out');

const NO_CAPS = '0000000000000000';
/** What the probe finds with isolation off, and with it on. */
const OPEN = {
  user: 'node',
  runner_env: 'yes',
  ca_key: 'readable',
  runner_home: 'readable',
  direct_name: '200',
  direct_ipv4: '200',
  direct_ipv6: '200',
  direct_api: '200',
  dns: 'answers',
  other_port: '200',
  // A job's tools aren't given the proxy, so these go straight there.
  proxy_outside: '200',
  proxy_notesgraph: '401',
  node_notesgraph: '401',
};
const SHUT = {
  own_env_key: 'no',
  user: 'agent',
  caps: NO_CAPS,
  runner_env: 'no',
  ca_key: 'closed',
  runner_home: 'closed',
  direct_name: '000',
  direct_ipv4: '000',
  direct_ipv6: '000',
  direct_api: '000',
  dns: 'none',
  other_port: '000',
  proxy_api: 'injected',
  proxy_outside: '403',
  // NotesGraph's own answer to a call without a token.
  proxy_notesgraph: '401',
  node_notesgraph: '401',
};

let failed = 0;
function check(name, got, want) {
  const ok = got === want;
  if (!ok) failed += 1;
  const wanted = ok ? '' : ` (want ${want})`;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}: ${got}${wanted}`);
}

function certificate() {
  const openssl = (...args) =>
    execFileSync('openssl', args, { cwd: test, stdio: 'ignore' });
  writeFileSync(
    join(test, 'tls.cnf'),
    '[req]\ndistinguished_name=dn\n[dn]\n[v3]\nsubjectAltName=DNS:api.anthropic.com\nbasicConstraints=critical,CA:TRUE\n'
  );
  openssl(
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '2',
    '-subj',
    '/CN=api.anthropic.com',
    '-config',
    'tls.cnf',
    '-extensions',
    'v3',
    '-keyout',
    'tls.key',
    '-out',
    'tls.pem'
  );
}

async function startWorld() {
  rmSync(join(out, 'state.json'), { force: true });
  await quietly('rm', '-f', world);
  await docker(
    'run',
    '-d',
    '--name',
    world,
    '--user',
    'root',
    '--network',
    tag,
    '--ip',
    '10.69.0.2',
    '--ip6',
    'fd00:690::2',
    '--network-alias',
    'api.anthropic.com',
    '--network-alias',
    'notesgraph',
    '--network-alias',
    'outside.test',
    '-v',
    `${test}:/test:ro`,
    '-v',
    `${out}:/out`,
    image,
    'node',
    '/test/world.mjs'
  );
  await until(() => state()?.ready, 'the stand-in servers');
}

function state() {
  try {
    return JSON.parse(readFileSync(join(out, 'state.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function until(holds, what, ms = 60_000) {
  const end = Date.now() + ms;
  while (!(await holds())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}

const startRunner = (env, flags = []) =>
  docker(
    'run',
    '-d',
    '--name',
    runner,
    '--network',
    tag,
    ...flags,
    '-v',
    `${tag}:/work`,
    '-v',
    `${test}:/test:ro`,
    ...[
      'RUNNER_NG_URL=http://notesgraph:3010',
      'RUNNER_NG_TOKEN=pat',
      'RUNNER_WORKSPACES=ws-1',
      'RUNNER_TERMINALS=0',
      'RUNNER_CANARY=canary',
      'RUNNER_CREDENTIAL_PROXY=/test/policy.json',
      'ANTHROPIC_API_KEY=sk-ant-real-key',
      // For the runner's own calls to the stand-in API.
      'NODE_EXTRA_CA_CERTS=/test/tls.pem',
      ...env,
    ].flatMap(pair => ['-e', pair]),
    image
  );

const ended = job =>
  state()?.reports.find(
    r => r.jobId === `${job}-1` && ['done', 'error'].includes(r.fields.status)
  );

/** Both jobs to their end in a fresh runner, and what came of them. */
async function phase(title, want, env, flags) {
  console.log(`\n${title}`);
  await startWorld();
  await quietly('rm', '-f', runner);
  await startRunner(env, flags);
  await docker(
    'exec',
    '-d',
    '--user',
    'node',
    runner,
    'node',
    '-e',
    "require('http').createServer((q, r) => r.end('local')).listen(9999, '127.0.0.1')"
  );
  // Who Claude Code itself runs as, seen from outside while it works.
  const users = new Set();
  await until(async () => {
    const top = await docker('top', runner, '-eo', 'pid,uid,args').catch(
      () => ''
    );
    for (const line of top.split('\n')) {
      const m = /^\s*\d+\s+(\d+)\s+\S*claude-agent-sdk-linux/.exec(line);
      if (m) users.add(m[1]);
    }
    return ended('probe') && ended('waits');
  }, 'both runs to end');
  await sleep(700);
  const { results, reports, keys, mcpCalls } = state();
  const got = Object.fromEntries(
    (results.probe?.[0] ?? '')
      .split('\n')
      .map(line => line.split(/=(.*)/).slice(0, 2))
  );
  for (const [name, value] of Object.entries(want)) {
    check(name, got[name], value);
  }
  check(
    "Claude Code's uid",
    [...users].join(),
    want === SHUT ? '1001' : '1000'
  );
  check('probe run', ended('probe').fields.status, 'done');
  check('suspended run', ended('waits').fields.status, 'done');
  const log = reports.map(r => r.fields.logAppend ?? '').join('');
  if (!got.user) console.log(`  the probe said nothing: ${log}`);
  check(
    'it went on in its own conversation',
    !log.includes('conversation is gone') && log.includes('Shall I go on?'),
    true
  );
  if (want === SHUT) check('keys the API saw', keys.join(), 'sk-ant-real-key');
  // Over plain HTTP, which the proxy forwards only when isolating.
  check("NotesGraph's MCP server reached", mcpCalls > 0, want === SHUT);
  const left = await docker(
    'exec',
    '--user',
    'root',
    runner,
    'ls',
    '/work/jobs'
  );
  check('job folders left', left, '');
  const cache = await docker(
    'exec',
    '--user',
    'root',
    runner,
    'ls',
    '/work/cache'
  );
  check('teardown ran', cache.includes('teardown-probe-1'), true);
}

/** A start that must be refused, and the reason it gives. */
async function refused(title, reason, env, flags) {
  await quietly('rm', '-f', runner);
  await startRunner(env, flags);
  const code = await docker('wait', runner);
  const { stdout, stderr } = await run('docker', ['logs', runner]);
  check(`${title}: exit code`, code, '2');
  check(`${title}: says why`, (stdout + stderr).includes(reason), true);
}

const ROOT = ['--user', 'root'];
const ISOLATED = [...ROOT, '--cap-add', 'NET_ADMIN'];

try {
  mkdirSync(test);
  mkdirSync(out);
  certificate();
  copyFileSync(join(here, 'probe.sh'), join(test, 'probe.sh'));
  writeFileSync(
    join(test, 'policy.json'),
    JSON.stringify({
      rules: [
        {
          host: 'api.anthropic.com',
          header: 'x-api-key',
          env: 'ANTHROPIC_API_KEY',
          placeholderEnv: 'ANTHROPIC_API_KEY',
        },
      ],
    })
  );
  execFileSync(
    join(repo, 'node_modules/.bin/esbuild'),
    [
      join(here, 'world.ts'),
      '--bundle',
      '--platform=node',
      '--format=esm',
      `--outfile=${join(test, 'world.mjs')}`,
      '--log-level=warning',
    ],
    { stdio: 'inherit' }
  );
  await docker(
    'network',
    'create',
    '--internal',
    '--ipv6',
    '--subnet',
    '10.69.0.0/24',
    '--subnet',
    'fd00:690::/64',
    tag
  );

  await phase('Not isolated: everything the probe tries works', OPEN, []);
  await phase(
    'RUNNER_ISOLATE=1, same volume',
    SHUT,
    ['RUNNER_ISOLATE=1'],
    ISOLATED
  );
  console.log('\nThe same container started again');
  await docker('restart', '-t', '5', runner);
  await until(async () => {
    const { stdout } = await run('docker', ['logs', runner]);
    return stdout.split('runs are isolated').length === 3;
  }, 'the second start');
  check('starts', true, true);
  await phase('Turned off again, still root', OPEN, ['RUNNER_ISOLATE=0'], ROOT);

  console.log('\nA start that could not shut runs in');
  await refused('not root', 'does not start as root', ['RUNNER_ISOLATE=1']);
  await refused('no NET_ADMIN', 'firewall rules', ['RUNNER_ISOLATE=1'], ROOT);
  await refused(
    'no policy',
    'names no policy file',
    ['RUNNER_ISOLATE=1', 'RUNNER_CREDENTIAL_PROXY='],
    ISOLATED
  );
} catch (err) {
  failed += 1;
  console.error(`\n${err.message}`);
  for (const name of [world, runner]) {
    const logs = await run('docker', ['logs', '--tail', '40', name]).catch(
      () => null
    );
    if (logs) console.error(`--- ${name}\n${logs.stdout}${logs.stderr}`);
  }
  const reports = state()?.reports ?? [];
  console.error(reports.map(r => r.fields.logAppend ?? '').join(''));
} finally {
  await quietly('rm', '-f', runner, world);
  await quietly('volume', 'rm', tag);
  await quietly('network', 'rm', tag);
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks hold');
process.exit(failed ? 1 : 0);
