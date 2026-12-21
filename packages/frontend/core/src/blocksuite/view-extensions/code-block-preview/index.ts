import {
  type ViewExtensionContext,
  ViewExtensionProvider,
} from '@blocksuite/notesgraph/ext-loader';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { FrameworkProvider } from '@notesgraph/infra';
import { z } from 'zod';

import {
  CodeBlockHtmlPreview,
  effects as htmlPreviewEffects,
} from './html-preview';
import {
  CodeBlockMermaidPreview,
  effects as mermaidPreviewEffects,
} from './mermaid-preview';
import {
  CodeBlockSgfPreview,
  effects as sgfPreviewEffects,
} from './sgf-preview';
import {
  CodeBlockTypstPreview,
  effects as typstPreviewEffects,
} from './typst-preview';

const optionsSchema = z.object({
  framework: z.instanceof(FrameworkProvider).optional(),
});

export class CodeBlockPreviewViewExtension extends ViewExtensionProvider {
  override name = 'code-block-preview';

  override schema = optionsSchema;

  override effect() {
    super.effect();

    htmlPreviewEffects();
    mermaidPreviewEffects();
    typstPreviewEffects();
    sgfPreviewEffects();
  }

  override setup(
    context: ViewExtensionContext,
    options?: z.infer<typeof optionsSchema>
  ) {
    super.setup(context, options);
    context.register(CodeBlockHtmlPreview);
    context.register(CodeBlockMermaidPreview);
    context.register(CodeBlockTypstPreview);
    // Without the flag an sgf block is highlighted text.
    if (
      options?.framework?.get(FeatureFlagService).flags.enable_sgf_go_board
        .value
    ) {
      context.register(CodeBlockSgfPreview);
    }
  }
}
