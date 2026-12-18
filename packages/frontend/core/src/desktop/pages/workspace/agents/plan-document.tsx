import {
  LitTextRenderer,
  type TextRendererOptions,
} from '@notesgraph/core/blocksuite/ai/components/text-renderer';
import { registerAISharedEffects } from '@notesgraph/core/blocksuite/ai/effects/shared';
import { useAISpecs } from '@notesgraph/core/components/hooks/notesgraph/use-ai-specs';
import { AppThemeService } from '@notesgraph/core/modules/theme';
import { useService } from '@notesgraph/infra';
import { useMemo } from 'react';

// LitTextRenderer constructs <text-renderer>, which is otherwise only
// registered once an editor or the chat page has loaded.
registerAISharedEffects();

/**
 * A plan step's document (a story, a spec, a review), which its agent writes
 * in Markdown: shown with its headings, lists, code and tables, as the AI
 * chat shows an answer.
 */
export const PlanDocument = ({
  text,
  className,
}: {
  text: string;
  className?: string;
}) => {
  const themeService = useService(AppThemeService);
  const specs = useAISpecs();
  const options = useMemo<TextRendererOptions>(
    () => ({
      customHeading: true,
      extensions: specs,
      theme: themeService.appTheme.themeSignal,
      scrollable: false,
    }),
    [specs, themeService]
  );
  return (
    <div className={className} data-testid="plan-document">
      <LitTextRenderer answer={text} options={options} state="finished" />
    </div>
  );
};
