import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const description = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
  margin: '0 0 12px',
});

export const sections = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
});

export const card = style({
  position: 'relative',
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 8,
  padding: '6px 8px',
  background: cssVarV2('layer/background/primary'),
  selectors: {
    '&[data-dragging="true"]': {
      opacity: 0.5,
    },
  },
});

export const cardHeader = style({
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 32,
});

export const cardTitle = style({
  flex: 1,
  minWidth: 0,
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
  color: cssVarV2('text/primary'),
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const titleInput = style({
  flex: 1,
  minWidth: 0,
});

export const builtIn = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
  fontWeight: 400,
  marginLeft: 6,
});

/** Six dots in two columns: the place to grab a row or a section. */
export const grip = style({
  flexShrink: 0,
  width: 10,
  height: 16,
  cursor: 'grab',
  backgroundImage: `radial-gradient(circle, ${cssVarV2('icon/secondary')} 1.2px, transparent 1.5px)`,
  backgroundSize: '5px 5px',
  backgroundPosition: 'center',
  opacity: 0.7,
  selectors: {
    '&:hover': {
      opacity: 1,
    },
  },
});

export const list = style({
  display: 'flex',
  flexDirection: 'column',
  marginTop: 4,
});

export const row = style({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  padding: '2px 4px',
  borderRadius: 6,
  minHeight: 30,
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/primary'),
  selectors: {
    '&:hover': {
      backgroundColor: cssVarV2('layer/background/hoverOverlay'),
    },
    '&[data-dragging="true"]': {
      opacity: 0.5,
    },
  },
});

export const rowIcon = style({
  display: 'flex',
  fontSize: 16,
  color: cssVarV2('icon/primary'),
});

export const rowLabel = style({
  flex: 1,
  minWidth: 0,
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

export const missing = style({
  color: cssVarV2('text/tertiary'),
  fontStyle: 'italic',
});

/**
 * Row and header buttons stay out of the way until the row is hovered or
 * reached with the keyboard.
 */
export const rowActions = style({
  display: 'flex',
  alignItems: 'center',
  gap: 2,
  opacity: 0,
  selectors: {
    [`${row}:hover &, ${row}:focus-within &, ${cardHeader}:hover &, ${cardHeader}:focus-within &`]:
      {
        opacity: 1,
      },
  },
  '@media': {
    '(hover: none)': {
      opacity: 1,
    },
  },
});

export const emptyDrop = style({
  position: 'relative',
  padding: '6px 4px',
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
  borderRadius: 6,
});

export const tail = style({
  position: 'relative',
  height: 8,
});

export const listActions = style({
  display: 'flex',
  gap: 6,
  marginTop: 4,
  flexWrap: 'wrap',
});

export const footer = style({
  display: 'flex',
  gap: 8,
  marginTop: 12,
  flexWrap: 'wrap',
});

/** A section among the top links, set inside their card. */
export const nestedCard = style({
  margin: '4px 0',
  background: cssVarV2('layer/background/secondary'),
});
