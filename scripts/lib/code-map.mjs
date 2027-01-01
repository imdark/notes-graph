// Turns a code graph (Graphify's graph.json) into a code map
// (`notesgraph/codemap@1`). scripts/code-map.mjs is the command.

export const CODEMAP_SCHEMA = 'notesgraph/codemap@1';

const IMPORT_RELATIONS = new Set([
  'imports',
  'imports_from',
  're_exports',
  'dynamic_import',
  'includes',
]);

/** The longest code map NotesGraph is to accept, in characters. */
export const MAX_CHARS = 300_000;

// A community with fewer files than this, or a smaller share of its package,
// is not worth a box of its own: its files stay directly in the package's.
const MIN_GROUP_FILES = 3;
const MIN_GROUP_SHARE = 0.05;
const MAX_GROUPS = 12;

const KIND_BY_NAME = [
  ['test', /^(tests?|e2e|specs?|integration-test|__tests__)$/],
  ['script', /^(scripts?|tools?|bin|cli)$/],
  ['infra', /^(\.github|\.docker|docker|deploy|infra|terraform|helm)$/],
  ['config', /^(config|configs|settings)$/],
  ['data', /^(db|database|migrations|schema|data)$/],
  ['service', /^(server|backend|api|services?)$/],
  ['ui', /^(ui|web|frontend|mobile|components?|pages|android|ios|electron)$/],
  ['library', /^(common|shared|libs?|utils?|packages)$/],
];

export class CodeMapError extends Error {}

const inNodeModules = /(^|\/)node_modules\//;
const dirname = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const basename = path => path.slice(path.lastIndexOf('/') + 1);

function countBy(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/** The path as the repo knows it, or null for a node that is in no file. */
function repoPath(sourceFile, root) {
  if (typeof sourceFile !== 'string' || !sourceFile) return null;
  let path = sourceFile.replaceAll('\\', '/');
  const prefix = `${root.replaceAll('\\', '/').replace(/\/$/, '')}/`;
  if (root && path.startsWith(prefix)) path = path.slice(prefix.length);
  path = path.replace(/^(\.\/)+/, '');
  return path || null;
}

/** Each code file's most common community, and the communities' names. */
function readFiles(nodes, root) {
  const votes = new Map();
  const names = new Map();
  const fileOf = new Map();
  for (const node of nodes) {
    const path = repoPath(node.source_file, root);
    if (!path) continue;
    // Graphify files a library under a manifest that lists it. Importing the
    // library is not importing that manifest, so only its own node counts.
    const isData = /\.(json|toml|mod)$/.test(path);
    if (!isData || String(node.label).endsWith(basename(path))) {
      fileOf.set(node.id, path);
    }
    // Docs, papers and the comments Graphify lifts out of code are no files of
    // their own here.
    if (node.file_type !== 'code' || inNodeModules.test(path)) continue;
    if (!votes.has(path)) votes.set(path, []);
    if (node.community === null || node.community === undefined) continue;
    votes.get(path).push(node.community);
    const name = node.community_name;
    if (name && !/^Community \d+$/.test(name)) names.set(node.community, name);
  }
  const files = new Map();
  for (const [path, communities] of votes) {
    const [top] = [...countBy(communities)].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)
    );
    files.set(path, top?.[0]);
  }
  return { files, fileOf, names };
}

/**
 * Which file imports which, each pair once. The link's `source_file` says who
 * imports: its endpoints can be swapped (an undirected graph) or be another
 * file's node with a similar id.
 */
function readImports(links, files, fileOf, root) {
  const imports = new Map();
  let guesses = 0;
  for (const link of links) {
    if (!IMPORT_RELATIONS.has(link.relation)) continue;
    if (link.confidence && link.confidence !== 'EXTRACTED') {
      guesses++;
      continue;
    }
    const source = fileOf.get(link._src ?? link.source);
    const target = fileOf.get(link._tgt ?? link.target);
    const from = repoPath(link.source_file, root) ?? source;
    const to = target === from ? source : target;
    if (from === to || !files.has(from) || !files.has(to)) continue;
    if (!imports.has(from)) imports.set(from, new Set());
    imports.get(from).add(to);
  }
  return { imports, guesses };
}

/** The folder whose part a file belongs to; '' is the repo's own folder. */
function partDir(path, packageDirs) {
  for (let dir = dirname(path); dir; dir = dirname(dir)) {
    if (packageDirs.has(dir)) return dir;
  }
  return path.includes('/') ? path.slice(0, path.indexOf('/')) : '';
}

