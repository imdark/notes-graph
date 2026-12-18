import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

// In the page flow, between the live line and the buttons, so it never covers
// the text, the buttons or the keyboard.
export const notice = style({
  flexShrink: 0,
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  padding: '4px 4px 4px 12px',
  borderRadius: 8,
  background: cssVarV2('layer/background/secondary'),
});

export const message = style({
  flex: 1,
  minWidth: 0,
  fontSize: 14,
  lineHeight: '20px',
  color: cssVarV2('text/secondary'),
  overflowWrap: 'anywhere',
  // A long run-on can be removed whole: two lines of it are enough to tell.
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
});

export const restore = style({
  flexShrink: 0,
  '@media': {
    // A thumb needs more than a mouse pointer gets by with.
    '(pointer: coarse)': {
      minHeight: 44,
      minWidth: 44,
    },
  },
});
