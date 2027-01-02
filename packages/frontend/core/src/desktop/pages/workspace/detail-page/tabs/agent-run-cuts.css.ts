import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const board = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  minWidth: 0,
});

/** Not the shared `hint` style, whose grey is under 4.5:1 on the dialog. */
export const summary = style({
  margin: 0,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

/** As tall as its video, up to where it would push the strip off the screen. */
export const player = style({
  width: '100%',
  aspectRatio: 'auto 16 / 9',
  maxHeight: 'min(40vh, 360px)',
  objectFit: 'contain',
  borderRadius: 6,
  background: cssVarV2('layer/background/secondary'),
});

/** One row, in the order the cuts play; it scrolls inside the dialog. */
export const strip = style({
  display: 'flex',
  gap: 8,
  margin: 0,
  // Room for the focus ring, which the scroll box would cut off.
  padding: '4px 4px 12px',
  listStyle: 'none',
  overflowX: 'auto',
  overscrollBehaviorX: 'contain',
});

export const item = style({
  display: 'flex',
  flex: '0 0 176px',
  minWidth: 0,
});

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  width: '100%',
  padding: 8,
  border: 'none',
  borderRadius: 8,
  // An inner shadow as the border, so the current card's thicker one
  // doesn't move what is in it.
  boxShadow: `inset 0 0 0 1px ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/primary'),
  color: cssVarV2('text/primary'),
  fontFamily: 'inherit',
  fontSize: cssVar('fontXs'),
  lineHeight: 1.5,
  textAlign: 'left',
  overflowWrap: 'anywhere',
  cursor: 'pointer',
  ':hover': {
    background: cssVarV2('layer/background/hoverOverlay'),
  },
  ':active': {
    background: cssVarV2('layer/background/secondary'),
  },
  ':focus-visible': {
    outline: `2px solid ${cssVar('primaryColor')}`,
    outlineOffset: 2,
  },
  ':disabled': {
    background: cssVarV2('layer/background/primary'),
    cursor: 'not-allowed',
  },
});

export const currentCard = style({
  boxShadow: `inset 0 0 0 2px ${cssVar('primaryColor')}`,
});

export const thumbnail = style({
  width: '100%',
  aspectRatio: '16 / 9',
  objectFit: 'contain',
  borderRadius: 4,
  background: cssVarV2('layer/background/secondary'),
});

export const beat = style({
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
});

export const source = style({
  color: cssVarV2('text/secondary'),
});

export const time = style({
  color: cssVarV2('text/secondary'),
  fontVariantNumeric: 'tabular-nums',
});

export const reason = style({
  marginTop: 4,
});
