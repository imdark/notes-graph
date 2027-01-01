// The words scripts/affected.mjs answers in.

// Two lists of these fit the 20,000 characters an agent's tool call returns.
const MAX_TEXT_FILES = 40;
const MAX_TRAILS = 5;
const MAX_ROWS = 20;
const MAX_NAMES = 6;
const MAX_USERS = 5;
const MAX_LISTED = 50;

/** How the PR comment finds itself again. */
export const MARKER = '<!-- notesgraph:affected -->';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const files = n => count(n, 'file');
const more = (list, max) =>
  list.length > max ? list.length - max : undefined;

function byPackage(affected) {
  const packages = new Map();
  for (const file of affected) {
    if (!packages.has(file.package)) packages.set(file.package, []);
    packages.get(file.package).push(file);
  }
  return [...packages].sort((a, b) => b[1].length - a[1].length);
}

const within = depth =>
  depth === 'all' ? 'at any distance' : `within ${count(depth, 'step')}`;

const limits =
  'Follows TypeScript and JavaScript imports only: a use through GraphQL, HTTP, a string key or a native addon is not listed.';

export function reportText({ depth, changed, affected, ignored }) {
  const lines = [];
  if (!affected.length) {
    lines.push(
      `No other file uses what changed in ${files(changed.length)} (${within(depth)}).`
    );
  } else {
    const first = affected.filter(file => file.steps === 1).length;
    lines.push(
      `${files(affected.length)} affected ${within(depth)}, ${first} of them directly, by changes in ${files(changed.length)}.`
    );
    const sources = affected.filter(file => !file.test);
    const tests = affected.filter(file => file.test);
    const list = (title, group) => {
      if (!group.length) return;
      lines.push('', `${title} (${group.length}):`);
      for (const { path, steps, from, name } of group.slice(0, MAX_TEXT_FILES)) {
        // With one changed file, step 1 can only mean that one.
        const why =
          steps > 1 || changed.length > 1
            ? `  uses ${name ? `${from}#${name}` : from}`
            : '';
        lines.push(`  ${steps}  ${path}${why}`);
      }
      const rest = more(group, MAX_TEXT_FILES);
      if (rest) lines.push(`  and ${rest} more (--json lists all)`);
    };
    list('Code, with the steps to the change', sources);
    list('Tests to run', tests);
    lines.push('', 'Packages:');
    for (const [name, group] of byPackage(affected)) {
      lines.push(`  ${name}: ${files(group.length)}`);
    }
  }
  if (ignored.length) {
    lines.push('', `Changed, but not code it can follow (${ignored.length}):`);
    for (const path of ignored.slice(0, MAX_ROWS)) lines.push(`  ${path}`);
    const rest = more(ignored, MAX_ROWS);
    if (rest) lines.push(`  and ${rest} more`);
  }
  lines.push('', limits);
  return lines.join('\n');
}

const code = text => `\`${text.replaceAll('`', '').replaceAll('|', '\\|')}\``;

const listed = (items, max) => {
  const rest = more(items, max);
  return items.slice(0, max).map(code).join(', ') + (rest ? ` and ${rest} more` : '');
};

/** The PR report; empty when the change reaches no file outside it. */
export function reportMarkdown({ depth, changed, affected, ignored }) {
  if (!affected.length) return '';
  const outside = new Set(affected.map(file => file.path));
  const direct = affected.filter(file => file.steps === 1).length;
  const tests = affected.filter(file => file.test);
  const packages = byPackage(affected);
  const lines = [
    MARKER,
    '### What this PR affects',
    '',
    `${files(direct)} outside this PR ${direct === 1 ? 'uses' : 'use'} what it changes, and ${files(affected.length)} ${within(depth)}, in ${count(packages.length, 'package')}.`,
  ];

  const rows = changed
    .map(({ path, uses }) => {
      const users = new Set(
        uses.flatMap(use => use.users.filter(user => outside.has(user)))
      );
      const names = uses
        .filter(use => use.users.some(user => outside.has(user)))
        .map(use => use.name)
        .filter(Boolean);
      return { path, names, users: [...users].sort() };
    })
    .filter(row => row.users.length)
    .sort((a, b) => b.users.length - a.users.length);
  if (rows.length) {
    lines.push('', '| Changed here | Used outside this PR by |', '| --- | --- |');
    for (const { path, names, users } of rows.slice(0, MAX_ROWS)) {
      const what = names.length ? `<br>${listed(names, MAX_NAMES)}` : '';
      lines.push(`| ${code(path)}${what} | ${listed(users, MAX_USERS)} |`);
    }
    const rest = more(rows, MAX_ROWS);
    if (rest) lines.push('', `And ${rest} more changed files with users.`);
  }

  const details = (title, items) => {
    if (!items.length) return;
    lines.push('', `<details><summary>${title}</summary>`, '');
    for (const item of items.slice(0, MAX_LISTED)) lines.push(`- ${item}`);
    const rest = more(items, MAX_LISTED);
    if (rest) lines.push(`- and ${rest} more`);
    lines.push('', '</details>');
  };
  details(
    `Tests that reach the change (${tests.length})`,
    tests.map(file => code(file.path))
  );
  details(
    `Packages (${packages.length})`,
    packages.map(([name, group]) => `${code(name)}: ${files(group.length)}`)
  );
  details(
    `Changed files it can't follow (${ignored.length})`,
    ignored.map(code)
  );
  lines.push(
    '',
    `<sub>${limits} Run it yourself: <code>node scripts/affected.mjs</code></sub>`,
    ''
  );
  return lines.join('\n');
}

export function piecesText({ pieces, shared, uses, groups }, depth) {
  const lines = [];
  const limit = depth === Infinity ? 'all' : depth;
  if (groups.length === pieces.length) {
    lines.push(
      `These ${pieces.length} pieces can be done at the same time: none changes another's files or uses what they export (${within(limit)}).`
    );
  } else {
    lines.push('Not all of these pieces are independent.');
    for (const { pieces: [a, b], files: both } of shared) {
      lines.push('', `${a} and ${b} both change:`);
      for (const path of both.slice(0, MAX_ROWS)) lines.push(`  ${path}`);
      const rest = more(both, MAX_ROWS);
      if (rest) lines.push(`  and ${rest} more`);
    }
    for (const { piece, of, trails } of uses) {
      lines.push('', `${piece} uses what ${of} changes:`);
      for (const trail of trails.slice(0, MAX_TRAILS)) {
        lines.push(`  ${trail.join(' <- ')}`);
      }
      const rest = more(trails, MAX_TRAILS);
      if (rest) lines.push(`  and ${rest} more files`);
    }
    lines.push(
      '',
      'Pieces that share files are one piece. A piece that uses another is safe beside it only if the names it uses keep their shape; otherwise join them, or do the used one first.',
      groups.length === 1
        ? 'All of them are linked: no piece stands apart from the rest.'
        : `Groups that can run at the same time: ${groups.map(group => group.join(' + ')).join(' | ')}`
    );
  }
  const fresh = pieces.flatMap(piece => piece.fresh);
  if (fresh.length) {
    lines.push('', `Not there yet, so nothing uses them: ${fresh.join(', ')}`);
  }
  lines.push('', limits);
  return lines.join('\n');
}
