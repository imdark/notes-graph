import { Switch } from '@notesgraph/component';
import { EditorSettingService } from '@notesgraph/core/modules/editor-setting';
import { FeatureFlagService } from '@notesgraph/core/modules/feature-flag';
import { useLiveData, useService } from '@notesgraph/infra';

import { RowLayout } from '../row.layout';

/** The switch only: the place and the rest are set on the journal's sky. */
export const JournalWeatherSetting = () => {
  const on = useLiveData(
    useService(FeatureFlagService).flags.enable_journal_weather.$
  );
  const editorSetting = useService(EditorSettingService).editorSetting;
  const shown = useLiveData(
    editorSetting.settings$.selector(s => s.journalWeather)
  );
  if (!on) return null;
  return (
    <RowLayout label="Weather on the journal">
      <Switch
        checked={!!shown}
        onChange={checked => editorSetting.set('journalWeather', checked)}
      />
    </RowLayout>
  );
};
