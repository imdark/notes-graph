import test from 'ava';

import { WorkspaceMcpController } from '../../plugins/copilot/mcp/controller';
import {
  findHeadings,
  formatHeadingPath,
  INTRO_CHARS,
  LONG_NOTE_CHARS,
} from '../../plugins/copilot/mcp/outline';
import { DOC, mcpOverMemory, WS } from './mcp-over-memory';

const FILLER = 'The quick brown fox jumps over the lazy dog. '.repeat(20);
const filler = (chars: number) =>
  Array.from({ length: Math.ceil(chars / FILLER.length) }, () => FILLER).join(
    '\n\n'
  );

const LONG = [
  'What this note is about.',
  '# Work',
  'work body',
  '## Notes graph',
  'notes graph at work',
  filler(LONG_NOTE_CHARS),
  '## Read/write split',
  'split body',
  '# Home',
  'home body',
  '## Notes graph',
  'notes graph at home',
].join('\n\n');

type Result = { isError?: boolean; content: unknown[] };
const textOf = (result: Result) =>
  result.content.map(item => (item as { text: string }).text).join('\n');

test('read_document answers a long note with its outline and intro', async t => {
  const mcp = await mcpOverMemory(LONG);
  const result = await mcp.call('read_document', { docId: DOC });
  const text = textOf(result);

  t.falsy(result.isError);
  t.true(text.length < 3000, `${text.length} characters`);
  t.true(text.includes('What this note is about.'));
  t.false(text.includes('notes graph at work'));
  const id = mcp.blockIdOf('Work');
  t.regex(text, new RegExp(`^- Work \\(\\d+ chars, blockId ${id}\\)$`, 'm'));
  t.regex(text, /^ {2}- Notes graph \(\d+ chars, blockId /m);
  t.regex(text, /full: true/);
  // Nothing here is a base for writing the note back.
  t.notRegex(text, /revision: /);
  // The note's own text is inside the untrusted envelope.
  t.true(text.indexOf('- Work (') > text.lastIndexOf('<untrusted_note'));
});

test('read_document with full: true returns all of a long note', async t => {
  const mcp = await mcpOverMemory(LONG);
  const result = await mcp.call('read_document', { docId: DOC, full: true });
  t.is(
    (result.content[1] as { text: string }).text,
    (await mcp.stored()).markdown
  );
  t.regex(textOf(result), /revision: /);
});

test('read_document returns a note whole when an outline would not help', async t => {
  const whole = async (markdown: string) => {
    const mcp = await mcpOverMemory(markdown);
    const result = await mcp.call('read_document', { docId: DOC });
    return textOf(result).includes((await mcp.stored()).markdown);
  };
  t.true(await whole('# Short\n\nbody'), 'a short note');
  t.true(await whole(filler(LONG_NOTE_CHARS * 2)), 'no headings');
  const headings = Array.from({ length: 900 }, (_, i) => `# Heading ${i}`);
  t.true(
    await whole([...headings, filler(LONG_NOTE_CHARS)].join('\n\n')),
    'nearly all headings'
  );
});

test('a long intro is cut, with its block id to read the rest', async t => {
  const intro = `Opening line.\n\n${filler(INTRO_CHARS * 6)}`;
  const mcp = await mcpOverMemory(`${intro}\n\n# Only\n\nbody`);
  const text = textOf(await mcp.call('read_document', { docId: DOC }));
  t.true(text.includes('Opening line.'));
  t.true(text.length < INTRO_CHARS + 2500, `${text.length} characters`);
  const blockId = mcp.blockIdOf('Opening line.');
  t.true(text.includes(`chars in all, blockId ${blockId})`));
});

test('read_section takes a heading path', async t => {
  const mcp = await mcpOverMemory(LONG);
  const read = async (heading: string) =>
    await mcp.call('read_section', { docId: DOC, heading });

  const work = await read('Work/notes graph');
  t.falsy(work.isError);
  t.true(textOf(work).includes('notes graph at work'));
  t.false(textOf(work).includes('notes graph at home'));
  t.regex(textOf(work), /revision: /);

  t.true(textOf(await read(' home / NOTES graph ')).includes('at home'));
  t.true(textOf(await read('/Home')).includes('home body'));
  t.true(textOf(await read('Work/Read/write split')).includes('split body'));
  t.true(textOf(await read('read/write split')).includes('split body'));
});

test('read_section says which headings it could mean', async t => {
  const mcp = await mcpOverMemory(LONG);

  const both = await mcp.call('read_section', {
    docId: DOC,
    heading: 'Notes graph',
  });
  t.true(both.isError);
  t.regex(textOf(both), /2 headings/);
  t.true(textOf(both).includes('/Work/Notes graph (blockId '));
  t.true(textOf(both).includes('/Home/Notes graph (blockId '));

  // "write split" is the end of a title, not a heading.
  for (const heading of ['Garden', 'write split', '/Notes graph', '', '/']) {
    const none = await mcp.call('read_section', { docId: DOC, heading });
    t.true(none.isError, heading);
    t.true(textOf(none).includes('/Work/Read/write split (blockId '), heading);
  }

  for (const args of [
    { docId: DOC },
    { docId: DOC, heading: 'Home', blockId: mcp.blockIdOf('Home') },
  ]) {
    const unclear = await mcp.call('read_section', args);
    t.true(unclear.isError);
    t.regex(textOf(unclear), /either heading or blockId/);
  }

  const plain = await mcpOverMemory('no headings here');
  const none = await plain.call('read_section', { docId: DOC, heading: 'A' });
  t.true(none.isError);
  t.regex(textOf(none), /no headings at all/);
});

test('a path with a leading "/" tells a top-level heading from a nested one', t => {
  const paths = [
    { blockId: 'top', titles: ['Work'] },
    { blockId: 'nested', titles: ['Archive', 'Work'] },
  ];
  const ids = (path: string) => findHeadings(paths, path).map(p => p.blockId);
  t.deepEqual(ids('Work'), ['top', 'nested']);
  for (const path of paths) {
    t.deepEqual(ids(formatHeadingPath(path)), [path.blockId]);
  }
});

/** Posts a tools/call the way a client would, with or without its headers. */
async function post(
  controller: WorkspaceMcpController,
  headers: Record<string, string>,
  name: string,
  args: Record<string, unknown>
) {
  const req = {
    on: () => {},
    header: (key: string) => headers[key.toLowerCase()],
    body: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
  };
  let reply: any;
  const res = {
    status: () => res,
    json: (body: unknown) => (reply = body),
  };
  await controller.mcp(req as any, res as any, { id: 'user' } as any, WS);
  return reply.result as Result;
}

test('a script that posts tools/call itself gets the whole note, so its append keeps it', async t => {
  const mcp = await mcpOverMemory(LONG);
  const controller = new WorkspaceMcpController(mcp.provider);

  // An MCP client names the protocol version it agreed on: outline.
  const client = await post(
    controller,
    { 'mcp-protocol-version': '2025-06-18' },
    'read_document',
    { docId: DOC }
  );
  t.regex(textOf(client), /Outline of "Plan"/);

  // `wf notes edit --append` sends no such header and writes back what it read.
  const script = await post(controller, {}, 'read_document', { docId: DOC });
  const body = (script.content[1] as { text: string }).text;
  const written = await post(controller, {}, 'update_document', {
    docId: DOC,
    content: `${body.trimEnd()}\n\nappended line`,
  });
  t.falsy(written.isError, textOf(written));
  const after = (await mcp.stored()).markdown;
  t.true(after.includes('notes graph at work'));
  t.true(after.includes('notes graph at home'));
  t.true(after.includes('appended line'));
});
