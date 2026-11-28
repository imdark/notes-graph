import { cssVar } from '@toeverything/theme';
import { style } from '@vanilla-extract/css';

export const errorMessage = style({
  color: cssVar('errorColor'),
});

/** Start and end side by side; they wrap under each other on a narrow dialog. */
export const timeRange = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
  color: cssVar('textSecondaryColor'),
});

/** Wide enough for four digits and the spinner, no wider. */
export const limitInput = style({
  width: 88,
});
