import { useLiveData, useService } from '@notesgraph/infra';

import { AuthService } from '../cloud';
import { isDemoMode, maskAccountForDemo } from './demo-mode';

/** The signed-in account for showing on screen; masked in demo mode. */
export function useDisplayAccount() {
  const account = useLiveData(useService(AuthService).session.account$);
  return isDemoMode() ? maskAccountForDemo(account) : account;
}
