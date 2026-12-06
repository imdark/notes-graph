import test from 'ava';

import { plainSlackText, searchSlack, slackErrorMessage } from '../slack';

type Sent = { url: string; init: RequestInit };

/** A fetch that answers each Slack method with the given body. */
function fakeSlack(answers: Record<string, unknown>, status = 200) {
  const sent: Sent[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    const method = url.split('/').at(-1)!;
    return new Response(JSON.stringify(answers[method]), { status });
  };
  return { sent, fetchImpl };
}

test('finds messages and files, with links and dates', async t => {
  const { sent, fetchImpl } = fakeSlack({
    'search.messages': {
      ok: true,
      messages: {
        matches: [
          {
            channel: { name: 'hiring' },
            username: 'mohamed',
            ts: '1764892800.000100',
            text: 'CV for <@U1|Madhu> attached, see <https://example.com/x|the post>',
            permalink: 'https://team.slack.com/archives/C1/p1',
            files: [
              {
                name: 'Madhu Korada-Resume.pdf',
                permalink: 'https://team.slack.com/files/U2/F1/cv.pdf',
              },
            ],
          },
        ],
      },
    },
    'search.files': {
      ok: true,
      files: {
        matches: [
          {
            name: 'Madhu Korada-Resume.pdf',
            title: 'Madhu Korada-Resume',
            filetype: 'pdf',
            user: 'U2',
            timestamp: 1764892800,
            permalink: 'https://team.slack.com/files/U2/F1/cv.pdf',
          },
        ],
      },
    },
  });

  const result = await searchSlack('xoxp-test', 'Madhu', 5, fetchImpl);

  t.deepEqual(result.messages, [
    {
      channel: '#hiring',
      user: 'mohamed',
      date: '2025-12-05',
      text: 'CV for @Madhu attached, see the post (https://example.com/x)',
      permalink: 'https://team.slack.com/archives/C1/p1',
      files: [
        {
          name: 'Madhu Korada-Resume.pdf',
          permalink: 'https://team.slack.com/files/U2/F1/cv.pdf',
        },
      ],
    },
  ]);
  t.deepEqual(result.files, [
    {
      name: 'Madhu Korada-Resume.pdf',
      title: 'Madhu Korada-Resume',
      filetype: 'pdf',
      user: 'U2',
      date: '2025-12-05',
      permalink: 'https://team.slack.com/files/U2/F1/cv.pdf',
    },
  ]);

  t.deepEqual(sent.map(s => s.url).sort(), [
    'https://slack.com/api/search.files',
    'https://slack.com/api/search.messages',
  ]);
  const headers = sent[0].init.headers as Record<string, string>;
  t.is(headers.Authorization, 'Bearer xoxp-test');
  const body = new URLSearchParams(String(sent[0].init.body));
  t.is(body.get('query'), 'Madhu');
  t.is(body.get('count'), '5');
});

test('a bot token is explained, not just named', async t => {
  const { fetchImpl } = fakeSlack({
    'search.messages': { ok: false, error: 'not_allowed_token_type' },
    'search.files': { ok: false, error: 'not_allowed_token_type' },
  });
  await t.throwsAsync(searchSlack('xoxb-bot', 'Madhu', 5, fetchImpl), {
    message: /user tokens \(xoxp-\)/,
  });
});

test('a rate limit says to wait', async t => {
  const { fetchImpl } = fakeSlack({}, 429);
  await t.throwsAsync(searchSlack('xoxp-test', 'Madhu', 5, fetchImpl), {
    message: /rate limiting/,
  });
});

test('error codes', t => {
  t.regex(slackErrorMessage('missing_scope'), /search:read/);
  t.regex(slackErrorMessage('invalid_auth'), /Save a new Slack user token/);
  t.is(slackErrorMessage('weird'), 'Slack search failed: weird.');
});

test('mrkdwn becomes plain text', t => {
  t.is(
    plainSlackText('in <#C1|hiring> &amp; <https://a.b>'),
    'in #hiring & https://a.b'
  );
  t.is(plainSlackText('<@U1>'), '@U1');
});
