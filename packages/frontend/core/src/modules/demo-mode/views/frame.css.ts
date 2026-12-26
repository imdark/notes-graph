import { cssVar } from '@toeverything/theme';
import { globalStyle } from '@vanilla-extract/css';

import { DEMO_FRAME } from '../demo-mode';

const demoRoot = 'html[data-demo-mode="true"]';

// Outside the frame stays black, so the area to record is plain to see.
globalStyle(demoRoot, {
  background: '#000',
});

globalStyle(`${demoRoot} body`, {
  width: DEMO_FRAME.width,
  height: DEMO_FRAME.height,
  // Makes the frame the containing block of fixed-position layers (dialogs,
  // menus, toasts), so they open inside it rather than across the window.
  transform: 'translateZ(0)',
  background: cssVar('backgroundPrimaryColor'),
});
