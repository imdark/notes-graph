/**
 * Markdown from an article's HTML as Readability leaves it: headings,
 * paragraphs, lists, quotes, code, tables, links and images. Not a general
 * converter; anything else comes out as its text.
 */

// The part of the DOM read here; linkedom's own types are loose.
export interface MdNode {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: Iterable<MdNode>;
  getAttribute?(name: string): string | null;
}

export interface MarkdownOptions {
  /** Links and image addresses are resolved against this. */
  baseUrl: string;
  /** Leave images out. */
  images?: boolean;
}

interface Context extends MarkdownOptions {
  /** Inside a list item, cell, heading or link, an image has no place. */
  inline?: boolean;
}

const TEXT = 3;
const ELEMENT = 1;

const BLOCKS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'BODY',
  'DD',
  'DETAILS',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SUMMARY',
  'TABLE',
  'UL',
]);
const SKIPPED = new Set([
  'BUTTON',
  'HEAD',
  'IFRAME',
  'INPUT',
  'NOSCRIPT',
  'SCRIPT',
  'STYLE',
  'SVG',
  'TEMPLATE',
]);

const nameOf = (node: MdNode) => node.nodeName.toUpperCase();
const childrenOf = (node: MdNode) => Array.from(node.childNodes);
const attr = (node: MdNode, name: string) => node.getAttribute?.(name) ?? '';

function resolveUrl(value: string, base: string): string | null {
  if (!value.trim()) return null;
  try {
    const url = new URL(value.trim(), base);
    if (!/^(https?|mailto):$/.test(url.protocol)) return null;
    // Bare parentheses would end the markdown link early.
    return url.href.replace(/\(/g, '%28').replace(/\)/g, '%29');
  } catch {
    return null;
  }
}

