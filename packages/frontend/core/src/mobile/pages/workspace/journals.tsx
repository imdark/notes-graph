import {
  getDateFromUrl,
  JournalPlaceholder,
} from '@notesgraph/core/desktop/pages/workspace/journals';
import { useOpenDayJournal } from '@notesgraph/core/desktop/pages/workspace/journals/use-open-day-journal';
import { JournalService } from '@notesgraph/core/modules/journal';
import {
  ViewService,
  WorkbenchService,
} from '@notesgraph/core/modules/workbench';
import { i18nTime } from '@notesgraph/i18n';
import { useLiveData, useService } from '@notesgraph/infra';
import { cssVarV2 } from '@toeverything/theme/v2';
import dayjs from 'dayjs';
import { useCallback, useMemo } from 'react';

import { AppTabs, PageHeader } from '../../components';
import { JournalDatePicker } from './detail/journal-date-picker';
import * as styles from './journals.css';

export const JournalsPageWithConfirmation = () => {
  const journalService = useService(JournalService);
  const workbench = useService(WorkbenchService).workbench;
  const view = useService(ViewService).view;
  const location = useLiveData(view.location$);
  const dateString = getDateFromUrl(location);
  const allJournalDates = useLiveData(journalService.allJournalDates$);

  const handleDateChange = useCallback(
    (date: string) => {
      workbench.open(`/journals?date=${date}`, { at: 'active' });
    },
    [workbench]
  );

  const journals$ = useMemo(
    () => journalService.journalsByDate$(dateString),
    [journalService, dateString]
  );
  const openDoc = useCallback(
    (docId: string) =>
      workbench.openDoc(docId, { replaceHistory: true, at: 'active' }),
    [workbench]
  );
  const ready = useOpenDayJournal(
    journals$,
    location.pathname.startsWith('/journals'),
    openDoc
  );

  if (!ready) return null;

  return (
    <>
      <div className={styles.container}>
        <PageHeader
          className={styles.header}
          bottom={
            <JournalDatePicker
              date={dateString}
              onChange={handleDateChange}
              withDotDates={allJournalDates}
              className={styles.journalDatePicker}
            />
          }
          contentClassName={styles.headerTitle}
          bottomSpacer={94}
        >
          {i18nTime(dayjs(dateString), { absolute: { accuracy: 'month' } })}
        </PageHeader>
        <JournalPlaceholder dateString={dateString} />
      </div>
      <AppTabs background={cssVarV2('layer/background/primary')} />
    </>
  );
};

export const Component = () => {
  return <JournalsPageWithConfirmation />;
};
