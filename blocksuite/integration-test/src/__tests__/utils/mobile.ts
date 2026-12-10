import type { InlineEditor } from '@blocksuite/std/inline';
import { signal } from '@preact/signals-core';

import { defaultKeyboardToolbarConfig } from '../../../../notesgraph/widgets/keyboard-toolbar/src/config.js';
import type { NotesGraphKeyboardToolbar } from '../../../../notesgraph/widgets/keyboard-toolbar/src/keyboard-toolbar.js';
import { wait } from './common.js';

export function inlineEditorOf(blockId: string) {
  const block = editor.host!.view.getBlock(blockId)!;
  const richText = block.querySelector('rich-text') as HTMLElement & {
    inlineEditor: InlineEditor;
  };
  return richText.inlineEditor;
}

/** Put the DOM caret in a block the way a tap does; the editor follows. */
export async function caretIn(blockId: string, index: number) {
  const inline = inlineEditorOf(blockId);
  inline.eventSource!.focus();
  const native = document.getSelection()!;
  native.removeAllRanges();
  native.addRange(inline.toDomRange({ index, length: 0 })!);
  await wait();
}

/**
 * The mobile keyboard toolbar, mounted over the page editor with the virtual
 * keyboard shown. Remove it after the test.
 */
export async function mountKeyboardToolbar() {
  const rootComponent = editor.host!.view.getBlock(doc.root!.id)!;
  const toolbar = document.createElement(
    'notesgraph-keyboard-toolbar'
  ) as NotesGraphKeyboardToolbar;
  toolbar.keyboard = {
    visible$: signal(true),
    height$: signal(300),
    staticHeight$: signal(300),
    appTabSafeArea$: signal('0px'),
    show: () => {},
    hide: () => {},
  };
  toolbar.config = defaultKeyboardToolbarConfig;
  toolbar.rootComponent = rootComponent;
  document.body.append(toolbar);
  await toolbar.updateComplete;
  return toolbar;
}

/** A toolbar action button by its item name, e.g. "RightTab" (Indent). */
export function toolbarButton(toolbar: HTMLElement, name: string) {
  const found = toolbar.querySelector<HTMLElement>(
    `icon-button[aria-label="${name}"]`
  );
  if (!found) throw new Error(`No toolbar button ${name}`);
  return found;
}
