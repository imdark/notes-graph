import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';

import test from 'ava';

import { LEARN_FROM_RUNS_TEMPLATE } from '../../../plugins/automations/nightly-templates';
import { findSecret } from '../../../plugins/copilot/mcp/secret-guard';
import { healthScript } from '../../../plugins/registry/health';
import { redact } from '../../../plugins/registry/log-patterns';

// Fixtures are assembled at runtime so this file never holds a literal
// token-shaped string that a repo scanner would flag.
const rep = (chars: string, n: number) => chars.repeat(n).slice(0, n);
const PEM_LINE = rep('MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 64);
const pem = (kind: string, newline = '\n') =>
  [
    `-----BEGIN ${kind}PRIVATE KEY-----`,
    PEM_LINE,
    PEM_LINE,
    `-----END ${kind}PRIVATE KEY-----`,
  ].join(newline);

/** The learn template's own `redact`, as the runner's sandbox evaluates it. */
const nightlyRedact = (() => {
  const from = LEARN_FROM_RUNS_TEMPLATE.indexOf('const SECRETS = ');
  const to = LEARN_FROM_RUNS_TEMPLATE.indexOf('// A string, number or boolean');
  if (from < 0 || to < from) throw new Error('redact moved in the template');
  return runInNewContext(
    `(() => {\n${LEARN_FROM_RUNS_TEMPLATE.slice(from, to)}\nreturn redact;\n})()`,
    { RegExp, String }
  ) as (text: string) => string;
})();

/** The health script's scrub, run by a real `sh` and `sed`. */
function deviceScrub(text: string) {
  const command = /\| tail -n \d+ \| (sed -E .*)$/m.exec(healthScript(1))?.[1];
  if (!command) throw new Error('the health script has no sed');
  return execFileSync('sh', ['-c', command], {
    input: `${text}\n`,
    encoding: 'utf8',
  }).replace(/\n$/, '');
}

const REDACTORS: [string, (text: string) => string][] = [
  ['redact()', redact],
  ['the learn template', nightlyRedact],
  ['the device scrub', deviceScrub],
];

/** What a sample is, a text that holds it, and the part that may not survive. */
const SECRETS: [name: string, text: string, secret: string][] = [
  ['AWS key', 'aws key AKIA' + rep('ABCDEFGHIJ2345', 16), 'ABCDEFGHIJ2345'],
  ['AWS STS key', 'ASIA' + rep('QRSTUVWXYZ6789', 16), 'QRSTUVWXYZ6789'],
  ['GitHub token', 'use ghp' + '_' + rep('aB1cD2eF3g', 36), 'aB1cD2eF3g'],
  ['GitHub PAT', 'github' + '_pat_' + rep('11ABCDEFG0', 30), '11ABCDEFG0'],
  [
    'Slack token',
    'xox' + 'b-1234567890-' + rep('abcDEF1234', 24),
    'abcDEF1234',
  ],
  ['Google key', 'maps AI' + 'za' + rep('Sy0aB-_cD9', 35), 'Sy0aB-_cD9'],
  [
    'Anthropic key',
    'with sk-' + 'ant-api03-' + rep('aB3dE5gH7j', 40),
    'aB3dE5gH7j',
  ],
  ['OpenAI key', 'sk-' + 'proj-' + rep('Zx9Yw8Vu7T', 32), 'Zx9Yw8Vu7T'],
  [
    'JWT',
    'jwt eyJ' +
      'hbGciOiJIUzI1NiJ9.eyJ' +
      'zdWIiOiIxMjM0NSJ9.' +
      rep('Qw3rTy', 30),
    'Qw3rTy',
  ],
  ['PEM key', pem(''), PEM_LINE],
  ['RSA PEM key', `key: ${pem('RSA ')} loaded`, PEM_LINE],
  ['PEM key on one line', `{"k":"${pem('', '\\n')}"}`, PEM_LINE],
  ['password=', 'db password=hunter2xx', 'hunter2xx'],
  ['JSON password', '{"password": "Tr0ub4dor"}', 'Tr0ub4dor'],
  ['quoted api_key', "api_key = 'abcdefghij'", 'abcdefghij'],
  ['env token', 'TOKEN=abc123def456', 'abc123def456'],
  ['pwd', 'pwd=letmein99', 'letmein99'],
];

/** Shapes only the redactors are checked for. */
const REDACTED_ONLY: typeof SECRETS = [
  ['Bearer', 'Authorization: Bearer abc.def-ghi', 'abc.def-ghi'],
  ['lower-case basic', 'authorization: basic dXNlcjpwYXNz', 'dXNlcjpwYXNz'],
  ['password in a URL', 'postgres://me:s3cr3t@host/x', 's3cr3t'],
  ['prefixed name', 'DB_PASSWORD=hunter2xx', 'hunter2xx'],
  ['camelCase name', 'accessToken: abc123def456', 'abc123def456'],
  ['escaped JSON', String.raw`{\"password\": \"Tr0ub4dor\"}`, 'Tr0ub4dor'],
  ['cookie', 'cookie: sid9f8e7d', 'sid9f8e7d'],
  ['access_key', 'access_key=abc123def456', 'abc123def456'],
  ['private_key', 'private-key: abc123def456', 'abc123def456'],
];

for (const [name, text, secret] of SECRETS) {
  test(`the guard finds: ${name}`, t => {
    t.true(text.includes(secret));
    t.truthy(findSecret(text));
  });
}

for (const [by, scrub] of REDACTORS) {
  for (const [name, text, secret] of [...SECRETS, ...REDACTED_ONLY]) {
    test(`${by} blanks: ${name}`, t => {
      const out = scrub(`before ${text} after`);
      t.false(out.includes(secret), out);
      t.true(out.startsWith('before '), out);
      t.true(out.endsWith(' after'), out);
    });
  }

  test(`${by} leaves ordinary lines alone`, t => {
    for (const line of [
      'disk-monitor-service-restarted after 3 tries',
      'max_tokens=4096 and num_tokens: 12345678',
      'see https://notes.test/docs/a:b and docId 3f2b8c1e-9a4d-4e2b-8f1a',
      'Reset your password from the settings page',
      'oauth: refused',
    ]) {
      t.is(scrub(line), line);
    }
  });

  test(`${by} blanks a private key cut before its end line`, t => {
    for (const newline of ['\n', '\\n']) {
      const cut = pem('', newline).split(`${newline}-----END`)[0];
      const out = scrub(`before ${cut}`);
      t.false(out.includes(PEM_LINE), out);
      t.true(out.startsWith('before <private-key>'), out);
    }
  });

  test(`${by} keeps what follows a private key header with no key`, t => {
    const line = 'It starts with -----BEGIN PRIVATE KEY-----. Then:';
    t.true(scrub(`${line}\nnext line`).endsWith('. Then:\nnext line'));
  });
}

for (const [name, text] of [...SECRETS, ...REDACTED_ONLY]) {
  if (text.includes('\n')) continue;
  test(`the device scrub and redact() agree on: ${name}`, t => {
    t.is(deviceScrub(`before ${text} after`), redact(`before ${text} after`));
  });
}
