import { readImageSize } from '@blocksuite/notesgraph/shared/utils';
import { type Store, Text } from '@blocksuite/notesgraph/store';

/** `depth` is the line's indent level: 0 for the note, 1 under the line above… */
export type SharedSegment = {
  type: 'text' | 'url';
  value: string;
  depth?: number;
};

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

/**
 * Split shared text into segments: web links become bookmark cards,
 * everything else stays as paragraphs. Shares from browsers/apps are usually
 * "some text\nhttps://..." — the link is the payload, so card it. A line
 * indented (tabs or spaces) further than the one above it is nested under it,
 * the way Tab nests a block in the editor.
 */
export function sharedTextSegments(rawText: string): SharedSegment[] {
  const segments: SharedSegment[] = [];
  // Indent widths of the lines that the next line could nest under.
  const indents: number[] = [];
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const indent = (/^[\t ]*/.exec(line)?.[0] ?? '').replaceAll(
      '\t',
      '    '
    ).length;
    while (indents.length && indents[indents.length - 1] > indent) {
      indents.pop();
    }
    if (indents[indents.length - 1] !== indent) indents.push(indent);
    const depth = indents.length - 1;
    let last = 0;
    for (const match of trimmed.matchAll(URL_RE)) {
      const before = trimmed.slice(last, match.index).trim();
      if (before) segments.push({ type: 'text', value: before, depth });
      segments.push({ type: 'url', value: match[0], depth });
      last = (match.index ?? 0) + match[0].length;
    }
    const rest = trimmed.slice(last).trim();
    if (rest) segments.push({ type: 'text', value: rest, depth });
  }
  return segments;
}

/**
 * The shared note's title: the title the sharing app gave, else the first
 * line of text, else the link's host, else what was shared.
 */
export function sharedContentTitle(
  segments: SharedSegment[],
  imageCount: number,
  sharedTitle?: string
) {
  const explicitTitle = sharedTitle?.trim();
  if (explicitTitle) return explicitTitle.slice(0, 200);
  const firstText = segments.find(s => s.type === 'text')?.value;
  if (firstText) return firstText.slice(0, 80);
  const firstUrl = segments.find(s => s.type === 'url')?.value;
  if (firstUrl) {
    try {
      return new URL(firstUrl).hostname || firstUrl;
    } catch {
      return firstUrl;
    }
  }
  if (imageCount > 1) return 'Shared images';
  if (imageCount === 1) return 'Shared image';
  return 'Shared note';
}

/**
 * Write shared content into the note block `noteId`: the text first, then
 * each image as an image block, in the order they were shared. A file that
 * isn't an image is left out. An indented segment goes under the last
 * paragraph one level up; a link card can't hold blocks, so what is indented
 * under one goes beside it.
 */
export async function writeSharedContent(
  store: Store,
  noteId: string,
  segments: SharedSegment[],
  images: Blob[] = [],
  readSize: (
    image: Blob
  ) => Promise<{ width: number; height: number }> = readImageSize
) {
  // parents[d] is the paragraph that segments at depth d + 1 go under.
  const parents: string[] = [];
  for (const segment of segments) {
    const depth = Math.min(segment.depth ?? 0, parents.length);
    const parentId = depth === 0 ? noteId : parents[depth - 1];
    parents.length = depth;
    if (segment.type === 'url') {
      store.addBlock('notesgraph:bookmark', { url: segment.value }, parentId);
    } else {
      parents.push(
        store.addBlock(
          'notesgraph:paragraph',
          { text: new Text(segment.value) },
          parentId
        )
      );
    }
  }
  for (const image of images) {
    if (!image.type.startsWith('image/')) continue;
    const [{ width, height }, sourceId] = await Promise.all([
      readSize(image),
      store.blobSync.set(image),
    ]);
    store.addBlock(
      'notesgraph:image',
      { sourceId, size: image.size, width, height },
      noteId
    );
  }
}
