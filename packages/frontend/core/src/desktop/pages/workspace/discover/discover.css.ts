import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

/**
 * How wide the feed runs, one card per row: most of a desktop window rather
 * than a narrow column. The header and interests bar take the same width so
 * they line up with it.
 */
const FEED_WIDTH = 1200;

export const header = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  maxWidth: FEED_WIDTH,
});

export const topicsPicker = style({
  flex: 1,
  minWidth: 0,
  minHeight: 28,
  display: 'flex',
  alignItems: 'center',
  padding: '2px 8px',
  boxSizing: 'border-box',
  border: `1px solid ${cssVarV2.layer.insideBorder.blackBorder}`,
  borderRadius: 8,
  backgroundColor: cssVarV2('input/background'),
  cursor: 'pointer',
  selectors: {
    '&[data-state=open]': {
      borderColor: cssVarV2('button/primary'),
      boxShadow: '0px 0px 0px 2px rgba(30, 150, 235, 0.30)',
    },
  },
});

export const body = style({
  width: '100%',
  height: '100%',
  overflowY: 'auto',
  padding: '8px 24px 48px',
});

export const status = style({
  color: cssVarV2('text/secondary'),
  fontSize: 14,
  padding: '48px 0',
  textAlign: 'center',
});

export const feed = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  maxWidth: FEED_WIDTH,
  margin: '0 auto',
});

export const interests = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  maxWidth: FEED_WIDTH,
  margin: '0 auto 16px',
  fontSize: 13,
  color: cssVarV2('text/secondary'),
});

export const interestsToggle = style({
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  cursor: 'pointer',
  width: 'fit-content',
});

export const interestsGroup = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 6,
});

export const interestsLabel = style({
  fontWeight: 600,
  marginRight: 2,
});

export const interestsBar = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
});

export const interestChip = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 2,
  padding: '2px 4px 2px 10px',
  borderRadius: 999,
  background: cssVarV2('layer/background/secondary'),
  color: cssVarV2('text/primary'),
  whiteSpace: 'nowrap',
});

/** A topic that can be switched to web search and back. */
export const webTopic = style({
  minHeight: 28,
  padding: '2px 10px',
  borderRadius: 999,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: 'transparent',
  color: cssVarV2('text/primary'),
  fontSize: 13,
  whiteSpace: 'nowrap',
  cursor: 'pointer',
  selectors: {
    '&:hover': {
      background: cssVarV2('layer/background/hoverOverlay'),
    },
    '&:focus-visible': {
      outline: `2px solid ${cssVarV2('layer/insideBorder/primaryBorder')}`,
    },
    '&[aria-pressed=true]': {
      borderColor: cssVarV2('button/primary'),
      background: cssVarV2('layer/background/secondary'),
      fontWeight: 600,
    },
  },
});

export const interestRemove = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  // 24px keeps the tap target usable on a phone without growing the chip much.
  width: 24,
  height: 24,
  borderRadius: 999,
  fontSize: 14,
  lineHeight: 1,
  color: cssVarV2('text/secondary'),
  cursor: 'pointer',
  selectors: {
    '&:hover': {
      background: cssVarV2('layer/background/hoverOverlay'),
      color: cssVarV2('text/primary'),
    },
    '&:focus-visible': {
      outline: `2px solid ${cssVarV2('layer/insideBorder/primaryBorder')}`,
    },
  },
});

export const interestAdd = style({
  maxWidth: 240,
});

export const loadMore = style({
  display: 'flex',
  justifyContent: 'center',
  padding: '24px 0 8px',
});

export const card = style({
  display: 'flex',
  flexDirection: 'column',
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 12,
  background: cssVarV2('layer/background/primary'),
  overflow: 'hidden',
  transition: 'border-color .15s, box-shadow .15s',
  selectors: {
    '&:hover': {
      borderColor: cssVarV2('layer/insideBorder/blackBorder'),
    },
  },
});

export const cardImageWrap = style({
  display: 'block',
  width: '100%',
  aspectRatio: '16 / 9',
  // A wide card's picture would otherwise take a whole screen; it crops.
  maxHeight: 400,
  padding: 0,
  border: 'none',
  background: cssVarV2('layer/background/secondary'),
  cursor: 'pointer',
  overflow: 'hidden',
});

export const cardImage = style({
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  display: 'block',
});

export const cardMain = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '14px 16px 10px',
  textAlign: 'left',
  cursor: 'pointer',
  background: 'transparent',
  border: 'none',
  flex: 1,
});

export const cardMeta = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontSize: 12,
  color: cssVarV2('text/secondary'),
});

export const cardSource = style({
  fontWeight: 600,
  color: cssVarV2('text/primary'),
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  maxWidth: 160,
});

export const cardTime = style({
  whiteSpace: 'nowrap',
});

export const cardTopic = style({
  marginLeft: 'auto',
  padding: '1px 8px',
  borderRadius: 999,
  background: cssVarV2('layer/background/secondary'),
  color: cssVarV2('text/secondary'),
  whiteSpace: 'nowrap',
});

export const cardTitle = style({
  fontSize: 15,
  fontWeight: 600,
  lineHeight: 1.35,
  color: cssVarV2('text/primary'),
  display: '-webkit-box',
  WebkitLineClamp: 3,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
});

export const cardSnippet = style({
  fontSize: 13,
  lineHeight: 1.4,
  color: cssVarV2('text/secondary'),
  display: '-webkit-box',
  WebkitLineClamp: 2,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
});

export const cardActions = style({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: 4,
  padding: '0 12px 12px',
});

/** "Why this?": the reasons a story is in the feed, under it. */
export const cardWhy = style({
  margin: '0 16px 8px',
  padding: '8px 12px 8px 28px',
  borderRadius: 8,
  background: cssVarV2('layer/background/secondary'),
  color: cssVarV2('text/secondary'),
  fontSize: 13,
  lineHeight: '20px',
});

/** The offer to stop following an interest whose stories keep being dismissed. */
export const dropSuggestion = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  maxWidth: FEED_WIDTH,
  margin: '0 auto 12px',
  padding: '8px 12px',
  borderRadius: 8,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  color: cssVarV2('text/secondary'),
  fontSize: 13,
});
