import { type Framework } from '@notesgraph/infra';

import { WorkspacesService } from '../workspace';
import { ImportClipperService } from './services/import';

export {
  type ClipFiled,
  type ClipFiling,
  type ClipperInput,
  type ClipTargets,
  ImportClipperService,
} from './services/import';

export function configureImportClipperModule(framework: Framework) {
  framework.service(ImportClipperService, [WorkspacesService]);
}
