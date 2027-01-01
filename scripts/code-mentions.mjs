// Resolves the code a note mentions in backticks to the declaration or file it
// names, as links to GitHub for the link_code_mentions MCP tool.
//
//   wf notes read <docId> | node scripts/code-mentions.mjs
//   node scripts/code-mentions.mjs 'Uses `DocWriter/replaceText` and `text-edit.ts`.'
//   node scripts/code-mentions.mjs 'DocWriter/replaceText'
//
// Text without backticks is read as one mention per line. Prints JSON:
//   links     [{text, url}], to pass to link_code_mentions as they are
//   unlinked  [{text, why, candidates?}]: several declarations fit, none does,
//             or the word may not be code. None is guessed.
//
// Options: --root <dir>   the checkout to read (default: this one)
//          --cache <dir>  where code-graph.mjs keeps parsed files
//                         (default: ~/.cache/notesgraph-code-graph)
//
// Exit codes: 0 answered, 1 failed, 2 bad usage.
import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { buildIndex } from './lib/code-graph-index.mjs';
import { linkMentions, mentionsIn } from './lib/code-mentions.mjs';

const USAGE =
  "usage: node scripts/code-mentions.mjs [--root <dir>] [--cache <dir>] ['<markdown or names>']  (or the text on stdin)";

/** One row per line, so a long answer that is cut still reads. */
function print({ links, unlinked }) {
  const rows = list =>
    list.length
      ? `[\n${list.map(row => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]`
      : '[]';
  console.log(
    `{\n  "links": ${rows(links)},\n  "unlinked": ${rows(unlinked)}\n}`
  );
}

async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: { root: { type: 'string' }, cache: { type: 'string' } },
    });
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = args;
  const text =
    positionals[0] ?? (process.stdin.isTTY ? '' : readFileSync(0, 'utf8'));
  if (positionals.length > 1 || !text.trim()) {
    console.error(USAGE);
    return 2;
  }
  const mentions = text.includes('`')
    ? mentionsIn(text)
    : [...new Set(text.split('\n').map(line => line.trim()))].filter(Boolean);
  const root = realpathSync(
    values.root ?? fileURLToPath(new URL('..', import.meta.url))
  );
  const cache = resolve(
    values.cache ?? join(homedir(), '.cache', 'notesgraph-code-graph')
  );
  const { graph } = await buildIndex(root, cache);
  print(await linkMentions(graph, root, mentions));
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(
    error.code === 'MODULE_NOT_FOUND'
      ? '@vscode/tree-sitter-wasm is not installed: run `yarn install` in the main checkout (a worktree links to its node_modules), or the install_deps tool in an agent run.'
      : error
  );
  process.exitCode = 1;
}
