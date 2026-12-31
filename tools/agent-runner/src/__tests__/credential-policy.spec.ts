import { describe, expect, test } from 'vitest';

import {
  allowHosts,
  injectSecret,
  matchRule,
  parsePolicy,
  PLACEHOLDER,
  placeholderEnv,
} from '../credential-policy';

const policy = parsePolicy({
  rules: [
    { host: '*.example.com', header: 'authorization', keychain: 'wild' },
    { host: '*.api.example.com', header: 'authorization', keychain: 'deeper' },
    {
      host: 'api.example.com',
      header: 'Authorization',
      prefix: 'Bearer ',
      keychain: 'exact',
      placeholderEnv: 'EXAMPLE_TOKEN',
    },
    { host: 'github.com' },
  ],
});

describe('matchRule', () => {
  test('an exact host beats a wildcard listed before it', () => {
    expect(matchRule(policy, 'api.example.com')?.keychain).toBe('exact');
  });

  test('the longest wildcard wins', () => {
    expect(matchRule(policy, 'v2.api.example.com')?.keychain).toBe('deeper');
    expect(matchRule(policy, 'cdn.example.com')?.keychain).toBe('wild');
  });

  test('a wildcard does not cover the apex', () => {
    expect(matchRule(policy, 'example.com')).toBeUndefined();
  });

  test('denies a host no rule names', () => {
    expect(matchRule(policy, 'evil.com')).toBeUndefined();
    expect(matchRule(policy, 'example.com.evil.com')).toBeUndefined();
    expect(matchRule(policy, 'notexample.com')).toBeUndefined();
    expect(matchRule({ rules: [] }, 'api.example.com')).toBeUndefined();
  });

  test('ignores case and a trailing dot', () => {
    expect(matchRule(policy, 'API.Example.com.')?.keychain).toBe('exact');
  });

  test('a rule without a header allows the host untouched', () => {
    expect(matchRule(policy, 'github.com')).toEqual({ host: 'github.com' });
  });
});

describe('injectSecret', () => {
  const rule = matchRule(policy, 'api.example.com')!;

  test('overwrites the header the agent pre-seeded, whatever its case', () => {
    const out = injectSecret(
      {
        Authorization: 'Bearer stolen-or-placeholder',
        authorization: `Bearer ${PLACEHOLDER}`,
        accept: 'application/json',
      },
      rule,
      's3cret'
    );
    expect(out).toEqual({
      authorization: 'Bearer s3cret',
      accept: 'application/json',
    });
  });

  test('adds the header when the agent sent none', () => {
    expect(injectSecret({ host: 'api.example.com' }, rule, 's3cret')).toEqual({
      host: 'api.example.com',
      authorization: 'Bearer s3cret',
    });
  });
});

describe('parsePolicy', () => {
  test.each([
    [{}, /expected/],
    [{ rules: [{ host: 'a b' }] }, /bad host/],
    [{ rules: [{ host: 'a.com', header: 'x-api-key' }] }, /go together/],
    [{ rules: [{ host: 'a.com', keychain: 'k' }] }, /go together/],
    [
      {
        rules: [
          { host: 'a.com', header: 'x', keychain: 'k', placeholderEnv: 'a-b' },
        ],
      },
      /placeholderEnv/,
    ],
    [{ rules: [{ host: '*' }] }, /bad host/],
  ])('refuses %j', (raw, message) => {
    expect(() => parsePolicy(raw)).toThrow(message);
  });
});

test('a rule can name a variable of the runner instead of a Keychain item', () => {
  const rule = { host: 'a.com', header: 'x-api-key', env: 'A_KEY' };
  expect(parsePolicy({ rules: [rule] }).rules).toEqual([rule]);
  const bad = (over: object) => () =>
    parsePolicy({ rules: [{ ...rule, ...over }] });
  expect(bad({ keychain: 'k' })).toThrow(/not both/);
  expect(bad({ env: 'a key' })).toThrow(/bad env/);
  expect(bad({ header: undefined })).toThrow(/go together/);
});

test('allowHosts adds a tunnel rule only for hosts no rule covers', () => {
  const out = allowHosts(policy, [
    'https://app.notesgraph.example/api',
    'https://cdn.example.com/x',
    undefined,
    'not a url',
  ]);
  expect(out.rules.slice(policy.rules.length)).toEqual([
    { host: 'app.notesgraph.example' },
  ]);
});

test('placeholderEnv gives each named var the placeholder', () => {
  expect(placeholderEnv(policy)).toEqual({ EXAMPLE_TOKEN: PLACEHOLDER });
});
