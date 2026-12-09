import type { ListBlockModel } from '@blocksuite/notesgraph/model';
import { TextSelection } from '@blocksuite/std';
import { type BlockModel, Text } from '@blocksuite/store';
import { beforeEach, describe, expect, test } from 'vitest';

import { dedentBlock } from '../../../../notesgraph/blocks/note/src/commands/dedent-block.js';
import { wait } from '../utils/common.js';
import { addNote } from '../utils/edgeless.js';
import {
  caretIn,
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

const textOf = (model: BlockModel) =>
  (model as ListBlockModel).props.text.toString();

const listModel = (id: string) => doc.getBlock(id)!.model as ListBlockModel;

function addTodo(text: string, parentId: string) {
  return doc.addBlock(
    'notesgraph:list',
    { type: 'todo', text: new Text(text) },
    parentId
  );
}

/**
 * A to-do collapsed over a note under it, the way a journal task looks once
 * an agent has written a progress note on it.
 */
function addCollapsedTodo(text: string, parentId: string) {
  const id = addTodo(text, parentId);
  doc.addBlock(
    'notesgraph:paragraph',
    { type: 'text', text: new Text('agent note') },
    id
  );
  doc.updateBlock(listModel(id), { collapsed: true });
  return id;
}

function newNote() {
  const noteId = addNote(doc);
  const note = doc.getBlock(noteId)!.model;
  doc.deleteBlock(note.children[0]);
  return { noteId, note };
}

const isShown = (blockId: string) =>
  editor.host!.view.getBlock(blockId)!.checkVisibility();

describe('indent next to a collapsed item', () => {
  /**
   * - alpha
   * - bravo (collapsed over "agent note")
   * - charlie|   <- Indent
   *
   * charlie became bravo's last child, inside bravo's hidden children: it
   * vanished, the next item slid into its place, and the toolbar went on
   * acting on the hidden item.
   */
  test('keyboard toolbar Indent opens the item it moves into', async () => {
    const { noteId, note } = newNote();
    addTodo('alpha', noteId);
    const bravoId = addCollapsedTodo('bravo', noteId);
    const charlieId = addTodo('charlie', noteId);
    addTodo('delta', noteId);
    await wait();
    await caretIn(charlieId, 7);
    const toolbar = await mountKeyboardToolbar();

    toolbarButton(toolbar, 'RightTab').click();
    await wait(100);

    const bravo = listModel(bravoId);
    expect(note.children.map(textOf)).toEqual(['alpha', 'bravo', 'delta']);
    expect(bravo.children.map(textOf)).toEqual(['agent note', 'charlie']);
    expect(bravo.props.collapsed).toBe(false);
    expect(isShown(charlieId)).toBe(true);
    const text = editor.host!.selection.find(TextSelection);
    expect(text?.from.blockId).toBe(charlieId);
  });
});

describe('dedent a collapsed item', () => {
  /**
   * - alpha
   *   - bravo|   (collapsed over "agent note")  <- Dedent
   *   - charlie
   *
   * Dedent makes charlie bravo's child. Inside a collapsed bravo it was
   * hidden.
   */
  test('keyboard toolbar Dedent opens it for the items it takes in', async () => {
    const { noteId, note } = newNote();
    const alphaId = addTodo('alpha', noteId);
    const bravoId = addCollapsedTodo('bravo', alphaId);
    const charlieId = addTodo('charlie', alphaId);
    await wait();
    await caretIn(bravoId, 5);
    const toolbar = await mountKeyboardToolbar();

    toolbarButton(toolbar, 'CollapseTab').click();
    await wait(100);

    const bravo = listModel(bravoId);
    expect(note.children.map(textOf)).toEqual(['alpha', 'bravo']);
    expect(listModel(alphaId).children).toEqual([]);
    expect(bravo.children.map(textOf)).toEqual(['agent note', 'charlie']);
    expect(bravo.props.collapsed).toBe(false);
    expect(isShown(charlieId)).toBe(true);
  });

  test('stays collapsed when there is nothing below it to take in', async () => {
    const { noteId, note } = newNote();
    const alphaId = addTodo('alpha', noteId);
    const bravoId = addCollapsedTodo('bravo', alphaId);
    await wait();
    await caretIn(bravoId, 5);
    const toolbar = await mountKeyboardToolbar();

    toolbarButton(toolbar, 'CollapseTab').click();
    await wait(100);

    expect(note.children.map(textOf)).toEqual(['alpha', 'bravo']);
    expect(listModel(bravoId).props.collapsed).toBe(true);
  });

  /** The same move through dedentBlock (Shift+Tab on selected blocks). */
  test('dedentBlock opens it for the items it takes in', async () => {
    const { noteId, note } = newNote();
    const alphaId = addTodo('alpha', noteId);
    const bravoId = addCollapsedTodo('bravo', alphaId);
    const charlieId = addTodo('charlie', alphaId);
    await wait();

    editor.host!.std.command.exec(dedentBlock, { blockId: bravoId });
    await wait(100);

    const bravo = listModel(bravoId);
    expect(note.children.map(textOf)).toEqual(['alpha', 'bravo']);
    expect(bravo.children.map(textOf)).toEqual(['agent note', 'charlie']);
    expect(bravo.props.collapsed).toBe(false);
    expect(isShown(charlieId)).toBe(true);
  });
});
