import { SpecsView } from '@notesgraph/core/components/specs';
import {
  ViewBody,
  ViewIcon,
  ViewTitle,
} from '@notesgraph/core/modules/workbench';

export const Component = () => {
  return (
    <>
      <ViewTitle title="Specs" />
      <ViewIcon icon="specs" />
      <ViewBody>
        <SpecsView />
      </ViewBody>
    </>
  );
};
