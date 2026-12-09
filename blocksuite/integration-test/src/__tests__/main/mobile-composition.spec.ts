import type { ListBlockModel } from '@blocksuite/notesgraph/model';
import { TextSelection } from '@blocksuite/std';
import { type BlockModel, Text } from '@blocksuite/store';
import { beforeEach, describe, expect, test } from 'vitest';

import { wait } from '../utils/common.js';
import { addNote } from '../utils/edgeless.js';
import {
  caretIn,
  inlineEditorOf,
  mountKeyboardToolbar,
  toolbarButton,
} from '../utils/mobile.js';
import { setupEditor } from '../utils/setup.js';

beforeEach(async () => {
  const cleanup = await setupEditor('page');
  return async () => {
    document.querySelector('notesgraph-keyboard-toolbar')?.remove();
    await cleanup();
  };
});

/** A note holding one top-level bulleted item per text. */
async function listItems(...texts: string[]) {
  const noteId = addNote(doc);
  const note = doc.getBlock(noteId)!.model;
  doc.deleteBlock(note.children[0]);
  const ids = texts.map(text =>
    doc.addBlock(
      'notesgraph:list',
      { type: 'bulleted', text: new Text(text) },
      noteId
    )
  );
  await wait();
  return { note, ids };
}

function compose(blockId: string, type: string, data: string) {
  inlineEditorOf(blockId).eventSource!.dispatchEvent(
    new CompositionEvent(type, { bubbles: true, data })
  );
}

const textOf = (model: BlockModel) =>
  (model as ListBlockModel).props.text.toString();

describe('Enter typed into a composition', () => {
  /**
   * Gboard, as logged on Android: Enter right after a word it is still
   * composing doesn't send an Enter key. It appends "\n" to the composition
   * (insertCompositionText "Cat\n") and ends it with that data.
   */
  test('starts a new item instead of a line break inside the item', async () => {
    const { note, ids } = await listItems('alpha', '');
    const [, itemId] = ids;
    await caretIn(itemId, 0);

    compose(itemId, 'compositionstart', '');
    compose(itemId, 'compositionupdate', 'Cat\n');
    compose(itemId, 'compositionend', 'Cat\n');
    await wait(100);

    expect(note.children.map(textOf)).toEqual(['alpha', 'Cat', '']);
    const text = editor.host!.selection.find(TextSelection);
    expect(text?.from.blockId).toBe(note.children[2].id);
    expect(text?.from.index).toBe(0);
  });

  test('a composition without a newline stays in its item', async () => {
    const { note, ids } = await listItems('alpha', '');
    const [, itemId] = ids;
    await caretIn(itemId, 0);

    compose(itemId, 'compositionstart', '');
    compose(itemId, 'compositionupdate', 'Cat');
    compose(itemId, 'compositionend', 'Cat');
    await wait(100);

    expect(note.children.map(textOf)).toEqual(['alpha', 'Cat']);
    const text = editor.host!.selection.find(TextSelection);
    expect(text?.from.blockId).toBe(itemId);
  });
});

describe('keyboard toolbar while a word is composing', () => {
  /**
   * A word typed but not yet committed lives only in the DOM. Indent moves
   * the block, its DOM is rebuilt from the model, and Chrome drops the
   * composition without a compositionend (logged on Android), so the word
   * was lost.
   */
  test('Indent keeps the word being typed and moves its item', async () => {
    const { note, ids } = await listItems('alpha', '');
    const [alphaId, itemId] = ids;
    await caretIn(itemId, 0);
    const toolbar = await mountKeyboardToolbar();

    compose(itemId, 'compositionstart', '');
    compose(itemId, 'compositionupdate', 'Cat');
    await wait();

    const indent = toolbarButton(toolbar, 'RightTab');
    expect(indent.hasAttribute('disabled')).toBe(false);
    indent.click();
    await wait(100);

    const alpha = doc.getBlock(alphaId)!.model;
    expect(note.children.map(textOf)).toEqual(['alpha']);
    expect(alpha.children.map(textOf)).toEqual(['Cat']);
    const text = editor.host!.selection.find(TextSelection);
    expect(text?.from.blockId).toBe(itemId);
    expect(text?.from.index).toBe(3);
  });
});
