import {
  bodyEmphasized,
  footnoteRegular,
} from '@toeverything/theme/typography';
import {
  cssVarV2,
  darkCssVariablesV2,
  lightCssVariablesV2,
} from '@toeverything/theme/v2';
import { globalStyle, style } from '@vanilla-extract/css';

import { globalVars } from '../../styles/variables.css';

/** The name in CSS.highlights of the sentence being read. */
export const SENTENCE_HIGHLIGHT = 'read-aloud-sentence';

// The theme's own values rather than its variables: a web view as old as
// Chrome 113 paints nothing for a var() in ::highlight(). In dark mode the
// yellow is close to the page, and the underline is what marks the sentence.
for (const [theme, colors] of [
  ['light', lightCssVariablesV2],
  ['dark', darkCssVariablesV2],
] as const) {
  globalStyle(`[data-theme="${theme}"] *::highlight(${SENTENCE_HIGHLIGHT})`, {
    backgroundColor: colors['--notesgraph-v2-text-highlight-bg-yellow'],
    textDecoration: `underline 2px ${colors['--notesgraph-v2-text-highlight-fg-yellow']}`,
  });
}

// Last in the page and sticky: it floats above the tab bar while the note
// scrolls, and has its own room below the note's last line.
export const card = style({
  position: 'sticky',
  bottom: `calc(${globalVars.appTabSafeArea} + 8px)`,
  zIndex: 1,
  boxSizing: 'border-box',
  width: 'calc(100% - 24px)',
  maxWidth: 440,
  margin: '8px auto',
  padding: '12px 16px',
  borderRadius: 12,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/overlayPanel'),
  color: cssVarV2('text/primary'),
  // It lies over the note's text.
  boxShadow: '0 4px 16px rgba(0, 0, 0, 0.16)',
  selectors: {
    '&[data-hidden="true"]': {
      display: 'none',
    },
  },
});

export const title = style([
  bodyEmphasized,
  {
    margin: 0,
    marginBottom: 4,
  },
]);

export const text = style([
  footnoteRegular,
  {
    margin: 0,
  },
]);

export const progress = style({
  display: 'block',
  width: '100%',
  height: 6,
  margin: '12px 0 4px',
  accentColor: cssVarV2('button/primary'),
});

export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  gap: 8,
  marginTop: 12,
});

export const action = style({
  minHeight: 44,
});

/** Reads as a link in the text, with a thumb-sized area around it. */
export const licenceLink = style([
  footnoteRegular,
  {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: 44,
    padding: 0,
    border: 'none',
    background: 'none',
    color: 'inherit',
    textDecoration: 'underline',
    textUnderlineOffset: 3,
    cursor: 'pointer',
    selectors: {
      '&:active': {
        opacity: 0.6,
      },
      '&:focus-visible': {
        outline: `2px solid ${cssVarV2('button/primary')}`,
        outlineOffset: 2,
      },
    },
  },
]);

export const position = style([
  footnoteRegular,
  {
    textAlign: 'center',
    fontVariantNumeric: 'tabular-nums',
  },
]);

export const controls = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
  marginTop: 4,
});

export const control = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 48,
  height: 48,
  padding: 0,
  border: 'none',
  borderRadius: 12,
  background: 'transparent',
  color: cssVarV2('text/primary'),
  fontSize: 24,
  cursor: 'pointer',
  selectors: {
    '&:hover, &:active': {
      background: cssVarV2('layer/background/hoverOverlay'),
    },
    '&:disabled': {
      opacity: 0.4,
      cursor: 'not-allowed',
      background: 'transparent',
    },
    '&:focus-visible': {
      outline: `2px solid ${cssVarV2('button/primary')}`,
      outlineOffset: 2,
    },
  },
});

export const speed = style([
  control,
  {
    fontSize: 15,
    fontWeight: 600,
    fontVariantNumeric: 'tabular-nums',
  },
]);

// The icon is itself a filled disc, and stands in for the button's.
export const play = style([
  control,
  {
    borderRadius: '50%',
    fontSize: 48,
    color: cssVarV2('button/primary'),
  },
]);

export const licence = style({
  padding: '16px 16px 32px',
  color: cssVarV2('text/primary'),
  // Licence text is there to be read and copied; the app turns selection off.
  userSelect: 'text',
  WebkitUserSelect: 'text',
});

export const licenceHeading = style([
  bodyEmphasized,
  {
    margin: '24px 0 4px',
    selectors: {
      '&:first-child': {
        marginTop: 0,
      },
    },
  },
]);

export const licenceText = style([
  footnoteRegular,
  {
    marginTop: 12,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  },
]);
