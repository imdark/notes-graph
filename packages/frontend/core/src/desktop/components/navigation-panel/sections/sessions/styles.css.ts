import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const row = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: 6,
  minWidth: 0,
  width: '100%',
});

export const title = style({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const detail = style({
  marginLeft: 'auto',
  flexShrink: 0,
  maxWidth: '50%',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
});

/** The machine a run of rows is on. */
export const group = style({
  padding: '6px 8px 2px',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: cssVar('fontXs'),
  fontWeight: 500,
  color: cssVarV2('text/secondary'),
});

/** A one-line text field of the start dialog, matching its selects. */
export const input = style({
  fontFamily: 'inherit',
  fontSize: cssVar('fontSm'),
  lineHeight: 1.6,
  color: cssVarV2('text/primary'),
  background: cssVarV2('layer/background/primary'),
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 8,
  padding: '6px 10px',
  selectors: {
    '&:focus': {
      outline: 'none',
      borderColor: cssVarV2('button/primary'),
    },
  },
});
