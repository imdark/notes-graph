import assert from 'node:assert/strict';
import { test } from 'node:test';

import { countBreaks, parseCalls } from './mcp-rule-breaks.mjs';

const call = (name, input, ok = true) => ({ name, input, ok });
const read = call('read_document', { docId: 'a' });
const write = call('update_document', { docId: 'a', content: 'x' });

test('a write repeated after a success counts, one retried after an error does not', () => {
  const again = { ...write, input: { ...write.input, baseRevision: 'r2' } };
  assert.equal(countBreaks([write, again])['resent:update_document'], 1);
  const failed = { ...write, ok: false };
  assert.equal(countBreaks([failed, write])['resent:update_document'], 0);
});

test('append_to_section with other lines is not a repeat', () => {
  const add = lines =>
    call('append_to_section', { docId: 'a', heading: 'h', lines });
  assert.equal(
    countBreaks([add(['1']), add(['2'])])['resent:append_to_section'],
    0
  );
  assert.equal(
    countBreaks([add(['1']), add(['1'])])['resent:append_to_section'],
    1
  );
});

test('a second whole read is split by what was written since', () => {
  assert.equal(countBreaks([read, read]).rereadUnchanged, 1);
  assert.equal(countBreaks([read, write, read]).rereadAfterUpdateDocument, 1);
  const block = call('update_block', { docId: 'a', blockId: 'b', text: 't' });
  assert.equal(countBreaks([read, block, read]).rereadAfterOtherWrite, 1);
  const other = call('read_document', { docId: 'b' });
  assert.equal(countBreaks([read, other]).rereadUnchanged, 0);
});

test('parseCalls pairs a call with its result and drops other tools', () => {
  const line = (type, part) =>
    JSON.stringify({ type, timestamp: 't', message: { content: [part] } });
  const jsonl = [
    line('assistant', {
      type: 'tool_use',
      id: '1',
      name: 'mcp__notesgraph__read_document',
      input: { docId: 'a' },
    }),
    line('assistant', { type: 'tool_use', id: '2', name: 'Bash', input: {} }),
    line('user', {
      type: 'tool_result',
      tool_use_id: '1',
      is_error: true,
      content: [{ type: 'text', text: 'no' }],
    }),
  ].join('\n');
  assert.deepEqual(parseCalls(jsonl), [
    {
      name: 'read_document',
      input: { docId: 'a' },
      at: 't',
      ok: false,
      answer: 'no',
    },
  ]);
});
