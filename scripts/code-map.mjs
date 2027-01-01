// A code map (`notesgraph/codemap@1`) of a repo, made from its code graph.
//
//   graphify extract . --code-only        (writes graphify-out/graph.json)
//   node scripts/code-map.mjs graphify-out/graph.json > map.json
//
// Graphify (https://github.com/Graphify-Labs/graphify) reads the code; this
// only converts what it wrote, so any language it reads is covered.
//
// - Parts are the repo's packages (a folder with a package.json, Cargo.toml,
//   pyproject.toml, go.mod, build.gradle or Package.swift), or its top folders
//   where there is no package. A package whose files fall into several of the
//   graph's communities gets one part inside it per community.
// - Links are imports the graph read in the code. Ones it guessed are left out.
//   A name imported through another file's re-export links to the file that
//   defines it as well.
// - Above --max-files the map has no file list: each part carries the number
//   of files and lines it holds itself (not those of the parts inside it), and
//   links join parts, with `weight` counting the file pairs behind them.
// - A map over 300,000 characters, the most NotesGraph is to accept, is made
//   again with less detail until it fits: first without the file list, then
//   splitting only the larger packages by community.
//
// Options: --root <dir>     the folder the graph was made from (default: here)
//          --name <name>    the project's name (default: its package.json's)
//          --max-files <n>  list files up to this many (default 400)
//
// The map goes to stdout, and what was left out to stderr. Exit codes: 0 made,
// 1 failed, 2 bad usage.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  CodeMapError,
  formatCodeMap,
  graphToCodeMap,
  MAX_CHARS,
} from './lib/code-map.mjs';

const USAGE =
  'usage: node scripts/code-map.mjs <graph.json> [--root <dir>] [--name <name>] [--max-files <n>]';
const MANIFESTS = [
  'package.json',
  'Cargo.toml',
  'pyproject.toml',
  'go.mod',
  'build.gradle',
  'build.gradle.kts',
  'Package.swift',
];

class UsageError extends Error {}

function readArgs() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        root: { type: 'string', default: '.' },
        name: { type: 'string' },
        'max-files': { type: 'string', default: '400' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (error) {
    throw new UsageError(error.message);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  if (positionals.length !== 1) throw new UsageError('Name one graph.json.');
  if (!/^\d+$/.test(values['max-files'])) {
    throw new UsageError('--max-files takes a whole number.');
  }
  return {
    graphFile: positionals[0],
    root: resolve(values.root),
    name: values.name,
    maxFiles: Number(values['max-files']),
  };
}

function readJson(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new CodeMapError(`Can't read ${file}: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CodeMapError(`${file} isn't valid JSON: ${error.message}`);
  }
}

/** The name and description in a folder's package.json, if it has a good one. */
function readPackage(dir) {
  try {
    const { name, description } = JSON.parse(
      readFileSync(join(dir, 'package.json'), 'utf8')
    );
    return { name, summary: description || undefined };
  } catch {
    return {};
  }
}

/** The packages among the folders above the graph's files. */
function findPackages(graph, root) {
  const packages = new Map();
  const seen = new Set(['.', '/']);
  for (const node of Array.isArray(graph?.nodes) ? graph.nodes : []) {
    if (typeof node.source_file !== 'string') continue;
    let path = node.source_file.replaceAll('\\', '/');
    if (path.startsWith(`${root}/`)) path = path.slice(root.length + 1);
    for (let dir = dirname(path); !seen.has(dir); dir = dirname(dir)) {
      seen.add(dir);
      if (MANIFESTS.some(name => existsSync(join(root, dir, name)))) {
        packages.set(dir.replace(/^\.\//, ''), readPackage(join(root, dir)));
      }
    }
  }
  return packages;
}

function linesOf(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  return text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0;
}

function headCommit(root) {
  try {
    return execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return undefined;
  }
}

function main() {
  const { graphFile, root, name, maxFiles } = readArgs();
  const graph = readJson(graphFile);
  const own = readPackage(root);
  const { map, report } = graphToCodeMap(graph, {
    name: name ?? own.name ?? basename(root),
    summary: own.summary,
    root,
    packages: findPackages(graph, root),
    linesOf: path => linesOf(join(root, path)),
    maxFiles,
  });
  const text = formatCodeMap(map);
  process.stdout.write(text);

  const note = message => console.error(`code-map: ${message}`);
  note(
    `${report.files} files, ${report.imports} imports between them, ${map.parts.length} parts, ${text.length} characters.`
  );
  if (!report.listFiles) {
    note(
      report.files > maxFiles
        ? `More than ${maxFiles} files, so the map gives each part's size and no file list (--max-files raises the limit).`
        : `With its file list the map would be over ${MAX_CHARS} characters, so it gives each part's size instead.`
    );
  }
  if (report.splitAbove) {
    note(
      `To stay under ${MAX_CHARS} characters, only packages of more than ${report.splitAbove} files are split by community.`
    );
  }
  if (text.length > MAX_CHARS) {
    note(`The map is still over ${MAX_CHARS} characters, too long for a note.`);
  }
  if (report.missing.length) {
    note(
      `Left out ${report.missing.length} files that are not in ${root}, such as ${report.missing[0]}.`
    );
  }
  if (report.guesses) {
    note(`Left out ${report.guesses} imports the graph only guessed.`);
  }
  const built = graph.built_at_commit;
  const head = built && headCommit(root);
  if (head && head !== built) {
    note(
      `The graph was made at ${built.slice(0, 8)} and ${root} is at ${head.slice(0, 8)}: run graphify again for an up-to-date map.`
    );
  }
}

try {
  main();
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`code-map: ${error.message}\n${USAGE}`);
    process.exitCode = 2;
  } else {
    console.error(
      `code-map: ${error instanceof CodeMapError ? error.message : error.stack}`
    );
    process.exitCode = 1;
  }
}
