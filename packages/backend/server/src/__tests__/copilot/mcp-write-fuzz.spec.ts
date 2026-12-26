/**
 * Seeded fuzz test for the MCP write tools append_to_section and update_block:
 * random chains of calls on random docs, through the real provider and
 * DocWriter over an in-memory doc store. After every call the doc must still
 * be one tree under its page, the edit must have landed where it was asked
 * to, and no other block may have changed.
 *
 * A failing case prints its seed; replay it alone with
 * `NG_FUZZ_SEED=<seed> NG_FUZZ_CASES=1`.
 */
import test from 'ava';
import * as Y from 'yjs';

import { DocWriter } from '../../core/doc/writer';
import { createDocWithMarkdown, parseYDocToMarkdown } from '../../native';
import { WorkspaceMcpProvider } from '../../plugins/copilot/mcp/provider';

const DEFAULT_SEED = 0x5eed2026;
const DEFAULT_CASES = 40;
const DOC_ID = 'fuzz-doc';

/** mulberry32: a small seeded generator, the same on every machine. */
function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = (n: number) => Math.floor(next() * n);
  return {
    below,
    chance: (p: number) => next() < p,
    pick: <T>(items: readonly T[]): T => items[below(items.length)],
  };
}
type Rng = ReturnType<typeof generator>;

const HEADINGS = [
  'notes graph',
  'workflow',
  'Inbox',
  'Ideas',
  'Café plans',
  '日本語',
  '中文',
  'Привет',
  '🚀 Launch',
  '🎉',
] as const;
const WORDS = [
  'fix',
  'the',
  'storm',
  'door',
  'closer',
  'café',
  '日本語',
  '🚀',
  '#work',
  '#repo:notes-graph',
] as const;

function words(rng: Rng, max = 5) {
  return Array.from({ length: 1 + rng.below(max) }, () => rng.pick(WORDS)).join(
    ' '
  );
}

/** A to-do line as an agent sends it: words, maybe a link or a tab. */
function line(rng: Rng) {
  const n = rng.below(100);
  switch (rng.below(5)) {
    case 0:
      return `[PERSONAL-${n}](https://x.test/p/${n}) ${words(rng)}`;
    case 1:
      return `${words(rng)}\t${words(rng)}`;
    default:
      return words(rng);
  }
}

/** The text `line` reads as once filed: each `[label](url)` is its label. */
const filedText = (value: string) =>
  value.replace(/\[([^\]]+)\]\((\S+?)\)/g, '$1');

/**
 * A heading name as people compare them: ignoring case, spaces and
 * punctuation in any script; one of only an emoji, whole.
 */
const headingKey = (value: string) =>
  value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || value.trim();

/** A start doc written as markdown: headings with to-dos, text and lists. */
function markdownDoc(rng: Rng) {
  const sections = Array.from({ length: rng.below(4) }, () => {
    const level = rng.chance(0.8) ? '##' : '###';
    const body = Array.from({ length: rng.below(4) }, () =>
      rng.pick([
        '- [ ] ',
        `- [ ] ${words(rng)}`,
        `- [x] ${words(rng)}`,
        words(rng),
        `* ${words(rng)}`,
        '---',
      ])
    );
    return [`${level} ${rng.pick(HEADINGS)}`, ...body].join('\n\n');
  });
  const intro = rng.chance(0.5) ? [words(rng)] : [];
  return createDocWithMarkdown(
    'Fuzz',
    [...intro, ...sections].join('\n\n') || words(rng),
    DOC_ID
  );
}

/**
 * A start doc laid out as the app lays out a journal day: each h2 holds its
 * to-dos as children, the last one empty, with a "todos:" Task List after it.
 */
