import { ArrowRightSmallIcon } from '@blocksuite/icons/rc';
import { VoiceLicenceDialog } from '@notesgraph/core/mobile/components/read-aloud/voice-licence';
import { ReadAloudService } from '@notesgraph/core/modules/read-aloud';
import { useI18n } from '@notesgraph/i18n';
import { useLiveData, useService } from '@notesgraph/infra';
import { useState } from 'react';

import { SettingGroup } from '../group';
import { RowLayout } from '../row.layout';

export const AboutGroup = () => {
  const t = useI18n();

  return (
    <SettingGroup title={t['com.notesgraph.mobile.setting.about.title']()}>
      <RowLayout label={t['com.notesgraph.mobile.setting.about.appVersion']()}>
        {BUILD_CONFIG.isIOS
          ? hiddenVersionVariant(BUILD_CONFIG.appVersion)
          : BUILD_CONFIG.appVersion}
      </RowLayout>

      <RowLayout
        label={t['com.notesgraph.mobile.setting.about.editorVersion']()}
      >
        {BUILD_CONFIG.isIOS
          ? hiddenVersionVariant(BUILD_CONFIG.editorVersion)
          : BUILD_CONFIG.editorVersion}
      </RowLayout>

      <VoiceLicence />
    </SettingGroup>
  );
};

/** Whose voice reads notes aloud, and its licence. Only where there is one. */
const VoiceLicence = () => {
  const enabled = useLiveData(useService(ReadAloudService).enabled$);
  const [open, setOpen] = useState(false);
  if (!enabled) return null;

  return (
    <>
      <RowLayout label="Read-aloud voice" onClick={() => setOpen(true)}>
        <ArrowRightSmallIcon fontSize={22} />
      </RowLayout>
      <VoiceLicenceDialog open={open} onOpenChange={setOpen} />
    </>
  );
};

// 0.23.0-beta.1 -> 0.23.0
function hiddenVersionVariant(version: string) {
  return version.replace(/(\d+\.\d+\.\d+)(.*)/, '$1');
}
