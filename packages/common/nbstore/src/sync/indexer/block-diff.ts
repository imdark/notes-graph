import type { IndexerDocument } from '../../storage';

/** A 53-bit hash (cyrb53) of a string, as base-36 text. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** What a block writes to the index (all but its fingerprint), hashed. */
export function blockFingerprint(block: IndexerDocument<'block'>): string {
  const fields = [...block.fields.entries()]
    .filter(([name]) => name !== 'fingerprint')
    .sort(([a], [b]) => String(a).localeCompare(String(b)));
  return hash53(JSON.stringify(fields));
}

export interface BlockWrites {
  /** Every block of the doc, one per id, each stamped with its fingerprint. */
  all: IndexerDocument<'block'>[];
  /** Of those, the blocks that are new or changed since `previous`. */
  write: IndexerDocument<'block'>[];
  /** Ids in `previous` that the doc no longer has. */
  remove: string[];
  /** Every block's fingerprint, by id. */
  fingerprints: Map<string, string>;
}

/**
 * The block writes that bring a doc's index entries from `previous` (the
 * fingerprints the index holds for it, by block id) to `blocks`. A later
 * block with the same id wins, as it does when every block is inserted in
 * turn. Each block gets its fingerprint as a stored field, so the next
 * crawl, even after a restart, can tell what changed.
 */
export function planBlockWrites(
  previous: ReadonlyMap<string, string>,
  blocks: IndexerDocument<'block'>[]
): BlockWrites {
  const latest = new Map<string, IndexerDocument<'block'>>();
  for (const block of blocks) {
    latest.delete(block.id);
    latest.set(block.id, block);
  }

  const fingerprints = new Map<string, string>();
  const write: IndexerDocument<'block'>[] = [];
  for (const [id, block] of latest) {
    const fingerprint = blockFingerprint(block);
    block.fields.set('fingerprint', [fingerprint]);
    fingerprints.set(id, fingerprint);
    if (previous.get(id) !== fingerprint) write.push(block);
  }
  const remove = [...previous.keys()].filter(id => !latest.has(id));
  return { all: [...latest.values()], write, remove, fingerprints };
}