function journalDoc(rng: Rng) {
  const doc = new Y.Doc({ guid: DOC_ID });
  const blocks = doc.getMap<Y.Map<unknown>>('blocks');
  let next = 0;
  const add = (props: Record<string, unknown>, children: string[] = []) => {
    const id = `b${next++}`;
    const block = new Y.Map<unknown>();
    blocks.set(id, block);
    block.set('sys:id', id);
    const kids = new Y.Array<string>();
    kids.push(children);
    block.set('sys:children', kids);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'prop:text' || key === 'prop:title') {
        const text = new Y.Text();
        text.insert(0, String(value));
        block.set(key, text);
      } else {
        block.set(key, value);
      }
    }
    return id;
  };
  const names = [...new Set(Array.from({ length: 1 + rng.below(3) }, () =>
    rng.pick(HEADINGS)
  ))];
  const noteChildren = names.flatMap(name => [
    add(
      {
        'sys:flavour': 'notesgraph:paragraph',
        'prop:type': 'h2',
        'prop:text': name,
      },
      [...Array.from({ length: rng.below(3) }, () => words(rng)), ''].map(text =>
        add({
          'sys:flavour': 'notesgraph:list',
          'prop:type': 'todo',
          'prop:text': text,
          'prop:checked': false,
        })
      )
    ),
    add({ 'sys:flavour': 'notesgraph:database', 'prop:title': 'todos:' }),
  ]);
  const note = add({ 'sys:flavour': 'notesgraph:note' }, noteChildren);
  add({ 'sys:flavour': 'notesgraph:page', 'prop:title': 'Journal' }, [note]);
  return Buffer.from(Y.encodeStateAsUpdate(doc));
}

/** The MCP server over the real DocWriter and an in-memory doc store. */
async function toolsOver(start: Uint8Array) {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const docs = new Map<string, Uint8Array>([[DOC_ID, start]]);
  const storage = {
    getDoc: async (_ws: string, docId: string) => {
      const bin = docs.get(docId);
      return bin ? { bin: Buffer.from(bin), timestamp: 0 } : null;
    },
    pushDocUpdates: async (_ws: string, docId: string, updates: Uint8Array[]) => {
      const current = docs.get(docId);
      docs.set(docId, Y.mergeUpdates(current ? [current, ...updates] : updates));
      return Date.now();
    },
    isEmptyBin: (bin: Uint8Array) =>
      bin.length === 0 ||
      (bin.length === 1 && bin[0] === 0) ||
      (bin.length === 2 && bin[0] === 0 && bin[1] === 0),
  };
  const writer = new DocWriter(storage as any, { emit: () => {} } as any);
  const ac = {
    user: () => ({
      workspace: () => ({
        assert: async () => {},
        doc: (docId: string) => ({ can: async () => docs.has(docId) }),
      }),
    }),
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    {} as any,
    writer,
    {} as any,
    {} as any,
    {} as any
  );
  const server = await provider.for('user', 'ws');
  const call = async (name: string, args: Record<string, unknown>) => {
    const tool = server.tools.find(item => item.name === name);
    if (!tool) throw new Error(`${name} is not offered`);
    return tool.execute(args, { signal: new AbortController().signal });
  };
  return { call, binary: () => docs.get(DOC_ID)! };
}

type Block = {
  id: string;
  flavour: string;
  type: unknown;
  checked: unknown;
  text: string | null;
  children: string[];
};

function readBlocks(binary: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const map = new Map<string, Block>();
  doc.getMap<Y.Map<unknown>>('blocks').forEach((block, id) => {
    const text = block.get('prop:text');
    const children = block.get('sys:children');
    map.set(id, {
      id,
      flavour: String(block.get('sys:flavour')),
      type: block.get('prop:type'),
      checked: block.get('prop:checked'),
      text: text instanceof Y.Text ? text.toString() : null,
      children: children instanceof Y.Array ? children.toArray() : [],
    });
  });
  return map;
}

/** What is wrong with the doc's block tree, if anything. */
function treeProblems(blocks: Map<string, Block>): string[] {
  const problems: string[] = [];
  const parents = new Map<string, string>();
  for (const block of blocks.values()) {
    for (const child of block.children) {
      if (!blocks.has(child)) problems.push(`${block.id} holds missing ${child}`);
      const other = parents.get(child);
      if (other) problems.push(`${child} is under both ${other} and ${block.id}`);
      parents.set(child, block.id);
    }
  }
  const pages = [...blocks.values()].filter(
    b => b.flavour === 'notesgraph:page'
  );
  if (pages.length !== 1) problems.push(`${pages.length} page blocks`);
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return problems.push(`${id} is in a cycle`);
    seen.add(id);
    for (const child of blocks.get(id)?.children ?? []) walk(child);
    return;
  };
  if (pages[0]) walk(pages[0].id);
  for (const id of blocks.keys()) {
    if (!seen.has(id)) problems.push(`${id} is not under the page`);
  }
  return problems;
}

