/**
 * Keeps a tool result small enough for an MCP client to take. Claude Code puts
 * an oversized result in a file and tells the agent it was too large; a cut
 * one gives the agent the start and says how to ask for less. After OpenWA's
 * MCP_MAX_RESULT_BYTES (src/modules/mcp/tool-result.ts, MIT).
 */
import type { WorkspaceMcpToolResult } from './provider';

/**
 * Measured on 1,140 results in Claude Code transcripts (2026-12-31): the
 * largest taken was 49,350 bytes and the smallest refused 75,560 characters.
 * Counted in bytes because text outside ASCII costs more tokens a character.
 */
export const DEFAULT_MAX_RESULT_BYTES = 50_000;
/** Below this the closing hint would crowd out the result. */
const MIN_RESULT_BYTES = 2_000;

/** The cap set by NOTESGRAPH_MCP_MAX_RESULT_BYTES, or the default. */
export function maxResultBytes(setting: string): number {
  const bytes = Number(setting);
  return Number.isInteger(bytes) && bytes >= MIN_RESULT_BYTES
    ? bytes
    : DEFAULT_MAX_RESULT_BYTES;
}

const byteLength = (text: string) => Buffer.byteLength(text, 'utf8');

/** The longest start of `text` within `maxBytes`, never half a character. */
export function cutAtBytes(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= maxBytes) return text;
  let end = Math.max(0, maxBytes);
  // 10xxxxxx is the inside of a character, so step back to where it starts.
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.toString('utf8', 0, end);
}

/** How to ask each reading tool for less. */
const NARROW: Record<string, string> = {
  read_document:
    'Read one part with read_section, or read the note in pages with offset, starting at 0.',
  read_section:
    'Name a sub-heading, or read the section in pages with offset, starting at 0.',
  doc_outline:
    'Read a part with read_section, or the note in pages with read_document and offset.',
  search: 'Pass a smaller maxItems or maxChars, or a more specific query.',
  semantic_search: 'Pass a docId or a more specific query.',
  keyword_search: 'Use a more specific query.',
  search_blocks:
    'Pass a smaller limit and page with cursor, or a docId to search one note.',
  list_blocks:
    'Pass a smaller limit and page with cursor, or filter by docId, tags, props or status.',
  list_documents: 'Pass a smaller limit and page with cursor.',
  get_backlinks:
    'This tool has no argument for less; use search with a query to find the notes you need.',
  get_links:
    'This tool has no argument for less; use read_section to find the links in one part of the note.',
  get_board:
    "This tool has no argument for less; use list_blocks with a board's tags or props.",
  get_neighbors: 'Pass a smaller depth, or direction "in" or "out".',
  shortest_path: 'Pass a smaller maxDepth.',
  query_graph: 'Pass a smaller tokenBudget or depth.',
  notes_health:
    'Pass a smaller stubChars for fewer stubs or a larger staleDays for fewer stale facts; the other lists have no argument for less.',
  read_comments:
    'Leave includeResolved out to get open comments only; there is no other argument for less.',
  read_canvas: 'Pass a smaller region.',
  capture_canvas: 'Pass a smaller region.',
  list_agent_runs: 'Pass fewer days, or a status or search.',
  read_url: 'Pass fewer urls in one call, or a smaller maxCharacters.',
  slack_search: 'Pass a smaller limit or a more specific query.',
  list_plugins: 'Pass an id for one plugin; its code has no argument for less.',
};

/**
 * What the cut result ends with. A tool that isn't listed above may have
 * changed something, so its hint must not invite the same call again.
 */
function hintFor(tool: string, shown: number, total: number, failed: boolean) {
  const cut = `[Result cut: the first ${shown} of ${total} bytes are shown.`;
  const narrow = NARROW[tool];
  if (narrow) return `${cut} ${narrow}]`;
  return failed
    ? `${cut} The rest of the error is left out.]`
    : `${cut} The call itself was carried out: don't repeat it to see the rest.]`;
}

/** An envelope's explanation, also inside JSON, where quotes are escaped. */
const HEADER_RE = /Each <(untrusted_[a-z]+) nonce=\\?"([0-9a-f]+)\\?"> … /g;
/** A result explains at most two envelopes: read_comments has two. */
const MAX_ENVELOPES = 2;

/**
 * The closing tag of the envelope the cut left open, or ''. A result explains
 * its envelopes before any text in them, so the first explanations are the
 * server's own and one forged in a note is not looked at.
 */
function missingClose(text: string): string {
  return [...text.matchAll(HEADER_RE)]
    .slice(0, MAX_ENVELOPES)
    .map(([, name, nonce]) => {
      const count = (start: string) =>
        text.split(new RegExp(`${start}${name} nonce=\\\\?"${nonce}\\\\?">`))
          .length;
      return count('<') > count('</') ? `\n</${name} nonce="${nonce}">` : '';
    })
    .join('');
}

/** Room kept for closing tags cut off with the text. */
const CLOSE_BYTES = 60 * MAX_ENVELOPES;

/**
 * `result` with its text cut to `maxBytes` in all, the hint included. Images
 * are left alone and not counted.
 */
export function capResult(
  tool: string,
  result: WorkspaceMcpToolResult,
  maxBytes: number
): WorkspaceMcpToolResult {
  const total = result.content.reduce(
    (sum, item) => sum + (item.type === 'text' ? byteLength(item.text) : 0),
    0
  );
  if (total <= maxBytes) return result;

  const failed = result.isError === true;
  let left = maxBytes - byteLength(hintFor(tool, total, total, failed));
  left -= CLOSE_BYTES;
  const content: WorkspaceMcpToolResult['content'] = [];
  let shown = 0;
  let lastText = -1;
  let full = false;
  for (const item of result.content) {
    if (item.type !== 'text') {
      content.push(item);
      continue;
    }
    if (full) continue;
    const text = cutAtBytes(item.text, left);
    full = text.length < item.text.length;
    if (!text) continue;
    left -= byteLength(text);
    shown += byteLength(text);
    lastText = content.push({ type: 'text', text }) - 1;
  }
  const last = content[lastText];
  if (last?.type === 'text') {
    const kept = content.map(item => (item.type === 'text' ? item.text : ''));
    content[lastText] = {
      type: 'text',
      text: last.text + missingClose(kept.join('\n')),
    };
  }
  content.push({ type: 'text', text: hintFor(tool, shown, total, failed) });
  return { ...result, content };
}

/** A comment naming the block below it, left alone at the end of a page. */
const TRAILING_BLOCK_COMMENT_RE = /(^|\n)<!-- block_id=[^\n]*-->\n$/;

/**
 * The part of `markdown` that starts at character `offset` and fits in
 * `maxBytes`, ending after a whole line when one ends in its second half.
 */
export function pageOf(
  markdown: string,
  offset: number,
  maxBytes: number
): string {
  const rest = markdown.slice(offset);
  const page = cutAtBytes(rest, maxBytes);
  if (page.length === rest.length) return page;
  const lineEnd = page.lastIndexOf('\n') + 1;
  if (lineEnd * 2 < page.length) return page;
  const lines = page.slice(0, lineEnd);
  return lines.replace(TRAILING_BLOCK_COMMENT_RE, '$1') || lines;
}
