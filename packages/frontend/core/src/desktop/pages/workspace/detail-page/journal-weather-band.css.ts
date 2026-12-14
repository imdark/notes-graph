import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { createVar, globalStyle, style } from '@vanilla-extract/css';

const narrow = 'screen and (max-width: 640px)';

export const skyTop = createVar();
export const skyBottom = createVar();

/**
 * The row of what to wear, and the gap above it: the band grows by this much
 * when it has one, and its sky stays solid that much further down.
 */
const WEAR_ROW = 34;

/**
 * Not a card: a sky across the top of the page that fades out into it. The
 * band is taller than its text, and its lower part, already nearly gone,
 * lies under whatever the page has next.
 */
export const band = style({
  position: 'relative',
  width: '100%',
  height: 148,
  marginBottom: -28,
  flexShrink: 0,
  // Above it nothing; under it the page's own sections, which stay usable.
  pointerEvents: 'none',
  selectors: {
    '&[data-outfit]': { height: 148 + WEAR_ROW },
  },
  '@media': {
    [narrow]: {
      height: 116,
      marginBottom: -24,
      selectors: {
        '&[data-outfit]': { height: 116 + WEAR_ROW },
      },
    },
  },
});

/** The sky's fade, in px: solid down to `solid`, gone by `gone`. */
const fade = (solid: number, gone: number) =>
  `linear-gradient(to bottom, #000 0, #000 ${solid}px, transparent ${gone}px)`;
/** The shade behind the text, in px: full down to `hold`, gone by `gone`. */
const shadeTo = (hold: number, gone: number) =>
  `linear-gradient(to bottom, rgba(8,14,30,0.5) 0, rgba(8,14,30,0.5) ${hold}px, rgba(8,14,30,0) ${gone}px)`;
const withOutfit = `${band}[data-outfit] &`;

// A local workspace's warning bar lies over the top of the page (it is
// absolute, so it pushes nothing down). The sky starts under it, not behind.
globalStyle(`[data-testid="local-demo-tips"] ~ * ${band}`, {
  marginTop: 52,
});

export const sky = style({
  position: 'absolute',
  inset: 0,
  background: `linear-gradient(to bottom, ${skyTop}, ${skyBottom})`,
  maskImage: 'linear-gradient(to bottom, #000 0%, #000 40%, transparent 82%)',
  WebkitMaskImage:
    'linear-gradient(to bottom, #000 0%, #000 40%, transparent 82%)',
  // With what to wear: the same fade, a row lower (40% and 82% of the band
  // without it, plus the row).
  selectors: {
    [withOutfit]: {
      maskImage: fade(59 + WEAR_ROW, 121 + WEAR_ROW),
      WebkitMaskImage: fade(59 + WEAR_ROW, 121 + WEAR_ROW),
    },
  },
  '@media': {
    [narrow]: {
      selectors: {
        [withOutfit]: {
          maskImage: fade(46 + WEAR_ROW, 95 + WEAR_ROW),
          WebkitMaskImage: fade(46 + WEAR_ROW, 95 + WEAR_ROW),
        },
      },
    },
  },
});

export const canvas = style({
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  // The scene places its sun by the canvas height: kept as without the row,
  // the day's sun stays above the row's text instead of behind it.
  selectors: {
    [withOutfit]: { height: `calc(100% - ${WEAR_ROW}px)` },
  },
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
    'linear-gradient(to bottom, rgba(8,14,30,0.5) 0%, rgba(8,14,30,0.42) 46%, rgba(8,14,30,0) 76%)',
  pointerEvents: 'none',
  // With what to wear: at full strength down past the row, whose small text
  // can lie over a pale cloud or the low sun of dawn and dusk.
  selectors: {
    [withOutfit]: { background: shadeTo(66 + WEAR_ROW, 112 + WEAR_ROW) },
  },
  '@media': {
    [narrow]: {
      selectors: {
        [withOutfit]: { background: shadeTo(50 + WEAR_ROW, 88 + WEAR_ROW) },
      },
    },
  },
});

export const content = style({
  position: 'relative',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: '6px 20px',
  width: '100%',
  maxWidth: cssVar('--notesgraph-editor-width'),
  margin: '0 auto',
  padding: `16px ${cssVar('--notesgraph-editor-side-padding', '24')} 0`,
  boxSizing: 'border-box',
  color: '#fff',
  textShadow: '0 1px 2px rgba(0,0,0,0.55), 0 2px 10px rgba(0,0,0,0.4)',
  '@media': {
    [narrow]: { padding: '10px 16px 0', gap: '6px 12px' },
  },
});

/** The weather and its next hours: one button that opens the whole day. */
export const weather = style({
  display: 'flex',
  alignItems: 'flex-start',
  gap: 20,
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
    [narrow]: { gap: 12 },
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

/**
 * What to wear: a row of its own under the weather, the band's full width,
 * so a phone has room for the line. It opens the same day as the weather.
 */
export const wear = style({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  gap: 10,
  // Its own line, as wide as the band's text with the hover edge outside it.
  flex: '1 0 calc(100% + 12px)',
  minWidth: 0,
  height: 28,
  margin: '0 -6px',
  padding: '0 6px',
  boxSizing: 'border-box',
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
  // Drawn 28px high; a finger gets 44.
  '::after': {
    content: '""',
    position: 'absolute',
    inset: '-8px 0',
  },
  selectors: {
    '&:hover, &[data-state="open"]': { background: 'rgba(0,0,0,0.18)' },
    '&:active': { background: 'rgba(0,0,0,0.28)' },
    '&:focus-visible': { outline: '2px solid #fff', outlineOffset: 2 },
  },
});

export const wearIcons = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexShrink: 0,
  // SVG takes no text shadow: the same lift, so a white outline holds over
  // a pale cloud.
  filter:
    'drop-shadow(0 1px 1px rgba(0,0,0,0.55)) drop-shadow(0 2px 6px rgba(0,0,0,0.3))',
});

export const wearGroup = style({
  display: 'flex',
  gap: 2,
});

export const wearLine = style({
  minWidth: 0,
  fontSize: cssVar('fontSm'),
  fontWeight: 500,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  '@media': {
    [narrow]: { fontSize: cssVar('fontXs') },
  },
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

export const wearPanel = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: '0 8px 10px',
  marginBottom: 4,
  borderBottom: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
});

export const wearAdvice = style({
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
