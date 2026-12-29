import { describe, expect, test } from 'vitest';

import { blocksAlreadyIn, type MergeBlock } from '../utils/merge-content';

let nextId = 0;
const block = (
  flavour: string,
  text?: string | unknown[],
  props: object = {},
  children: MergeBlock[] = []
): MergeBlock => ({
  id: `b${nextId++}`,
  flavour: `notesgraph:${flavour}`,
  text:
    text === undefined
      ? undefined
      : {
          toDelta: () =>
            typeof text === 'string' ? (text ? [{ insert: text }] : []) : text,
        },
  props,
  children,
});
const page = () => [
  ...Array.from({ length: 10 }, (_, i) => block('paragraph', `Line ${i}`)),
  block('image', undefined, { sourceId: 'blob-1' }),
  block('list', 'Item', {}, [block('paragraph', 'Detail')]),
];
const ids = (blocks: MergeBlock[]) => new Set(blocks.map(b => b.id));

describe('blocksAlreadyIn', () => {
  test('a second copy of the same note adds nothing', () => {
    const source = [...page(), block('paragraph', '')];
    expect(blocksAlreadyIn(source, page())).toEqual(ids(source));
  });

  test('a copy with one more file adds just the file', () => {
    const video = block('attachment', undefined, { sourceId: 'video' });
    const copy = page();
    expect(blocksAlreadyIn([...copy, video], page())).toEqual(ids(copy));
  });

  test('a different note is appended whole, shared lines included', () => {
    const source = [
      block('paragraph', 'Line 0'),
      block('paragraph', 'Something else'),
    ];
    expect(blocksAlreadyIn(source, page())).toEqual(new Set());
  });

  test('links to different notes are different, though both read as a space', () => {
    const link = (pageId: string) =>
      block('paragraph', [
        { insert: ' ', attributes: { reference: { pageId } } },
      ]);
    expect(blocksAlreadyIn([link('a')], [link('b')]).size).toBe(0);
    expect(blocksAlreadyIn([link('a')], [link('a')]).size).toBe(1);
  });

  test('a block that cannot be compared is never dropped', () => {
    const source = [...page(), block('database', undefined)];
    const kept = blocksAlreadyIn(source, [...page(), block('database')]);
    expect(kept.has(source.at(-1)!.id)).toBe(false);
  });
});
