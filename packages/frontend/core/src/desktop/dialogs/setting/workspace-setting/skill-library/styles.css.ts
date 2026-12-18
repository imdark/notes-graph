import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import { style } from '@vanilla-extract/css';

export const importRow = style({
  display: 'flex',
  gap: 8,
  alignItems: 'center',
});

export const importInput = style({
  flex: 1,
  minWidth: 0,
});

export const previewList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  padding: '10px 12px',
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 8,
});

export const previewItem = style({
  display: 'flex',
  alignItems: 'flex-start',
  gap: 8,
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/primary'),
});

export const kindBadge = style({
  fontSize: cssVar('fontXs'),
  padding: '0 6px',
  borderRadius: 4,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  color: cssVarV2('text/secondary'),
  whiteSpace: 'nowrap',
});

export const state = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
  whiteSpace: 'nowrap',
});

export const stateFailed = style({
  color: cssVarV2('status/error'),
});

export const details = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  padding: '4px 12px 14px 12px',
  borderBottom: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/primary'),
  selectors: {
    '&:last-child': { borderBottom: 'none' },
  },
});

export const section = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
});

export const sectionTitle = style({
  fontSize: cssVar('fontXs'),
  fontWeight: 600,
  color: cssVarV2('text/secondary'),
});

export const facts = style({
  display: 'grid',
  gridTemplateColumns: 'max-content 1fr',
  columnGap: 12,
  rowGap: 2,
});

export const code = style({
  fontFamily: cssVar('fontMonoFamily'),
  fontSize: cssVar('fontXs'),
  wordBreak: 'break-all',
});

export const permission = style({
  display: 'flex',
  alignItems: 'center',
  gap: 6,
});

export const muted = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const error = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('status/error'),
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  alignItems: 'center',
});

export const link = style({
  color: cssVarV2('text/link'),
  textDecoration: 'none',
  ':hover': { textDecoration: 'underline' },
});
