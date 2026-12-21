import { ImageSelection } from '@blocksuite/notesgraph/shared/selection';
import { type BlockStdScope, TextSelection } from '@blocksuite/notesgraph/std';
import type { BaseSelection } from '@blocksuite/store';
import { describe, expect, test } from 'vitest';

import { targetBlockIds } from '../palette-target';

/** An editor whose selection is `selections`, as the palette reads it. */
function editorWith(...selections: BaseSelection[]) {
  return {
    selection: {
      find: (type: new (...args: never[]) => BaseSelection) =>
        selections.find(s => s instanceof type),
      filter: (type: new (...args: never[]) => BaseSelection) =>
        selections.filter(s => s instanceof type),
    },
  } as unknown as BlockStdScope;
}

describe('the blocks the Cmd/Ctrl+K palette runs on', () => {
  test('a clicked photo is the target', () => {
    expect(
      targetBlockIds(editorWith(new ImageSelection({ blockId: 'photo' })))
    ).toEqual(['photo']);
  });

  test('a caret names its block', () => {
    const caret = new TextSelection({
      from: { blockId: 'line', index: 3, length: 0 },
      to: null,
    });
    expect(targetBlockIds(editorWith(caret))).toEqual(['line']);
  });

  test('nothing selected is no target', () => {
    expect(targetBlockIds(editorWith())).toEqual([]);
  });
});
