import { LinkExtension } from '@blocksuite/notesgraph-inline-link';
import type { ParagraphBlockModel } from '@blocksuite/notesgraph-model';
import { BlockSelection, TextSelection } from '@blocksuite/std';
import type { InlineEditor } from '@blocksuite/std/inline';
import { Text } from '@blocksuite/store';
import { beforeEach, describe, expect, test } from 'vitest';

import { wait } from '../utils/common.js';
import { addNote } from '../utils/edgeless.js';
import { setupEditor } from '../utils/setup.js';

const URL = 'https://example.com/page';

beforeEach(async () => {
  const cleanup = await setupEditor('page', [LinkExtension]);
  return cleanup;
});

function inlineEditorOf(blockId: string) {
  const block = editor.host!.view.getBlock(blockId) as HTMLElement | null;
  const richText = block?.querySelector('rich-text') as
    | (HTMLElement & { inlineEditor: InlineEditor })
    | null;
  if (!richText) throw new Error(`no rich-text in ${blockId}`);
  return richText.inlineEditor;
}

async function paragraph(text: string) {
  const noteId = addNote(doc);
  const model = doc.getBlock(noteId)!.model.children[0] as ParagraphBlockModel;
  if (text) doc.updateBlock(model, { text: new Text(text) });
  await wait();
  return { noteId, id: model.id };
}

/** A caret placed the way a click places it: DOM range, editor follows. */
async function caretAt(blockId: string, index: number) {
  const inline = inlineEditorOf(blockId);
  inline.eventSource!.focus();
  const native = document.getSelection()!;
  native.removeAllRanges();
  native.addRange(inline.toDomRange({ index, length: 0 })!);
  await wait();
}

/** Ctrl+V of a copied link: a paste event on the focused editor. */
async function pasteText(text: string) {
  const event = new ClipboardEvent('paste', {
    clipboardData: new DataTransfer(),
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  // Firefox ignores the clipboardData passed in and gives the event its own,
  // so the text goes on the event's.
  event.clipboardData!.setData('text/plain', text);
  document.activeElement!.dispatchEvent(event);
  await wait(100);
}

/** The caret the user sees: a DOM range inside the block, at this index. */
function expectCaret(blockId: string, index: number) {
  const native = document.getSelection()!;
  expect(native.rangeCount).toBe(1);
  const inline = inlineEditorOf(blockId);
  expect(inline.rootElement!.contains(native.anchorNode)).toBe(true);
  expect(inline.getInlineRange()).toEqual({ index, length: 0 });
  const text = editor.host!.selection.find(TextSelection);
  expect(text?.from).toMatchObject({ blockId, index, length: 0 });
}

describe('pasting a link keeps the editor editing', () => {
  test('a link pasted mid-line leaves the caret after it', async () => {
    const { id } = await paragraph('Welcome to NotesGraph');
    await caretAt(id, 8);

    await pasteText(URL);

    const model = doc.getBlock(id)!.model as ParagraphBlockModel;
    expect(model.props.text.toString()).toBe(`Welcome ${URL}to NotesGraph`);
    expectCaret(id, 8 + URL.length);
  });

  test('a link pasted on an empty line becomes a card with the caret on the line below', async () => {
    const { noteId, id } = await paragraph('');
    await caretAt(id, 0);

    await pasteText(URL);

    const children = doc.getBlock(noteId)!.model.children;
    const card = children.findIndex(c => (c as any).props?.url === URL);
    expect(card).toBeGreaterThanOrEqual(0);
    expect(children[card + 1]?.id).toBe(id);
    expectCaret(id, 0);
  });

  test('a link pasted on a block-selected empty line replaces it with a selected card', async () => {
    const { noteId, id } = await paragraph('');
    const { selection } = editor.host!;
    selection.setGroup('note', [
      selection.create(BlockSelection, { blockId: id }),
    ]);
    editor.host!.focus();
    await wait();

    await pasteText(URL);

    expect(doc.getBlock(id)).toBeFalsy();
    const card = doc
      .getBlock(noteId)!
      .model.children.find(c => (c as any).props?.url === URL);
    expect(card).toBeDefined();
    expect(selection.filter(BlockSelection).map(s => s.blockId)).toEqual([
      card!.id,
    ]);
  });
});
