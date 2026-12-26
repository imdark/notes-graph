import { getSelectedModelsCommand } from '@blocksuite/notesgraph/shared/commands';
import { ImageSelection } from '@blocksuite/notesgraph/shared/selection';
import {
  BlockSelection,
  type BlockStdScope,
  TextSelection,
} from '@blocksuite/notesgraph/std';

/**
 * The blocks under the caret or the selection, which the Cmd/Ctrl+K palette
 * runs an agent or an automation on. A collapsed caret names its block, the
 * way the `/` menu does.
 */
export const targetBlockIds = (s: BlockStdScope): string[] => {
  const text = s.selection.find(TextSelection);
  if (text?.isCollapsed()) return [text.from.blockId];
  // A clicked photo is selected as an image, not as a block.
  const images = s.selection.filter(ImageSelection);
  if (!text && images.length) return images.map(image => image.blockId);
  if (!text && s.selection.filter(BlockSelection).length === 0) return [];
  const [, ctx] = s.command
    .chain()
    .pipe(getSelectedModelsCommand, { types: ['block', 'text'] })
    .run();
  return ctx.selectedModels?.map(model => model.id) ?? [];
};
