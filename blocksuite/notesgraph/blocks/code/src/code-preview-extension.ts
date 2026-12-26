import { createIdentifier } from '@blocksuite/global/di';
import type { CodeBlockModel } from '@blocksuite/notesgraph-model';
import type { ExtensionType } from '@blocksuite/store';
import type { HTMLTemplateResult } from 'lit';

export type CodeBlockPreviewRenderer = (
  model: CodeBlockModel
) => HTMLTemplateResult | null;

export type CodeBlockPreviewContext = {
  renderer: CodeBlockPreviewRenderer;
  lang: string;
  /** Show the preview on a block whose preview was never toggled. */
  previewByDefault?: boolean;
};

export const CodeBlockPreviewIdentifier =
  createIdentifier<CodeBlockPreviewContext>('CodeBlockPreview');

export function CodeBlockPreviewExtension(
  lang: string,
  renderer: CodeBlockPreviewRenderer,
  options: { previewByDefault?: boolean } = {}
): ExtensionType {
  return {
    setup: di => {
      di.addImpl(CodeBlockPreviewIdentifier(lang), {
        renderer,
        lang,
        ...options,
      });
    },
  };
}
