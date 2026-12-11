import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const run = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '10px 12px',
  selectors: {
    '& + &': {
      borderTop: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
    },
  },
});

/** A plan drawn before it is run. */
export const planDrawn = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: 12,
  borderRadius: 12,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/primary'),
});

export const runHead = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  minWidth: 0,
});

export const runToggle = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flex: 1,
  minWidth: 0,
  padding: 0,
  border: 'none',
  background: 'transparent',
  textAlign: 'left',
  cursor: 'pointer',
  color: cssVarV2('text/primary'),
});

export const runName = style({
  flexShrink: 0,
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
});

export const runGoal = style({
  flex: 1,
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/secondary'),
});

export const runMeta = style({
  flexShrink: 0,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
});

export const status = style({
  flexShrink: 0,
  padding: '0 7px',
  borderRadius: 999,
  fontSize: 11,
  lineHeight: '18px',
  color: cssVarV2('text/secondary'),
  background: cssVarV2('layer/background/secondary'),
  selectors: {
    '&[data-status="waiting"]': {
      color: cssVarV2('button/pureWhiteText'),
      background: cssVarV2('button/primary'),
    },
    '&[data-status="failed"]': { color: cssVarV2('status/error') },
    '&[data-status="done"]': { color: cssVarV2('status/success') },
  },
});

export const steps = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  margin: 0,
  padding: '2px 0 2px 4px',
  listStyle: 'none',
});

export const step = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  gap: 8,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const stepMark = style({
  width: 12,
  textAlign: 'center',
  selectors: {
    '&[data-status="failed"]': { color: cssVarV2('status/error') },
    '&[data-status="done"]': { color: cssVarV2('status/success') },
  },
});

export const stepId = style({
  fontWeight: 600,
  color: cssVarV2('text/primary'),
});

export const stepError = style({
  flexBasis: '100%',
  paddingLeft: 20,
  color: cssVarV2('status/error'),
});

export const gateTitle = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: 8,
  minWidth: 0,
  fontSize: cssVar('fontSm'),
});

export const document = style({
  borderRadius: 8,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  fontSize: cssVar('fontXs'),
});

export const documentName = style({
  padding: '6px 10px',
  cursor: 'pointer',
  fontWeight: 600,
  color: cssVarV2('text/secondary'),
});

export const documentText = style({
  margin: 0,
  padding: '0 10px 10px',
  maxHeight: 360,
  overflow: 'auto',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  fontFamily: 'inherit',
  lineHeight: 1.5,
  color: cssVarV2('text/primary'),
});