/**
 * The folders to draw: those with files of their own, and those that hold two
 * or more of them. A folder that only leads to one other is left out.
 */
function partTree(dirs) {
  const children = new Map();
  const all = new Set(dirs);
  for (const start of dirs) {
    for (let dir = start; dir; dir = dirname(dir)) {
      all.add(dir);
      const parent = dirname(dir);
      if (!parent) break;
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent).add(dir);
    }
  }
  const drawn = [...all].filter(
    dir => dirs.has(dir) || (children.get(dir)?.size ?? 0) > 1
  );
  const isDrawn = new Set(drawn);
  return drawn.sort().map(dir => {
    let parent = dir && dirname(dir);
    while (parent && !isDrawn.has(parent)) parent = dirname(parent);
    return { dir, parent: parent || undefined };
  });
}

function kindOf(dir) {
  for (const name of dir.toLowerCase().split('/').reverse()) {
    const match = KIND_BY_NAME.find(([, pattern]) => pattern.test(name));
    if (match) return match[0];
  }
  return 'feature';
}

/** The deepest folder that holds every one of the paths. */
function commonDir(paths) {
  let common = dirname(paths[0]);
  for (const path of paths) {
    while (common && !path.startsWith(`${common}/`)) common = dirname(common);
  }
  return common;
}

/** The communities of one part's files that get a box of their own. */
function groupsOf(dir, paths, files, names, degree) {
  const members = new Map();
  for (const path of paths) {
    const community = files.get(path);
    if (community === undefined) continue;
    if (!members.has(community)) members.set(community, []);
    members.get(community).push(path);
  }
  const least = Math.max(MIN_GROUP_FILES, paths.length * MIN_GROUP_SHARE);
  const groups = [...members]
    .filter(([, group]) => group.length >= least)
    .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_GROUPS);
  // One community is the part itself.
  if (groups.length < 2) return [];
  const used = new Set();
  return groups.map(([community, group]) => {
    const [hub] = [...group].sort(
      (a, b) =>
        (degree.get(b) ?? 0) - (degree.get(a) ?? 0) || (a < b ? -1 : 1)
    );
    const inside = path => (dir ? path.slice(dir.length + 1) : path);
    const label = [
      names.get(community),
      inside(commonDir(group)),
      // An index file says nothing by itself; its folder does.
      /^index\.\w+$/.test(basename(hub)) && inside(dirname(hub)),
      inside(hub),
    ].find(name => name && !used.has(name));
    used.add(label);
    return {
      community,
      label,
      paths: group,
      summary: `Files that import and call each other most, around ${basename(hub)}.`,
    };
  });
}

/**
 * A map that would be longer than `maxChars` is drawn with less detail: first
 * without its file list, then with only ever larger packages split into
 * communities.
 *
 * @param {object} graph graph.json, parsed
 * @param {object} repo what the graph doesn't hold
 * @param {string} repo.name
 * @param {string} [repo.summary]
 * @param {string} [repo.root] taken off absolute paths in the graph
 * @param {Map<string, {summary?: string}>} [repo.packages] by folder
 * @param {(path: string) => number | null} [repo.linesOf] null: no such file
 * @param {number} [repo.maxFiles] above this, parts carry sizes, not files
 * @param {number} [repo.maxChars]
 */
export function graphToCodeMap(graph, repo) {
  const nodes = graph?.nodes;
  const links = graph?.links ?? graph?.edges;
  if (!Array.isArray(nodes) || !Array.isArray(links)) {
    throw new CodeMapError(
      'This is not a code graph: it needs a "nodes" list and a "links" list.'
    );
  }
  const {
    root = '',
    packages = new Map(),
    maxFiles = 400,
    maxChars = MAX_CHARS,
  } = repo;
  const { files, fileOf, names } = readFiles(nodes, root);

  const lines = new Map();
  const missing = [];
  if (repo.linesOf) {
    for (const path of [...files.keys()]) {
      const count = repo.linesOf(path);
      if (count === null) {
        missing.push(path);
        files.delete(path);
      } else {
        lines.set(path, count);
      }
    }
  }
  if (!files.size) {
    throw new CodeMapError(
      missing.length
        ? `None of the graph's ${missing.length} code files is in the repo folder (the first is "${missing[0]}"). Pass the folder the graph was made from as --root.`
        : 'The graph has no code files.'
    );
  }

  const { imports, guesses } = readImports(links, files, fileOf, root);
  const degree = new Map();
  for (const [from, targets] of imports) {
    for (const to of targets) {
      degree.set(from, (degree.get(from) ?? 0) + 1);
      degree.set(to, (degree.get(to) ?? 0) + 1);
    }
  }

  const packageDirs = new Set(packages.keys());
  const byDir = new Map();
  for (const path of [...files.keys()].sort()) {
    const dir = partDir(path, packageDirs);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(path);
  }

  const draw = (listFiles, splitAbove) =>
    drawMap({
      repo,
      files,
      names,
      lines,
      imports,
      degree,
      packages,
      byDir,
      listFiles,
      splitAbove,
    });
  const largest = Math.max(...[...byDir.values()].map(paths => paths.length));
  let listFiles = files.size <= maxFiles;
  let splitAbove = 0;
  let map = draw(listFiles, splitAbove);
  while (formatCodeMap(map).length > maxChars) {
    if (listFiles) listFiles = false;
    else if (splitAbove < largest) splitAbove = splitAbove * 2 || 25;
    else break;
    map = draw(listFiles, splitAbove);
  }
  return {
    map,
    report: {
      files: files.size,
      imports: [...imports.values()].reduce((sum, to) => sum + to.size, 0),
      guesses,
      missing,
      listFiles,
      splitAbove,
    },
  };
}

