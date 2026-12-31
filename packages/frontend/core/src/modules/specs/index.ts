import { type Framework } from '@notesgraph/infra';

import { WorkspaceServerService } from '../cloud';
import { WorkspaceScope } from '../workspace';
import { SpecsService } from './services/specs';

export {
  matchSpecs,
  type Spec,
  specBody,
  type SpecsCatalog,
  SpecsService,
  type SpecSummary,
  specTitle,
} from './services/specs';

export function configureSpecsModule(framework: Framework) {
  framework
    .scope(WorkspaceScope)
    .service(SpecsService, [WorkspaceServerService]);
}
