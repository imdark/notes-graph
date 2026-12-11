import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { createVar, globalStyle, style } from '@vanilla-extract/css';

const narrow = 'screen and (max-width: 640px)';

export const skyTop = createVar();
export const skyBottom = createVar();

/**
 * Not a card: a sky across the top of the page that fades out into it. The
 * band is taller than its text, and its lower part, already nearly gone,
 * lies under whatever the page has next.
 */
export const band = style({
  position: 'relative',
  width: '100%',
  height: 148,
  marginBottom: -56,
  flexShrink: 0,
  // Above it nothing; under it the page's own sections, which stay usable.
  pointerEvents: 'none',
  '@media': {
    [narrow]: { height: 116, marginBottom: -44 },
  },
});

// A local workspace's warning bar lies over the top of the page (it is
// absolute, so it pushes nothing down). The sky starts under it, not behind.
globalStyle(`[data-testid="local-demo-tips"] ~ * ${band}`, {
  marginTop: 52,
});

export const sky = style({
  position: 'absolute',
  inset: 0,
  background: `linear-gradient(to bottom, ${skyTop}, ${skyBottom})`,
  maskImage: 'linear-gradient(to bottom, #000 0%, #000 34%, transparent 100%)',
  WebkitMaskImage:
    'linear-gradient(to bottom, #000 0%, #000 34%, transparent 100%)',
});

export const canvas = style({
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
});

/**
 * The text is white, and a daytime cloud is pale: the sky is shaded where
 * the text lies, strongest at the top and gone before the sky itself fades,
 * so the words read over the brightest cloud.
 */
export const shade = style({
  position: 'absolute',
  inset: 0,
  background:
    'linear-gradient(to bottom, rgba(8,14,30,0.5) 0%, rgba(8,14,30,0.42) 45%, rgba(8,14,30,0) 85%)',
  pointerEvents: 'none',
});

export const content = style({
  position: 'relative',
  display: 'flex',
  alignItems: 'flex-start',
  gap: 20,
  width: '100%',
  maxWidth: cssVar('--notesgraph-editor-width'),
  margin: '0 auto',
  padding: `16px ${cssVar('--notesgraph-editor-side-padding', '24')} 0`,
  boxSizing: 'border-box',
  color: '#fff',
  textShadow: '0 1px 2px rgba(0,0,0,0.55), 0 2px 10px rgba(0,0,0,0.4)',
  '@media': {
    [narrow]: { padding: '10px 16px 0', gap: 12 },
  },
});

export const now = style({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  minWidth: 0,
  pointerEvents: 'auto',
});

export const temperature = style({
  fontSize: 40,
  lineHeight: '44px',
  fontWeight: 300,
  letterSpacing: '-0.02em',
  '@media': {
    [narrow]: { fontSize: 32, lineHeight: '36px' },
  },
});

export const words = style({
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
});

export const condition = style({
  fontSize: cssVar('fontBase'),
  fontWeight: 600,
  whiteSpace: 'nowrap',
});

export const detail = style({
  fontSize: cssVar('fontXs'),
  opacity: 0.92,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const hours = style({
  display: 'flex',
  gap: 14,
  marginLeft: 'auto',
  pointerEvents: 'auto',
  '@media': {
    // A phone has room for the day, not for its hours.
    'screen and (max-width: 520px)': { display: 'none' },
  },
});

export const hour = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: 1,
  fontSize: cssVar('fontXs'),
  lineHeight: '16px',
});

export const hourTime = style({ opacity: 0.85 });
export const hourTemp = style({ fontWeight: 600 });

export const place = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  maxWidth: 180,
  marginLeft: 'auto',
  padding: '3px 8px',
  border: 'none',
  borderRadius: 999,
  background: 'rgba(0,0,0,0.3)',
  color: 'inherit',
  textShadow: 'inherit',
  fontSize: cssVar('fontXs'),
  lineHeight: '18px',
  cursor: 'pointer',
  pointerEvents: 'auto',
  selectors: {
    // Beside the hours it needs no pushing of its own.
    [`${hours} + &`]: { marginLeft: 0 },
    '&:hover': { background: 'rgba(0,0,0,0.45)' },
    '&:focus-visible': { outline: '2px solid #fff', outlineOffset: 2 },
  },
  '@media': {
    'screen and (max-width: 520px)': {
      selectors: { [`${hours} + &`]: { marginLeft: 'auto' } },
    },
    [narrow]: { maxWidth: 130 },
  },
});

export const placeName = style({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const note = style({
  fontSize: cssVar('fontSm'),
  pointerEvents: 'auto',
});

/* The settings, in a popover over the page: the page's own colours. */

export const panel = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  width: 280,
  maxWidth: '80vw',
  padding: 12,
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/primary'),
});

export const panelLabel = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const panelRow = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
});

export const search = style({
  width: '100%',
  height: 32,
  padding: '0 10px',
  boxSizing: 'border-box',
  borderRadius: 8,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/primary'),
  color: 'inherit',
  fontSize: 'inherit',
  selectors: {
    '&:focus': { outline: 'none', borderColor: cssVarV2('button/primary') },
  },
});

export const results = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  maxHeight: 180,
  overflowY: 'auto',
});

export const result = style({
  padding: '6px 8px',
  border: 'none',
  borderRadius: 6,
  background: 'transparent',
  color: 'inherit',
  fontSize: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
  selectors: {
    '&:hover, &:focus-visible': {
      background: cssVarV2('layer/background/hoverOverlay'),
      outline: 'none',
    },
  },
});

export const units = style({
  display: 'inline-flex',
  padding: 2,
  borderRadius: 8,
  background: cssVarV2('layer/background/secondary'),
});

export const unit = style({
  minWidth: 44,
  padding: '3px 8px',
  border: 'none',
  borderRadius: 6,
  background: 'transparent',
  color: cssVarV2('text/secondary'),
  fontSize: cssVar('fontXs'),
  cursor: 'pointer',
  selectors: {
    '&[data-active]': {
      background: cssVarV2('layer/background/primary'),
      color: cssVarV2('text/primary'),
      boxShadow: '0 1px 2px rgba(0,0,0,0.12)',
    },
    '&:focus-visible': {
      outline: `2px solid ${cssVarV2('button/primary')}`,
      outlineOffset: 1,
    },
  },
});

export const hide = style({
  alignSelf: 'flex-start',
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: cssVarV2('text/secondary'),
  fontSize: cssVar('fontXs'),
  cursor: 'pointer',
  selectors: {
    '&:hover': { color: cssVarV2('text/primary'), textDecoration: 'underline' },
  },
});

export const panelNote = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
});