const isHeading = (b: Block | undefined) =>
  b?.flavour === 'notesgraph:paragraph' &&
  /^h[1-6]$/.test(String(b.type));
const isStamp = (b: Block | undefined) =>
  !!b?.text?.startsWith('Edited via MCP by ');

function noteOf(blocks: Map<string, Block>) {
  return [...blocks.values()].find(b => b.flavour === 'notesgraph:note')!;
}

/** The top-level heading whose section holds `id`. */
function sectionHeading(blocks: Map<string, Block>, id: string) {
  const note = noteOf(blocks);
  const parentOf = (child: string) =>
    [...blocks.values()].find(b => b.children.includes(child))?.id;
  let top = id;
  while (parentOf(top) && parentOf(top) !== note.id) top = parentOf(top)!;
  const index = note.children.indexOf(top);
  for (let i = index; i >= 0; i--) {
    const block = blocks.get(note.children[i]);
    if (isHeading(block)) return block!;
  }
  return undefined;
}

/** Blocks of `before` that are gone or changed in `after`, but for `except`. */
function changedBlocks(
  before: Map<string, Block>,
  after: Map<string, Block>,
  except: (block: Block) => boolean
) {
  const changed: string[] = [];
  for (const block of before.values()) {
    if (except(block) || block.flavour === 'notesgraph:note') continue;
    const now = after.get(block.id);
    if (!now) changed.push(`${block.id} (${block.text}) is gone`);
    else if (now.text !== block.text || now.flavour !== block.flavour) {
      changed.push(`${block.id}: ${block.text} → ${now.text}`);
    }
  }
  return changed;
}

function resultJson(result: { content: unknown[]; isError?: boolean }) {
  const text = (result.content[0] as { text?: string } | undefined)?.text ?? '';
  if (result.isError) throw new Error(`tool error: ${text}`);
  return JSON.parse(text);
}

async function appendStep(
  rng: Rng,
  tools: Awaited<ReturnType<typeof toolsOver>>,
  log: string[]
) {
  const before = readBlocks(tools.binary());
  const headings = [...before.values()]
    .filter(b => isHeading(b) && noteOf(before).children.includes(b.id))
    .map(b => b.text ?? '');
  let heading: string = rng.pick(HEADINGS);
  if (headings.length && rng.chance(0.6)) {
    heading = rng.pick(headings);
    // Named loosely, as agents do: other case, punctuation, no spaces.
    heading = rng.pick([
      heading,
      heading.toUpperCase(),
      `${heading}:`,
      heading.replaceAll(' ', '-'),
      heading.replaceAll(' ', ''),
    ]);
  }
  const lines = Array.from({ length: 1 + rng.below(3) }, () => line(rng));
  log.push(`append_to_section ${JSON.stringify({ heading, lines })}`);

  const { blockIds, added } = resultJson(
    await tools.call('append_to_section', { docId: DOC_ID, heading, lines })
  );

  const after = readBlocks(tools.binary());
  if (added !== lines.length || blockIds.length !== lines.length) {
    return `reported ${added} added and ${blockIds.length} ids for ${lines.length} lines`;
  }
  for (const [i, id] of (blockIds as string[]).entries()) {
    const block = after.get(id);
    if (block?.flavour !== 'notesgraph:list' || block.type !== 'todo') {
      return `${id} is not a to-do: ${JSON.stringify(block)}`;
    }
    if (block.checked) return `${id} was filed checked`;
    if (block.text !== filedText(lines[i])) {
      return `${id} reads ${JSON.stringify(block.text)}, not ${JSON.stringify(filedText(lines[i]))}`;
    }
    const section = sectionHeading(after, id);
    if (!section || headingKey(section.text ?? '') !== headingKey(heading)) {
      return `${id} went under ${JSON.stringify(section?.text)}, not ${JSON.stringify(heading)}`;
    }
  }
  const changed = changedBlocks(before, after, b =>
    (blockIds as string[]).includes(b.id)
  );
  return changed.length ? `other blocks changed: ${changed.join('; ')}` : null;
}

