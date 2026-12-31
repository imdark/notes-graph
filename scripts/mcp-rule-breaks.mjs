#!/usr/bin/env node
// Counts how often agents break the rules that NotesGraph's MCP tools repeat
// in their replies, from Claude Code transcripts. Prints counts only.
//
//   node scripts/mcp-rule-breaks.mjs [--since YYYY-MM-DD] [--until YYYY-MM-DD] [dir]
//
// dir defaults to $CLAUDE_CONFIG_DIR/projects, or ~/.claude/projects.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { countBreaks, parseCalls } from './lib/mcp-rule-breaks.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { since: { type: 'string' }, until: { type: 'string' } },
});
const dir =
  positionals[0] ??
  join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');

const total = {};
let sessions = 0;
for (const file of readdirSync(dir, { recursive: true })) {
  if (!file.endsWith('.jsonl')) continue;
  // A transcript last written before --since holds nothing from after it.
  if (
    values.since &&
    statSync(join(dir, file)).mtime.toISOString() < values.since
  )
    continue;
  const calls = parseCalls(readFileSync(join(dir, file), 'utf8')).filter(
    ({ at }) =>
      (!values.since || at >= values.since) &&
      (!values.until || at < values.until)
  );
  if (!calls.length) continue;
  sessions++;
  for (const [key, n] of Object.entries(countBreaks(calls))) {
    total[key] = (total[key] ?? 0) + n;
  }
}
console.log(JSON.stringify({ sessions, ...total }, null, 2));
