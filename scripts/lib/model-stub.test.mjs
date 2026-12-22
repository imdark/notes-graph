// node --test scripts/lib/model-stub.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseScript, startStub } from './model-stub.mjs';

const TOOLS = [{ name: 'Read', input_schema: { type: 'object' } }];

async function stub(t, opts) {
  const lines = [];
  const s = await startStub({ log: line => lines.push(JSON.parse(line)), ...opts });
  t.after(() => s.close());
  const call = (body, init = {}) =>
    fetch(`http://127.0.0.1:${s.port}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }], ...body }),
      ...init,
    });
  return { ...s, lines, call };
}

// The SSE events of a streamed answer, in order.
const events = text =>
  text
    .split('\n\n')
    .filter(Boolean)
    .map(chunk => JSON.parse(chunk.split('\n').find(l => l.startsWith('data: ')).slice(6)));

test('the script answers agent-loop calls in order, repeats its last step, and leaves side calls alone', async t => {
  const s = await stub(t, { script: 'tool:Read,finish', marker: 'brk-1', toolInput: { file_path: '/x' } });

  const first = await (await s.call({ tools: TOOLS })).json();
  assert.equal(first.stop_reason, 'tool_use');
  assert.deepEqual(first.content, [{ type: 'tool_use', id: 'toolu_stub_1', name: 'Read', input: { file_path: '/x' } }]);

  const side = await (await s.call({})).json();
  assert.equal(side.stop_reason, 'end_turn', 'a call without tools does not use up the script');

  for (const n of [3, 4]) {
    const done = await (await s.call({ tools: TOOLS })).json();
    assert.equal(done.stop_reason, 'end_turn');
    assert.equal(done.content[0].text, `brk-1 stub answer ${n}`);
  }
  assert.deepEqual(
    s.lines.map(l => [l.n, l.ending, l.loop]),
    [
      [1, 'tool:Read', true],
      [2, 'finish', false],
      [3, 'finish', true],
      [4, 'finish', true],
    ]
  );
});

test('a streamed answer carries the stop reason in message_delta; dup-stop sends two', async t => {
  const s = await stub(t, { script: 'max_tokens,dup-stop' });
  const cut = events(await (await s.call({ tools: TOOLS, stream: true })).text());
  assert.deepEqual(
    cut.map(e => e.type),
    ['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop']
  );
  assert.equal(cut[4].delta.stop_reason, 'max_tokens');

  const dup = events(await (await s.call({ tools: TOOLS, stream: true })).text());
  assert.deepEqual(
    dup.filter(e => e.type === 'message_delta').map(e => e.delta.stop_reason),
    ['end_turn', 'max_tokens']
  );
});

test('refusal and empty end with no content', async t => {
  const s = await stub(t, { script: 'refusal,empty' });
  const refused = await (await s.call({ tools: TOOLS })).json();
  assert.deepEqual([refused.stop_reason, refused.content], ['refusal', []]);
  const empty = await (await s.call({ tools: TOOLS })).json();
  assert.deepEqual([empty.stop_reason, empty.content], ['end_turn', []]);
});

test('cut closes the stream after the first delta, before any stop reason', async t => {
  const s = await stub(t, { script: 'cut' });
  const res = await s.call({ tools: TOOLS, stream: true });
  let text = '';
  await assert.rejects(
    (async () => {
      for await (const chunk of res.body) text += Buffer.from(chunk).toString();
    })(),
    /terminated|other side closed|aborted/i
  );
  assert.match(text, /content_block_delta/);
  assert.doesNotMatch(text, /message_delta|message_stop/);
});

test('errors answer with the API status and error type; hang never answers', async t => {
  const s = await stub(t, { script: 'error500,overloaded,rate-limit,hang' });
  for (const [status, type] of [
    [500, 'api_error'],
    [529, 'overloaded_error'],
    [429, 'rate_limit_error'],
  ]) {
    const res = await s.call({ tools: TOOLS });
    assert.equal(res.status, status);
    assert.equal((await res.json()).error.type, type);
  }
  await assert.rejects(s.call({ tools: TOOLS }, { signal: AbortSignal.timeout(300) }), /timeout|aborted/i);
  assert.equal(s.stats.hanging, 1);
});

test('health answers for the runner probe, and an unknown ending is refused', async t => {
  const s = await stub(t, {});
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/health`)).status, 200);
  assert.throws(() => parseScript('finish,explode'), /unknown ending "explode"/);
  assert.deepEqual(parseScript(''), ['finish']);
});
