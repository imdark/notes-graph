import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { createContainer, style } from '@vanilla-extract/css';

const page = createContainer();
const narrow = '(max-width: 720px)';

export const root = style({
  containerName: page,
  containerType: 'inline-size',
  display: 'flex',
  width: '100%',
  height: '100%',
  minHeight: 0,
});

export const list = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  flex: '0 0 260px',
  minWidth: 0,
  overflowY: 'auto',
  padding: '12px 12px 32px',
  borderRight: `0.5px solid ${cssVarV2('layer/insideBorder/border')}`,
  '@container': {
    [`${page} ${narrow}`]: {
      flex: 1,
      borderRight: 'none',
      selectors: { [`${root}[data-opened] &`]: { display: 'none' } },
    },
  },
});

export const filter = style({
  flexShrink: 0,
  marginBottom: 6,
});

export const area = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
});

export const areaTitle = style({
  margin: '14px 8px 4px',
  fontSize: cssVar('fontXs'),
  fontWeight: 500,
  color: cssVarV2('text/tertiary'),
});

export const link = style({
  flexShrink: 0,
  padding: '5px 8px',
  borderRadius: 6,
  fontSize: cssVar('fontSm'),
  lineHeight: '20px',
  color: cssVarV2('text/primary'),
  textDecoration: 'none',
  selectors: {
    '&:hover, &[aria-current]': {
      background: cssVarV2('layer/background/hoverOverlay'),
    },
    '&[aria-current]': { fontWeight: 500 },
    '&:focus-visible': {
      outline: `2px solid ${cssVarV2('button/primary')}`,
      outlineOffset: -2,
    },
  },
  '@container': {
    [`${page} ${narrow}`]: { padding: '11px 8px' },
  },
});

export const quiet = style({
  margin: '14px 8px 0',
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
});

/** Scrolls the note; the note's own styles key on notesgraph-page-viewport. */
export const viewport = style({
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minWidth: 0,
  overflowY: 'auto',
  containerName: 'viewport',
  containerType: 'inline-size',
  '@container': {
    [`${page} ${narrow}`]: {
      selectors: { [`${root}:not([data-opened]) &`]: { display: 'none' } },
    },
  },
});

export const back = style({
  display: 'none',
  alignItems: 'center',
  gap: 4,
  padding: '12px 16px 0',
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/secondary'),
  textDecoration: 'none',
  '@container': {
    [`${page} ${narrow}`]: { display: 'inline-flex' },
  },
});

export const note = style({
  paddingBottom: 100,
});

export const plain = style({
  padding: 24,
  whiteSpace: 'pre-wrap',
  fontSize: cssVar('fontSm'),
});

export const message = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 12,
  maxWidth: 420,
  margin: '15vh auto 0',
  padding: '0 24px',
  fontSize: cssVar('fontSm'),
  lineHeight: 1.5,
  textAlign: 'center',
  color: cssVarV2('text/secondary'),
});
