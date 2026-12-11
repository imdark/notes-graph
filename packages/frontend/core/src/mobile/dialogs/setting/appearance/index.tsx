import { useI18n } from '@notesgraph/i18n';

import { SettingGroup } from '../group';
import { FontStyleSetting } from './font';
import { JournalWeatherSetting } from './journal-weather';
import { LanguageSetting } from './language';
import { ThemeSetting } from './theme';

export const AppearanceGroup = () => {
  const t = useI18n();
  return (
    <SettingGroup title={t['com.notesgraph.mobile.setting.appearance.title']()}>
      <ThemeSetting />
      <FontStyleSetting />
      <LanguageSetting />
      <JournalWeatherSetting />
    </SettingGroup>
  );
};
