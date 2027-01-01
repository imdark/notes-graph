import { LiveData, Store } from '@notesgraph/infra';

import type { WorkspaceDBService } from '../../db';
import type { StoredSidebarLayout } from '../layout';

const KEY = 'sidebarLayout';

/**
 * The sidebar layout in the workspace's userdata `settings` table: one row
 * per person per workspace, synced to the server like favorites, so the
 * layout follows the user to other devices and automations can read it.
 */
export class SidebarLayoutStore extends Store {
  constructor(private readonly dbService: WorkspaceDBService) {
    super();
  }

  /** The stored value as is; undefined until someone saves a layout. */
  watchRaw(): LiveData<unknown> {
    return this.dbService.userdataDB$
      .map(db => LiveData.from(db.settings.find$({ key: KEY }), []))
      .flat()
      .map(rows => rows?.[0]?.value);
  }

  save(layout: StoredSidebarLayout) {
    this.dbService.userdataDB$.value.settings.create({
      key: KEY,
      value: layout,
    });
  }

  clear() {
    this.dbService.userdataDB$.value.settings.delete(KEY);
  }
}
