import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { keyframes, style } from '@vanilla-extract/css';

export const wrap = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
});

/** Wide plans scroll sideways inside the row, not the page. */
export const scroll = style({
  overflowX: 'auto',
  padding: '6px 2px 8px',
});

export const canvas = style({
  position: 'relative',
});

export const edges = style({
  position: 'absolute',
  inset: 0,
  overflow: 'visible',
  pointerEvents: 'none',
});

export const edge = style({
  fill: 'none',
  stroke: cssVarV2('layer/insideBorder/border'),
  strokeWidth: 1.5,
  selectors: {
    // The work has passed along it.
    '&[data-done]': { stroke: cssVarV2('status/success') },
    '&[data-kind="back"]': {
      strokeDasharray: '4 4',
      stroke: cssVarV2('text/tertiary'),
    },
    // Work was sent back along it.
    '&[data-kind="back"][data-used]': { stroke: cssVarV2('status/error') },
  },
});

export const arrow = style({
  fill: cssVarV2('text/tertiary'),
});

const pulse = keyframes({
  '0%, 100%': { opacity: 1 },
  '50%': { opacity: 0.45 },
});

export const node = style({
  position: 'absolute',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'center',
  gap: 2,
  padding: '6px 10px',
  borderRadius: 10,
  border: `1.5px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/primary'),
  color: cssVarV2('text/primary'),
  textAlign: 'left',
  cursor: 'pointer',
  overflow: 'hidden',
  selectors: {
    '&:hover': { background: cssVarV2('layer/background/hoverOverlay') },
    '&:focus-visible': {
      outline: `2px solid ${cssVarV2('button/primary')}`,
      outlineOffset: 2,
    },
    // A gate is the person's, not an agent's: a rounder box.
    '&[data-kind="gate"]': { borderRadius: 999, padding: '6px 18px' },
    '&[data-status="pending"]': { opacity: 0.7 },
    '&[data-status="running"]': { borderColor: cssVarV2('button/primary') },
    '&[data-status="waiting"]': {
      borderColor: cssVarV2('button/primary'),
      background: cssVarV2('layer/background/secondary'),
    },
    '&[data-status="done"]': { borderColor: cssVarV2('status/success') },
    '&[data-status="failed"]': { borderColor: cssVarV2('status/error') },
    '&[data-status="skipped"]': { opacity: 0.45, borderStyle: 'dashed' },
    '&[data-selected]': {
      boxShadow: `0 0 0 2px ${cssVarV2('button/primary')}`,
    },
  },
});

export const nodeHead = style({
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minWidth: 0,
});

export const nodeMark = style({
  flexShrink: 0,
  width: 12,
  textAlign: 'center',
  fontSize: cssVar('fontXs'),
  selectors: {
    '&[data-status="running"]': {
      color: cssVarV2('button/primary'),
      animation: `${pulse} 1.4s ease-in-out infinite`,
      '@media': {
        '(prefers-reduced-motion: reduce)': { animation: 'none' },
      },
    },
    '&[data-status="waiting"]': { color: cssVarV2('button/primary') },
    '&[data-status="done"]': { color: cssVarV2('status/success') },
    '&[data-status="failed"]': { color: cssVarV2('status/error') },
  },
});

export const nodeId = style({
  flex: 1,
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
});

export const nodeNote = style({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  paddingLeft: 18,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const legend = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: 12,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
});

export const detail = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '10px 12px',
  borderRadius: 10,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/secondary'),
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const detailTitle = style({
  fontSize: cssVar('fontSm'),
  fontWeight: 600,
  color: cssVarV2('text/primary'),
});

export const detailError = style({
  color: cssVarV2('status/error'),
  whiteSpace: 'pre-wrap',
});

export const detailDocument = style({
  margin: 0,
  maxHeight: 320,
  overflow: 'auto',
  padding: 10,
  borderRadius: 8,
  background: cssVarV2('layer/background/primary'),
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  fontFamily: 'inherit',
  lineHeight: 1.5,
  color: cssVarV2('text/primary'),
});
