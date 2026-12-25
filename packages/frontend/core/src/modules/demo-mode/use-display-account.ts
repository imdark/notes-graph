import { useLiveData, useService } from '@notesgraph/infra';
import { useState } from 'react';

import { AuthService } from '../cloud';
import { FeatureFlagService } from '../feature-flag';
import { isDemoMode, maskAccountForDemo, syncDemoMode } from './demo-mode';

/** The signed-in account for showing on screen; masked in demo mode. */
export function useDisplayAccount() {
  const account = useLiveData(useService(AuthService).session.account$);
  return isDemoMode() ? maskAccountForDemo(account) : account;
}

/**
 * Settle demo mode from the URL once, as the app's root first renders, so
 * every screen below it already sees the answer.
 */
export function useDemoModeStart() {
  const flags = useService(FeatureFlagService).flags;
  useState(() =>
    syncDemoMode(window.location.search, flags.enable_demo_mode.value)
  );
}
