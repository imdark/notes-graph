/** The part of a block model this needs. */
export interface MergeBlock {
  id: string;
  flavour: string;
  text?: { toDelta(): unknown[] };
  props: object;
  children: MergeBlock[];
}

/** Up to this share of new blocks, the source is another copy of the target. */
const COPY_NEW_SHARE = 0.1;

const COMPARED =
  /^notesgraph:(paragraph|list|code|image|attachment|bookmark|embed-.+)$/;

/** What a block says, or null for one that can't be compared (a database). */
function blockKey(block: MergeBlock): string | null {
  if (!COMPARED.test(block.flavour)) return null;
  const children = block.children.map(blockKey);
  if (children.includes(null)) return null;
  const { sourceId, pageId, url, html } = block.props as Record<
    string,
    unknown
  >;
  return JSON.stringify([
    block.flavour,
    block.text?.toDelta() ?? null,
    [sourceId, pageId, url, html],
    children,
  ]);
}

const isBlank = (block: MergeBlock) =>
  /^notesgraph:(paragraph|list)$/.test(block.flavour) &&
  !block.text?.toDelta().length &&
  block.children.length === 0;

/**
 * The top-level blocks a merge should leave out because the target already has
 * them, so merging two clips of one page doesn't leave the page in there
 * twice. Notes that merely share some lines are appended whole: without its
 * repeated headings the new text would lose its place.
 */
export function blocksAlreadyIn(
  source: MergeBlock[],
  target: MergeBlock[]
): Set<string> {
  const known = new Set<string>();
  const collect = (block: MergeBlock) => {
    const key = blockKey(block);
    if (key) known.add(key);
    block.children.forEach(collect);
  };
  target.forEach(collect);

  const present = new Set<string>();
  let compared = 0;
  let added = 0;
  for (const block of source) {
    if (isBlank(block)) {
      present.add(block.id);
      continue;
    }
    compared++;
    const key = blockKey(block);
    if (key && known.has(key)) present.add(block.id);
    else added++;
  }
  return added <= compared * COPY_NEW_SHARE ? present : new Set();
}
