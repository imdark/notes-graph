import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { createVar, globalStyle, style } from '@vanilla-extract/css';

const narrow = 'screen and (max-width: 640px)';
const subgrid = '(grid-template-columns: subgrid)';

export const skyTop = createVar();
export const skyBottom = createVar();

/**
 * Not a card: a sky across the top of the page that fades out into it. The
 * band is taller than its text, and its lower part, already nearly gone,
 * lies under whatever the page has next. It grows with its text (what to
 * wear is a second row), and the fade is measured from its bottom, so the
 * text always sits on the sky, not on the fade.
 */
export const band = style({
  position: 'relative',
  width: '100%',
  minHeight: 148,
  paddingBottom: 82,
  boxSizing: 'border-box',
  marginBottom: -28,
  flexShrink: 0,
  // Above it nothing; under it the page's own sections, which stay usable.
  pointerEvents: 'none',
  '@media': {
    [narrow]: { minHeight: 116, paddingBottom: 70, marginBottom: -24 },
  },
});

// A local workspace's warning bar lies over the top of the page (it is
// absolute, so it pushes nothing down). The sky starts under it, not behind.
globalStyle(`[data-testid="local-demo-tips"] ~ * ${band}`, {
  marginTop: 52,
});

const fade = (solid: number, gone: number) =>
  `linear-gradient(to bottom, #000 0, #000 calc(100% - ${solid}px), transparent calc(100% - ${gone}px))`;

export const sky = style({
  position: 'absolute',
  inset: 0,
  background: `linear-gradient(to bottom, ${skyTop}, ${skyBottom})`,
  maskImage: fade(89, 27),
  WebkitMaskImage: fade(89, 27),
  '@media': {
    [narrow]: { maskImage: fade(70, 21), WebkitMaskImage: fade(70, 21) },
  },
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
const shading = (strong: number, gone: number) =>
  `linear-gradient(to bottom, rgba(8,14,30,0.5) 0, rgba(8,14,30,0.42) calc(100% - ${strong}px), rgba(8,14,30,0) calc(100% - ${gone}px))`;

export const shade = style({
  position: 'absolute',
  inset: 0,
  background: shading(80, 36),
  pointerEvents: 'none',
  '@media': {
    [narrow]: { background: shading(63, 28) },
  },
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
    [narrow]: {
      padding: '10px 16px 0',
      gap: 12,
      // A phone is too narrow to write what to wear beside the place: the
      // weather takes the band's whole width, the place lies over its top
      // right, and the weather's top row keeps clear of it (a subgrid).
      '@supports': {
        [subgrid]: {
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) auto',
          alignItems: 'start',
        },
      },
    },
  },
});

/**
 * The weather, its next hours and what to wear: one button that opens the
 * whole day.
 */
export const weather = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  flex: 1,
  minWidth: 0,
  margin: '-4px -6px',
  padding: '4px 6px',
  border: 'none',
  borderRadius: 8,
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'left',
  textShadow: 'inherit',
  cursor: 'pointer',
  pointerEvents: 'auto',
  WebkitTapHighlightColor: 'transparent',
  selectors: {
    '&:hover, &[data-state="open"]': { background: 'rgba(0,0,0,0.18)' },
    '&:active': { background: 'rgba(0,0,0,0.28)' },
    '&:focus-visible': { outline: '2px solid #fff', outlineOffset: 2 },
  },
  '@media': {
    [narrow]: {
      gap: 6,
      '@supports': {
        [subgrid]: {
          display: 'grid',
          gridColumn: '1 / -1',
          gridRow: '1',
          gridTemplateColumns: 'subgrid',
        },
      },
    },
  },
});

export const weatherTop = style({
  display: 'flex',
  alignItems: 'flex-start',
  gap: 20,
  minWidth: 0,
  '@media': {
    [narrow]: {
      gap: 12,
      '@supports': { [subgrid]: { gridColumn: '1' } },
    },
  },
});

export const now = style({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  minWidth: 0,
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
  '@media': {
    // A phone has room for the day, not for its hours: a tap opens them.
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

/** What to wear: the garments drawn, then the advice in a few words. */
export const outfit = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  minWidth: 0,
  fontSize: cssVar('fontXs'),
  lineHeight: '16px',
  fontWeight: 500,
  '@media': {
    [narrow]: { '@supports': { [subgrid]: { gridColumn: '1 / -1' } } },
  },
});

export const outfitIcons = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexShrink: 0,
});

export const outfitGroup = style({
  display: 'flex',
  alignItems: 'center',
  gap: 2,
});

/** Drawn in the text's white, with the text's shadow to read over clouds. */
export const outfitIcon = style({
  display: 'block',
  width: 20,
  height: 20,
  filter:
    'drop-shadow(0 1px 1px rgba(0,0,0,0.5)) drop-shadow(0 1px 4px rgba(0,0,0,0.3))',
});

export const outfitLine = style({ minWidth: 0 });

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
    '&:hover': { background: 'rgba(0,0,0,0.45)' },
    '&:focus-visible': { outline: '2px solid #fff', outlineOffset: 2 },
  },
  '@media': {
    [narrow]: {
      maxWidth: 130,
      '@supports': {
        [subgrid]: { gridColumn: '2', gridRow: '1', position: 'relative' },
      },
    },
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

/* The day hour by hour, in a popover: the page's own colours. */

export const dayPanel = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  width: 300,
  maxWidth: 'calc(100vw - 32px)',
  padding: 4,
  boxSizing: 'border-box',
  color: cssVarV2('text/primary'),
});

export const wear = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '4px 8px 10px',
  borderBottom: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
});

export const wearAdvice = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
});

export const wearIcon = style({
  display: 'block',
  width: 22,
  height: 22,
  color: cssVarV2('text/primary'),
});

export const wearLine = style({
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
});

export const wearReasons = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  margin: 0,
  padding: 0,
  listStyle: 'none',
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const dayList = style({
  position: 'relative',
  maxHeight: 'min(384px, 55vh)',
  margin: 0,
  padding: 0,
  listStyle: 'none',
  overflowY: 'auto',
  overscrollBehavior: 'contain',
});

export const dayRow = style({
  display: 'grid',
  gridTemplateColumns: '52px 22px 1fr auto 40px',
  alignItems: 'center',
  gap: 8,
  height: 36,
  padding: '0 8px',
  borderRadius: 6,
  fontVariantNumeric: 'tabular-nums',
  selectors: {
    '&[data-past]': { color: cssVarV2('text/secondary') },
    '&[data-now]': {
      background: cssVarV2('layer/background/hoverOverlay'),
      fontWeight: 600,
    },
  },
});

export const dayTime = style({ fontSize: cssVar('fontXs') });

export const dayGlyph = style({ textAlign: 'center' });

export const dayWords = style({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const dayWet = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const dayTemp = style({ fontWeight: 600, textAlign: 'right' });

export const panelNote = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
});
