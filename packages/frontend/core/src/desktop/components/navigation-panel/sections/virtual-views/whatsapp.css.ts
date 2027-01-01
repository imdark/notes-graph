import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const hint = style({
  fontSize: 12,
  lineHeight: '18px',
  color: cssVarV2.text.secondary,
});

export const select = style({
  width: '100%',
  padding: '6px 8px',
  fontSize: 14,
  borderRadius: 8,
  border: `1px solid ${cssVarV2.layer.insideBorder.border}`,
  background: cssVarV2.layer.background.primary,
  color: cssVarV2.text.primary,
});

export const messages = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  maxHeight: '60vh',
  overflowY: 'auto',
  padding: '4px 2px',
});

export const message = style({
  maxWidth: '80%',
  alignSelf: 'flex-start',
  padding: '6px 10px',
  borderRadius: 10,
  fontSize: 14,
  lineHeight: '20px',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  background: cssVarV2.layer.background.secondary,
  color: cssVarV2.text.primary,
  selectors: {
    '&[data-from-me="true"]': {
      alignSelf: 'flex-end',
      background: cssVarV2.layer.background.hoverOverlay,
    },
    '&[data-system="true"]': {
      alignSelf: 'center',
      background: 'transparent',
      fontSize: 12,
      color: cssVarV2.text.secondary,
    },
  },
});

export const meta = style({
  fontSize: 11,
  color: cssVarV2.text.secondary,
  marginBottom: 2,
});

export const status = style({
  fontSize: 13,
  color: cssVarV2.text.secondary,
  padding: '12px 0',
});

export const error = style({
  fontSize: 13,
  color: cssVarV2.status.error,
  padding: '12px 0',
  whiteSpace: 'pre-wrap',
});

export const noteSync = style({
  marginTop: 12,
  paddingTop: 12,
  borderTop: `1px solid ${cssVarV2.layer.insideBorder.border}`,
});

export const noteSyncRow = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  minHeight: 32,
  marginBottom: 4,
});

export const noteSyncSwitch = style({
  gap: 10,
  fontSize: 14,
  color: cssVarV2.text.primary,
  cursor: 'pointer',
  borderRadius: 8,
  selectors: {
    // The shared Switch hides its checkbox, so the label shows the focus.
    '&:has(:focus-visible)': {
      outline: `2px solid ${cssVarV2.button.primary}`,
      outlineOffset: 4,
    },
  },
});