/** Characters that would turn plain text into markup. */
const escapeText = (text: string) => text.replace(/([\\`*[\]<])/g, '\\$1');

/** A line of text that reads as a heading, list or quote mark, escaped. */
const escapeLineStart = (line: string) =>
  line
    .replace(/^(\s*)(#{1,6}\s|[-+]\s|>|---)/, '$1\\$2')
    .replace(/^(\s*\d+)([.)]\s)/, '$1\\$2');

/** Wraps text in a mark, keeping the spaces round it outside. */
function wrap(text: string, mark: string): string {
  const [, before, body, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
  return body ? `${before}${mark}${body}${mark}${after}` : text;
}

function codeSpan(text: string): string {
  const code = text.replace(/\s+/g, ' ').trim();
  if (!code) return '';
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map(r => r.length));
  const fence = '`'.repeat(longest + 1);
  const pad = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${code}${pad}${fence}`;
}

function image(node: MdNode, ctx: Context): string {
  if (!ctx.images || ctx.inline) return '';
  const src =
    resolveUrl(attr(node, 'src'), ctx.baseUrl) ??
    resolveUrl(attr(node, 'data-src'), ctx.baseUrl);
  if (!src) return '';
  const alt = attr(node, 'alt').replace(/\s+/g, ' ').trim();
  // On its own line, as the note's image block is.
  return `\n\n![${escapeText(alt)}](${src})\n\n`;
}

const inlineAll = (node: MdNode, ctx: Context): string =>
  childrenOf(node)
    .map(child => inline(child, ctx))
    .join('');

function inline(node: MdNode, ctx: Context): string {
  if (node.nodeType === TEXT) {
    return escapeText((node.textContent ?? '').replace(/\s+/g, ' '));
  }
  if (node.nodeType !== ELEMENT) return '';
  const name = nameOf(node);
  if (SKIPPED.has(name)) return '';
  switch (name) {
    case 'BR':
      return '\n';
    case 'IMG':
      return image(node, ctx);
    case 'CODE':
    case 'KBD':
    case 'SAMP':
      return codeSpan(node.textContent ?? '');
    case 'B':
    case 'STRONG':
      return wrap(inlineAll(node, ctx), '**');
    case 'I':
    case 'EM':
      return wrap(inlineAll(node, ctx), '*');
    case 'S':
    case 'DEL':
      return wrap(inlineAll(node, ctx), '~~');
    case 'A': {
      const label = inlineAll(node, { ...ctx, inline: true })
        .replace(/\s+/g, ' ')
        .trim();
      // A linked picture is the picture.
      if (!label) return inlineAll(node, ctx);
      const raw = attr(node, 'href');
      const href = raw.startsWith('#') ? null : resolveUrl(raw, ctx.baseUrl);
      return href ? `[${label}](${href})` : label;
    }
    default: {
      const inner = inlineAll(node, ctx);
      // A block inside a cell or a link still parts its words.
      return BLOCKS.has(name) ? ` ${inner} ` : inner;
    }
  }
}

/** Runs of inline content as a paragraph: tidy spacing, marks escaped. */
function paragraph(text: string): string {
  return text
    .split('\n')
    .map(line => line.replace(/ {2,}/g, ' ').trim())
    .map(line => (line.startsWith('![') ? line : escapeLineStart(line)))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const oneLine = (node: MdNode, ctx: Context) =>
  inlineAll(node, { ...ctx, inline: true })
    .replace(/\s+/g, ' ')
    .trim();

function codeBlock(node: MdNode): string {
  const code = (node.textContent ?? '').replace(/^\n+|\s+$/g, '');
  if (!code) return '';
  const inner = childrenOf(node).find(child => nameOf(child) === 'CODE');
  const language =
    /\blang(?:uage)?-([\w+#-]+)/.exec(
      `${attr(node, 'class')} ${inner ? attr(inner, 'class') : ''}`
    )?.[1] ?? '';
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map(r => r.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${code}\n${fence}`;
}

function list(node: MdNode, ctx: Context): string {
  const ordered = nameOf(node) === 'OL';
  let number = Number(attr(node, 'start')) || 1;
  const items: string[] = [];
  for (const item of childrenOf(node)) {
    if (item.nodeType !== ELEMENT) continue;
    const name = nameOf(item);
    // A list put straight inside a list, not in an item.
    const body =
      name === 'UL' || name === 'OL'
        ? list(item, ctx)
        : blocks(item, { ...ctx, inline: true }).join('\n');
    if (!body) continue;
    const mark = ordered ? `${number++}. ` : '- ';
    items.push(mark + body.replace(/\n/g, `\n${' '.repeat(mark.length)}`));
  }
  return items.join('\n');
}

function rowsOf(node: MdNode): MdNode[] {
  return childrenOf(node).flatMap(child => {
    const name = nameOf(child);
    if (name === 'TR') return [child];
    return ['THEAD', 'TBODY', 'TFOOT'].includes(name) ? rowsOf(child) : [];
  });
}

/**
 * A pipe inside a table cell. Text comes with its backslashes doubled, code
 * doesn't, and an odd one before the pipe would take the escape for itself.
 */
const escapePipes = (text: string) =>
  text.replace(
    /(\\*)\|/g,
    (_, before: string) => `${before}${before.length % 2 ? '\\' : ''}\\|`
  );

function table(node: MdNode, ctx: Context): string[] {
  const rows = rowsOf(node).map(row =>
    childrenOf(row).filter(cell => /^T[DH]$/.test(nameOf(cell)))
  );
  const width = Math.max(0, ...rows.map(row => row.length));
  // One column is layout, not data.
  if (width < 2) return rows.flat().flatMap(cell => blocks(cell, ctx));
  const line = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  const text = rows.map(row =>
    row.map(cell => escapePipes(oneLine(cell, ctx)))
  );
  return [
    [
      line(text[0]),
      line(Array.from({ length: width }, () => '---')),
      ...text.slice(1).map(line),
    ].join('\n'),
  ];
}

function block(node: MdNode, ctx: Context): string[] {
  const name = nameOf(node);
  const heading = /^H([1-6])$/.exec(name);
  if (heading) {
    const text = oneLine(node, ctx);
    return text ? [`${'#'.repeat(Number(heading[1]))} ${text}`] : [];
  }
  switch (name) {
    case 'HR':
      return ['---'];
    case 'PRE':
      return [codeBlock(node)];
    case 'UL':
    case 'OL':
      return [list(node, ctx)];
    case 'TABLE':
      return table(node, ctx);
    case 'BLOCKQUOTE': {
      const quoted = blocks(node, ctx).join('\n\n');
      return quoted ? [quoted.replace(/^/gm, '> ').replace(/ +$/gm, '')] : [];
    }
    default:
      return blocks(node, ctx);
  }
}

/** Whether an inline element has block content, as `<a><div>` or `<span><p>`. */
const holdsBlocks = (node: MdNode): boolean =>
  childrenOf(node).some(
    child =>
      child.nodeType === ELEMENT &&
      (BLOCKS.has(nameOf(child)) || holdsBlocks(child))
  );

/** A node's content as blocks, its loose text gathered into paragraphs. */
function blocks(node: MdNode, ctx: Context): string[] {
  const out: string[] = [];
  let run = '';
  const flush = () => {
    const text = paragraph(run);
    if (text) out.push(text);
    run = '';
  };
  for (const child of childrenOf(node)) {
    const name = nameOf(child);
    if (child.nodeType === ELEMENT && !SKIPPED.has(name)) {
      if (BLOCKS.has(name)) {
        flush();
        out.push(...block(child, ctx).filter(Boolean));
        continue;
      }
      if (name !== 'A' && holdsBlocks(child)) {
        flush();
        out.push(...blocks(child, ctx));
        continue;
      }
    }
    run += inline(child, ctx);
  }
  flush();
  return out;
}

export function nodeToMarkdown(node: MdNode, options: MarkdownOptions): string {
  return blocks(node, options).join('\n\n');
}
