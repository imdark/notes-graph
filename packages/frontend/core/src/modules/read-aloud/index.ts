import type { Framework } from '@notesgraph/infra';

import { EditorSettingService } from '../editor-setting';
import { FeatureFlagService } from '../feature-flag';
import { ReadAloudProvider } from './providers/read-aloud';
import { ReadAloudService } from './services/read-aloud';

export {
  type ReadAloudPlayback,
  ReadAloudProvider,
  type ReadAloudState,
  type VoiceStatus,
} from './providers/read-aloud';
export {
  type ReadAloudRequest,
  ReadAloudService,
  type ReadAloudView,
} from './services/read-aloud';
export { collectSentences, type Sentence } from './utils/collect-sentences';

export const configureReadAloudModule = (framework: Framework) => {
  framework.service(
    ReadAloudService,
    container =>
      new ReadAloudService(
        container.get(FeatureFlagService),
        container.get(EditorSettingService),
        container.getOptional(ReadAloudProvider)
      )
  );
};
