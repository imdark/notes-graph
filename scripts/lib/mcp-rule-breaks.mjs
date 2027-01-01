const PREFIX = 'mcp__notesgraph__';

// The tools that write into an existing note, named by docId.
const WRITES = [
  'update_document',
  'update_block',
  'replace_text',
  'link_code_mentions',
  'update_task',
  'append_to_section',
  'comment_on_text',
];

const resultText = content =>
  typeof content === 'string'
    ? content
    : (content ?? []).map(part => part.text ?? '').join('\n');

/** The NotesGraph calls of one transcript, in order, each with its answer. */
export function parseCalls(jsonl) {
  if (!jsonl.includes(PREFIX)) return [];
  const calls = new Map();
  for (const line of jsonl.split('\n')) {
    if (!line.includes('tool_use')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const content = entry.message?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part.type === 'tool_use' && part.name?.startsWith(PREFIX)) {
        if (calls.has(part.id)) continue;
        calls.set(part.id, {
          name: part.name.slice(PREFIX.length),
          input: part.input ?? {},
          at: entry.timestamp ?? '',
        });
      } else if (part.type === 'tool_result' && calls.has(part.tool_use_id)) {
        const call = calls.get(part.tool_use_id);
        call.ok = !part.is_error;
        call.answer = resultText(part.content);
      }
    }
  }
  return [...calls.values()];
}

/** What a write asks for, without who asks or which revision it read. */
function editOf({ name, input }) {
  const { agent: _agent, baseRevision: _base, ...edit } = input;
  return JSON.stringify([name, Object.entries(edit).sort()]);
}

/**
 * How often one session's calls broke each rule. A write counts as sent again
 * when it repeats the last successful write to that note. A read counts as
 * repeated when the session already read the whole note, split by whether it
 * wrote to the note since, and with what.
 */
export function countBreaks(calls) {
  const n = {
    writes: 0,
    updateDocument: 0,
    updateDocumentNoBaseRevision: 0,
    readDocument: 0,
    rereadUnchanged: 0,
    rereadAfterUpdateDocument: 0,
    rereadAfterOtherWrite: 0,
  };
  for (const name of WRITES) n[`resent:${name}`] = 0;
  const lastWrite = new Map();
  const sinceRead = new Map();
  for (const call of calls) {
    const { name, input, ok } = call;
    const { docId } = input;
    if (name === 'read_document') {
      n.readDocument++;
      const wrote = sinceRead.get(docId);
      if (wrote === 'nothing') n.rereadUnchanged++;
      if (wrote === 'update_document') n.rereadAfterUpdateDocument++;
      if (wrote === 'other') n.rereadAfterOtherWrite++;
      if (ok) sinceRead.set(docId, 'nothing');
      continue;
    }
    if (!WRITES.includes(name)) continue;
    n.writes++;
    const edit = editOf(call);
    if (lastWrite.get(docId) === edit) n[`resent:${name}`]++;
    if (name === 'update_document') {
      n.updateDocument++;
      if (input.baseRevision === undefined) n.updateDocumentNoBaseRevision++;
    }
    if (!ok) continue;
    lastWrite.set(docId, edit);
    if (name === 'update_document') sinceRead.set(docId, name);
    else if (sinceRead.get(docId) === 'nothing') sinceRead.set(docId, 'other');
  }
  return n;
}
