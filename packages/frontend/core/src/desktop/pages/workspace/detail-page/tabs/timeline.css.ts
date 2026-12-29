import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const root = style({
  padding: '16px',
  color: cssVarV2('text/primary'),
  fontSize: 14,
  lineHeight: '22px',
});

export const days = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 20,
});

export const day = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
});

export const date = style({
  margin: 0,
  padding: '0 8px',
  fontSize: 12,
  lineHeight: '20px',
  fontWeight: 600,
  color: cssVarV2('text/secondary'),
  fontVariantNumeric: 'tabular-nums',
});

export const entries = style({
  listStyle: 'none',
  margin: 0,
  padding: 0,
});

export const entry = style({
  display: 'block',
  padding: '6px 8px',
  borderRadius: 4,
  color: 'inherit',
  textDecoration: 'none',
  selectors: {
    '&:hover': {
      backgroundColor: cssVarV2('layer/background/hoverOverlay'),
    },
    '&:focus-visible': {
      outline: `2px solid ${cssVarV2('layer/insideBorder/primaryBorder')}`,
      outlineOffset: -2,
    },
  },
});

export const text = style({
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 5,
  overflow: 'hidden',
  overflowWrap: 'anywhere',
  selectors: {
    '[data-kind="earlier"] &': {
      color: cssVarV2('text/secondary'),
    },
  },
});

export const detail = style({
  fontSize: 12,
  lineHeight: '20px',
  color: cssVarV2('text/secondary'),
  overflowWrap: 'anywhere',
});

export const note = style({
  margin: 0,
  padding: '0 8px',
  color: cssVarV2('text/secondary'),
  selectors: {
    '& + &': { marginTop: 8 },
    [`${days} + &`]: { marginTop: 20 },
  },
});