/** The map at one level of detail. */
function drawMap(input) {
  const { repo, files, names, lines, imports, degree, packages } = input;
  const { byDir, listFiles, splitAbove } = input;
  // A link names a part id or a file path, so the two must not meet.
  const taken = new Set(['unassigned', ...files.keys()]);
  const newId = text => {
    const base = text.replaceAll('/', '.').replace(/[^\w.-]/g, '_') || 'root';
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return id;
  };

  const parts = [];
  const partOf = new Map();
  const idOf = new Map();
  const stats = paths =>
    listFiles || !paths.length
      ? undefined
      : {
          files: paths.length,
          loc: repo.linesOf
            ? paths.reduce((sum, path) => sum + lines.get(path), 0)
            : undefined,
        };
  for (const { dir, parent } of partTree(new Set(byDir.keys()))) {
    const id = newId(dir);
    idOf.set(dir, id);
    const paths = byDir.get(dir) ?? [];
    const groups =
      paths.length > splitAbove
        ? groupsOf(dir, paths, files, names, degree)
        : [];
    const grouped = new Set(groups.flatMap(group => group.paths));
    const own = paths.filter(path => !grouped.has(path));
    for (const path of own) partOf.set(path, id);
    const kind = dir ? kindOf(dir) : 'config';
    parts.push({
      id,
      parent: idOf.get(parent),
      label: dir ? dir.slice(parent ? parent.length + 1 : 0) : 'Top folder',
      kind,
      summary: packages.get(dir)?.summary,
      stats: stats(own),
    });
    for (const group of groups) {
      const groupId = newId(`${id}.c${group.community}`);
      for (const path of group.paths) partOf.set(path, groupId);
      parts.push({
        id: groupId,
        parent: id,
        label: group.label,
        kind,
        summary: group.summary,
        stats: stats(group.paths),
      });
    }
  }

  // Once per pair of ends: a link between files and one between their parts
  // would count the same import twice.
  const end = path => (listFiles ? path : partOf.get(path));
  const weights = new Map();
  for (const [from, targets] of imports) {
    for (const to of targets) {
      const key = `${end(from)}\n${end(to)}`;
      if (end(from) !== end(to)) weights.set(key, (weights.get(key) ?? 0) + 1);
    }
  }
  const mapLinks = [...weights].sort().map(([key, weight]) => {
    const [from, to] = key.split('\n');
    return {
      from,
      to,
      kind: 'import',
      weight: listFiles ? undefined : weight,
    };
  });

  return {
    $schema: CODEMAP_SCHEMA,
    project: { name: repo.name, summary: repo.summary },
    parts,
    files: listFiles
      ? [...files.keys()]
          .sort()
          .map(path => ({ path, part: partOf.get(path), loc: lines.get(path) }))
      : undefined,
    links: mapLinks,
  };
}

/** One line per part, file and link, so a map diffs line by line. */
export function formatCodeMap(map) {
  const entries = Object.entries(map).filter(
    ([, value]) => value !== undefined
  );
  const lines = entries.map(([key, value]) => {
    if (!Array.isArray(value) || !value.length) {
      return `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`;
    }
    const items = value.map(item => `    ${JSON.stringify(item)}`);
    return `  ${JSON.stringify(key)}: [\n${items.join(',\n')}\n  ]`;
  });
  return `{\n${lines.join(',\n')}\n}\n`;
}
