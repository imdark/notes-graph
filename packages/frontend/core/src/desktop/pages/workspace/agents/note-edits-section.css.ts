import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  minWidth: 0,
  padding: 12,
  borderRadius: 12,
  border: `1px solid ${cssVarV2('button/primary')}`,
  background: cssVarV2('layer/background/primary'),
});

export const cardHead = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  minWidth: 0,
});

export const cardTitle = style({
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
  color: cssVarV2('text/primary'),
  overflowWrap: 'anywhere',
});

export const meta = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const reason = style({
  margin: 0,
  fontSize: cssVar('fontSm'),
  lineHeight: 1.5,
  color: cssVarV2('text/primary'),
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  userSelect: 'text',
  WebkitUserSelect: 'text',
});

/** Up to 200 edits, so the answer buttons stay on screen below them. */
export const edits = style({
  display: 'flex',
  flexDirection: 'column',
  margin: 0,
  padding: 0,
  listStyle: 'none',
  maxHeight: '50vh',
  overflowY: 'auto',
  // The app-wide styles hide scrollbars; a long list has to show there is more.
  scrollbarWidth: 'thin',
  borderTop: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderBottom: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
});

export const edit = style({
  display: 'flex',
  alignItems: 'flex-start',
  gap: 10,
  padding: '8px 2px',
  selectors: {
    '& + &': {
      borderTop: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
    },
  },
});

/** The tick's whole hit area: a finger's size on a touch screen. */
export const tick = style({
  display: 'flex',
  flexShrink: 0,
  padding: '3px 2px',
  cursor: 'pointer',
  '@media': {
    '(pointer: coarse)': { padding: 13, margin: '-8px 0' },
  },
});

export const tickAll = style({
  display: 'inline-flex',
  alignItems: 'center',
  alignSelf: 'flex-start',
  gap: 10,
  padding: '0 4px',
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
  cursor: 'pointer',
  '@media': {
    '(pointer: coarse)': { minHeight: 44, padding: '0 13px' },
  },
});

/** The app-wide styles take the native look and focus ring off every input. */
export const box = style({
  appearance: 'auto',
  width: 16,
  height: 16,
  margin: 0,
  flexShrink: 0,
  accentColor: cssVarV2('button/primary'),
  cursor: 'pointer',
  ':focus-visible': {
    outline: `2px solid ${cssVarV2('button/primary')}`,
    outlineOffset: 2,
  },
});

export const editText = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 2,
  flex: 1,
  minWidth: 0,
  fontSize: cssVar('fontSm'),
  lineHeight: 1.5,
  color: cssVarV2('text/primary'),
  overflowWrap: 'anywhere',
});

export const noteLink = style({
  display: 'inline',
  padding: 0,
  border: 'none',
  background: 'transparent',
  font: 'inherit',
  fontSize: cssVar('fontXs'),
  textAlign: 'left',
  color: cssVarV2('text/link'),
  overflowWrap: 'anywhere',
  cursor: 'pointer',
  selectors: { '&:hover': { textDecoration: 'underline' } },
});

export const change = style({
  whiteSpace: 'pre-wrap',
  userSelect: 'text',
  WebkitUserSelect: 'text',
});

export const before = style({
  color: cssVarV2('text/secondary'),
  textDecoration: 'line-through',
});

export const after = style({
  fontWeight: 500,
  textDecoration: 'none',
});

export const outcome = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
  selectors: {
    '&[data-status="failed"]': { color: cssVarV2('status/error') },
  },
});

export const error = style({
  margin: 0,
  fontSize: cssVar('fontSm'),
  lineHeight: 1.5,
  color: cssVarV2('status/error'),
  overflowWrap: 'anywhere',
});

/** A button a finger can hit: approving and rejecting sit side by side. */
export const press = style({
  '@media': { '(pointer: coarse)': { minHeight: 44 } },
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
});

export const row = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: '10px 12px',
  selectors: {
    '& + &': {
      borderTop: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
    },
  },
});

export const rowHead = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  minWidth: 0,
});

export const rowToggle = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  flex: 1,
  minWidth: 0,
  padding: 0,
  border: 'none',
  background: 'transparent',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
});
