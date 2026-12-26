import './frame.css';

import { useLayoutEffect } from 'react';

import { isDemoMode } from '../demo-mode';

/** Lays the app out in the demo frame (see DEMO_FRAME) when demo mode is on. */
export const DemoModeFrame = () => {
  useLayoutEffect(() => {
    if (!isDemoMode()) return;
    const root = document.documentElement;
    root.dataset.demoMode = 'true';
    return () => {
      delete root.dataset.demoMode;
    };
  }, []);
  return null;
};
