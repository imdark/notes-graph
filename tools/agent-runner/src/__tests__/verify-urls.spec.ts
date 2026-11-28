import { describe, expect, test } from 'vitest';

import {
  fetchPage,
  isPrivateAddress,
  judge,
  normalize,
  refusal,
  report,
  verifyClaims,
  visibleText,
} from '../verify-urls';

const page = (
  body: string,
  extra: Partial<Parameters<typeof judge>[1]> = {}
) => ({
  status: 200,
  finalUrl: 'https://example.org/post/1',
  contentType: 'text/html; charset=utf-8',
  body,
  ...extra,
});

/** A fake fetch over a map of url -> response; every host is public. */
function fakeFetch(
  routes: Record<string, { status?: number; body?: string; location?: string }>
) {
  const calls: string[] = [];
  const fetchImpl = (async (url: string) => {
    calls.push(url);
    const route = routes[url];
    if (!route) throw new Error('connect ECONNREFUSED');
    return new Response(route.body ?? '', {
      status: route.status ?? 200,
      headers: {
        'content-type': 'text/html',
        ...(route.location ? { location: route.location } : {}),
      },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}
const publicHost = async () => ['93.184.216.34'];

describe('verify urls', () => {
  test('visible text leaves out scripts, styles, tags and entities', () => {
    expect(
      visibleText(
        '<html><head><style>p{}</style><script>var x="secret"</script></head>' +
          '<body><p>Ships on&nbsp;<b>March 3</b> &amp; costs $5</p><!-- hidden --></body></html>'
      )
    ).toBe('Ships on March 3 & costs $5');
    expect(normalize('It’s  “BIG” — really')).toBe(`it's "big" - really`);
  });

  test('an escaped entity reads as the entity, not as what it stands for', () => {
    expect(visibleText('<p>Write &amp;lt;br&amp;gt; or &amp;quot;</p>')).toBe(
      'Write &lt;br&gt; or &quot;'
    );
  });

  test('a phrase in the page text supports the claim, case and quotes aside', () => {
    expect(
      judge(
        'https://example.org/post/1',
        page('<p>The release is “Q3 2026”.</p>'),
        'the release is "q3 2026"'
      ).verdict
    ).toBe('supported');
  });

  test('a phrase only in a script does not count', () => {
    const check = judge(
      'https://example.org/post/1',
      page('<p>Hello</p><script>const claim = "costs $5"</script>'),
      'costs $5'
    );
    expect(check.verdict).toBe('not-found');
  });

  test('gone, soft 404, sign-in wall and home-page redirect are dead', () => {
    const cited = 'https://example.org/post/1';
    expect(judge(cited, page('', { status: 404 }), 'x').why).toBe('HTTP 404');
    expect(judge(cited, page('<h1>Page not found</h1>'), 'x').verdict).toBe(
      'dead'
    );
    expect(
      judge(cited, page('<p>Sign in to continue reading</p>'), 'x').verdict
    ).toBe('dead');
    expect(
      judge(
        cited,
        page('<p>Welcome</p>', { finalUrl: 'https://example.org/' }),
        'x'
      ).why
    ).toContain('home page');
  });

  test('private and loopback addresses are refused, public ones allowed', async () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:127.0.0.1',
    ]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress('93.184.216.34')).toBe(false);
    expect(await refusal('http://localhost:3010/api')).toBe(
      'a private address'
    );
    expect(await refusal('http://169.254.169.254/latest')).toBe(
      'a private address'
    );
    expect(await refusal('file:///etc/passwd')).toContain('only http');
    expect(
      await refusal('https://internal.example', async () => ['10.0.0.5'])
    ).toBe('a private address');
    expect(await refusal('https://example.org/a', publicHost)).toBeNull();
  });

  test('a redirect is followed, and one to a private address is refused', async () => {
    const { fetchImpl } = fakeFetch({
      'https://example.org/old': { status: 301, location: '/new' },
      'https://example.org/new': { body: '<p>moved here</p>' },
      'https://example.org/sneaky': {
        status: 302,
        location: 'http://127.0.0.1/admin',
      },
    });
    const moved = await fetchPage(
      'https://example.org/old',
      fetchImpl,
      publicHost
    );
    expect(moved.finalUrl).toBe('https://example.org/new');
    expect(moved.body).toContain('moved here');
    await expect(
      fetchPage('https://example.org/sneaky', fetchImpl, publicHost)
    ).rejects.toThrow('a private address');
  });

  test('claims are checked in order, each page fetched once, failures dead', async () => {
    const { fetchImpl, calls } = fakeFetch({
      'https://a.example/x': { body: '<p>Revenue grew 12% in 2025.</p>' },
    });
    const checks = await verifyClaims(
      [
        {
          url: 'https://a.example/x',
          quote: 'grew 12% in 2025',
          claim: 'Revenue grew 12%',
        },
        { url: 'https://a.example/x', quote: 'grew 20%' },
        { url: 'https://b.example/y', quote: 'anything' },
      ],
      fetchImpl,
      publicHost
    );
    expect(checks.map(c => c.verdict)).toEqual([
      'supported',
      'not-found',
      'dead',
    ]);
    expect(checks[0].claim).toBe('Revenue grew 12%');
    expect(checks[2].why).toContain('could not load it');
    expect(calls.filter(url => url === 'https://a.example/x')).toHaveLength(1);
    const text = report(checks);
    expect(text.startsWith('1 supported, 1 not found, 1 dead.')).toBe(true);
    expect(text).toContain(
      '1. SUPPORTED: Revenue grew 12% <https://a.example/x>'
    );
  });
});