async function updateStep(
  rng: Rng,
  tools: Awaited<ReturnType<typeof toolsOver>>,
  log: string[]
) {
  const before = readBlocks(tools.binary());
  const editable = [...before.values()].filter(b => b.text !== null);
  const agent = rng.pick(['fuzz-a', 'fuzz-b']);

  if (!editable.length || rng.chance(0.15)) {
    // A block that is gone or has no text is refused, and nothing changes.
    const blockless = [...before.values()].filter(b => b.text === null);
    const blockId = rng.chance(0.5) || !blockless.length
      ? 'no-such-block'
      : rng.pick(blockless).id;
    log.push(`update_block ${JSON.stringify({ blockId })} (expect refusal)`);
    const start = tools.binary();
    const result = await tools.call('update_block', {
      docId: DOC_ID,
      blockId,
      text: 'never written',
      agent,
    });
    if (!result.isError) return `update_block of ${blockId} was not refused`;
    return tools.binary() === start ? null : 'a refused update changed the doc';
  }

  const target = rng.pick(editable);
  const text = rng.chance(0.2)
    ? `see https://x.test/${rng.below(100)} ${words(rng)}`
    : words(rng);
  log.push(`update_block ${JSON.stringify({ blockId: target.id, text, agent })}`);

  resultJson(
    await tools.call('update_block', {
      docId: DOC_ID,
      blockId: target.id,
      text,
      agent,
    })
  );

  const after = readBlocks(tools.binary());
  if (after.get(target.id)?.text !== text) {
    return `${target.id} reads ${JSON.stringify(after.get(target.id)?.text)}, not ${JSON.stringify(text)}`;
  }
  const last = after.get(noteOf(after).children.at(-1) ?? '');
  if (!last?.text?.startsWith(`Edited via MCP by ${agent} — `)) {
    return `the note does not end with ${agent}'s stamp: ${JSON.stringify(last?.text)}`;
  }
  const changed = changedBlocks(
    before,
    after,
    b => b.id === target.id || isStamp(b)
  );
  return changed.length ? `other blocks changed: ${changed.join('; ')}` : null;
}

async function runCase(seed: number) {
  const rng = generator(seed);
  const journal = rng.chance(0.4);
  const tools = await toolsOver(journal ? journalDoc(rng) : markdownDoc(rng));
  const log = [`start: ${journal ? 'journal layout' : 'markdown'}`];
  for (let step = 0; step < 2 + rng.below(7); step++) {
    let problem: string | null;
    try {
      problem = rng.chance(0.55)
        ? await appendStep(rng, tools, log)
        : await updateStep(rng, tools, log);
    } catch (error) {
      problem = `threw: ${error instanceof Error ? error.message : error}`;
    }
    const blocks = readBlocks(tools.binary());
    const tree = treeProblems(blocks);
    if (tree.length) problem = `${problem ?? ''} broken tree: ${tree.join('; ')}`;
    if (!problem) {
      try {
        parseYDocToMarkdown(Buffer.from(tools.binary()), DOC_ID, false);
      } catch (error) {
        problem = `the doc no longer reads as markdown: ${error}`;
      }
    }
    if (problem) {
      let markdown = '';
      try {
        markdown = parseYDocToMarkdown(Buffer.from(tools.binary()), DOC_ID, false)
          .markdown;
      } catch {}
      return `${problem}\n--- steps\n${log.join('\n')}\n--- doc\n${markdown}`;
    }
  }
  return null;
}

function envNumber(name: string) {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

test('append_to_section and update_block keep the doc whole and land where asked', async t => {
  const base = envNumber('NG_FUZZ_SEED') ?? DEFAULT_SEED;
  const cases = envNumber('NG_FUZZ_CASES') ?? DEFAULT_CASES;
  const failures: { seed: number; reason: string }[] = [];
  for (let i = 0; i < cases; i++) {
    const seed = (base + i) >>> 0;
    const reason = await runCase(seed);
    if (reason) failures.push({ seed, reason });
  }
  if (failures.length) {
    const [first] = failures;
    t.fail(
      `${failures.length} of ${cases} cases failed (seeds ${failures.map(f => f.seed).join(', ')}).\n` +
        `First, seed ${first.seed}; replay with NG_FUZZ_SEED=${first.seed} NG_FUZZ_CASES=1:\n${first.reason}`
    );
  } else {
    t.pass();
  }
});
