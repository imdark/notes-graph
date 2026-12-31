import { BookPanelIcon } from '@blocksuite/icons/rc';
import { useThemeColorV2 } from '@notesgraph/component';
import { SpecsView } from '@notesgraph/core/components/specs';

import { PageHeader } from '../../../components';
import { Page } from '../../../components/page';
import * as styles from '../deployments/styles.css';
import { body } from './styles.css';

export const Component = () => {
  useThemeColorV2('layer/background/mobile/primary');
  return (
    <Page
      header={
        <PageHeader className={styles.header} back>
          <div className={styles.headerContent}>
            <BookPanelIcon className={styles.headerIcon} />
            Specs
          </div>
        </PageHeader>
      }
    >
      <div className={body}>
        <SpecsView />
      </div>
    </Page>
  );
};
