import * as Y from 'yjs';

/** What an edit did to a doc's blocks, by block id. */
export interface BlockEffect {
  added: string[];
  removed: string[];
  changed: string[];
}

/** The "Edited via MCP by …" line every MCP write refreshes. */
const STAMP = /^Edited via MCP by /;

function blocksOf(doc: Y.Doc) {
  return doc.getMap<Y.Map<unknown>>('blocks');
}

function isStamp(block: Y.Map<unknown>) {
  const text = block.get('prop:text');
  return text instanceof Y.Text && STAMP.test(text.toString());
}

/** A block's own content (its formatting included), without its children. */
function contentOf(block: Y.Map<unknown>): string {
  const entries: [string, unknown][] = [];
  block.forEach((value, key) => {
    if (key === 'sys:children') return;
    entries.push([
      key,
      value instanceof Y.Text
        ? value.toDelta()
        : value instanceof Y.AbstractType
          ? value.toJSON()
          : value,
    ]);
  });
  entries.sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}

function childrenOf(block: Y.Map<unknown>): string[] {
  const children = block.get('sys:children');
  return children instanceof Y.Array ? (children.toArray() as string[]) : [];
}

/**
 * The blocks added, removed and changed from `before` to `after`. A block
 * counts as changed when its own content changed or the blocks it holds
 * moved; one that only gained or lost children doesn't, as those children
 * are counted themselves. The attribution stamp is left out: every write
 * refreshes it, so it says nothing about the edit.
 */
export function blockEffect(before: Y.Doc, after: Y.Doc): BlockEffect {
  const old = blocksOf(before);
  const now = blocksOf(after);
  const effect: BlockEffect = { added: [], removed: [], changed: [] };
  const stamps = new Set<string>();
  old.forEach((block, id) => isStamp(block) && stamps.add(id));
  now.forEach((block, id) => isStamp(block) && stamps.add(id));

  now.forEach((block, id) => {
    if (stamps.has(id)) return;
    const was = old.get(id);
    if (!was) {
      effect.added.push(id);
      return;
    }
    const kept = (ids: string[]) =>
      ids.filter(
        child => old.has(child) && now.has(child) && !stamps.has(child)
      );
    if (
      contentOf(was) !== contentOf(block) ||
      kept(childrenOf(was)).join() !== kept(childrenOf(block)).join()
    ) {
      effect.changed.push(id);
    }
  });
  old.forEach((_, id) => {
    if (!stamps.has(id) && !now.has(id)) effect.removed.push(id);
  });
  return effect;
}

/** A doc from its binary with `updates` applied on top. */
export function docOf(binary: Uint8Array, ...updates: Uint8Array[]): Y.Doc {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  for (const update of updates) Y.applyUpdate(doc, update);
  return doc;
}

/** What applying `update` to the doc in `binary` would do to its blocks. */
export function effectOf(binary: Uint8Array, update: Uint8Array) {
  return blockEffect(docOf(binary), docOf(binary, update));
}

/** "2 added, 1 changed", or "no change". */
export function describeEffect({ added, removed, changed }: BlockEffect) {
  const parts = [
    added.length && `${added.length} added`,
    removed.length && `${removed.length} removed`,
    changed.length && `${changed.length} changed`,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'no change';
}

export function isNoChange({ added, removed, changed }: BlockEffect) {
  return !added.length && !removed.length && !changed.length;
}
