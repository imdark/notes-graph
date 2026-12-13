import { readImageSize } from '@blocksuite/notesgraph/shared/utils';
import { type Store, Text } from '@blocksuite/notesgraph/store';

export type SharedSegment = { type: 'text' | 'url'; value: string };

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

/**
 * Split shared text into segments: web links become bookmark cards,
 * everything else stays as paragraphs. Shares from browsers/apps are usually
 * "some text\nhttps://..." — the link is the payload, so card it.
 */
export function sharedTextSegments(rawText: string): SharedSegment[] {
  const segments: SharedSegment[] = [];
  for (const line of rawText.trim().split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let last = 0;
    for (const match of trimmed.matchAll(URL_RE)) {
      const before = trimmed.slice(last, match.index).trim();
      if (before) segments.push({ type: 'text', value: before });
      segments.push({ type: 'url', value: match[0] });
      last = (match.index ?? 0) + match[0].length;
    }
    const rest = trimmed.slice(last).trim();
    if (rest) segments.push({ type: 'text', value: rest });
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
 * isn't an image is left out.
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
  for (const segment of segments) {
    if (segment.type === 'url') {
      store.addBlock('notesgraph:bookmark', { url: segment.value }, noteId);
    } else {
      store.addBlock(
        'notesgraph:paragraph',
        { text: new Text(segment.value) },
        noteId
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
