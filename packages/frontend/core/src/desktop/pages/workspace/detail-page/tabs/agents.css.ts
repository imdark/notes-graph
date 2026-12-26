import { cssVar } from '@toeverything/theme';
import { cssVarV2 } from '@toeverything/theme/v2';
import {
  fallbackVar,
  globalStyle,
  keyframes,
  style,
} from '@vanilla-extract/css';

import { globalVars } from '../../../../../mobile/styles/variables.css';

/**
 * Text a person may want to copy: a run's log, answer, details and errors.
 * The mobile app turns selection off app-wide (mobile/styles/mobile.css.ts),
 * so these turn it back on.
 */
const selectableText = {
  userSelect: 'text',
  WebkitUserSelect: 'text',
} as const;

export const root = style({
  height: '100%',
});

export const body = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 20,
  padding: '12px 16px 24px',
});

export const section = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  alignItems: 'flex-start',
});

export const sectionLabel = style({
  fontSize: cssVar('fontXs'),
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  color: cssVarV2('text/secondary'),
});

export const empty = style({
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/secondary'),
  margin: 0,
});

export const hint = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
});

export const agentList = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  width: '100%',
});

export const agentButton = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  padding: '8px 10px',
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 8,
  background: cssVarV2('layer/background/primary'),
  color: cssVarV2('text/primary'),
  fontSize: cssVar('fontSm'),
  textAlign: 'left',
  cursor: 'pointer',
  selectors: {
    '&:hover:not(:disabled)': {
      background: cssVarV2('layer/background/hoverOverlay'),
    },
    '&:disabled': { cursor: 'default', opacity: 0.6 },
  },
});

export const agentEmoji = style({
  fontSize: 16,
  flexShrink: 0,
});

export const agentName = style({
  flex: 1,
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const agentRunning = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
  flexShrink: 0,
});

export const output = style({
  ...selectableText,
  fontSize: cssVar('fontSm'),
  lineHeight: 1.6,
  color: cssVarV2('text/primary'),
  whiteSpace: 'pre-wrap',
  margin: 0,
  selectors: {
    '&[data-clamped="true"]': {
      display: '-webkit-box',
      WebkitLineClamp: 6,
      WebkitBoxOrient: 'vertical',
      overflow: 'hidden',
    },
  },
});

export const error = style({
  ...selectableText,
  fontSize: cssVar('fontSm'),
  lineHeight: 1.6,
  color: cssVarV2('status/error'),
  margin: 0,
});

export const runList = style({
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 8,
  overflow: 'hidden',
});

export const runText = style({
  display: 'flex',
  flexDirection: 'column',
  minWidth: 0,
  flex: 1,
});

export const runHead = style({
  display: 'flex',
  alignItems: 'baseline',
  gap: 4,
  minWidth: 0,
});

export const runName = style({
  fontSize: cssVar('fontXs'),
  fontWeight: 500,
  color: cssVarV2('text/primary'),
  whiteSpace: 'nowrap',
  // A run's title is its block's text, which can be a whole sentence.
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  minWidth: 0,
});

export const runMeta = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  selectors: {
    '&[data-status="error"]': { color: cssVarV2('status/error') },
  },
});

export const runSide = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: 2,
  flexShrink: 0,
});

export const runWhen = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/tertiary'),
  flexShrink: 0,
});

export const sessionActions = style({
  display: 'flex',
  gap: 8,
});

export const runItem = style({
  display: 'flex',
  alignItems: 'center',
  width: '100%',
  borderBottom: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  selectors: {
    '&:last-child': { borderBottom: 'none' },
    '&:hover': { background: cssVarV2('layer/background/hoverOverlay') },
  },
});

export const runRowButton = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flex: 1,
  minWidth: 0,
  padding: '8px 10px',
  border: 'none',
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  textAlign: 'left',
  cursor: 'pointer',
});

export const runActions = style({
  display: 'flex',
  gap: 2,
  paddingRight: 8,
  flexShrink: 0,
  // Out of the way until the row is pointed at; always there on touch.
  opacity: 0,
  selectors: {
    [`${runItem}:hover &, ${runItem}:focus-within &`]: { opacity: 1 },
  },
  '@media': { '(hover: none)': { opacity: 1 } },
});

/**
 * The run log dialog's title is the run's title, often a whole task line.
 * The modal's close button sits absolutely in the top-right corner, so
 * leave room for it and wrap long words instead of running under it.
 */
export const logDialogHeader = style({
  fontSize: cssVar('fontBase'),
  paddingRight: 32,
  overflowWrap: 'anywhere',
});

export const logDialogBody = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  minHeight: 0,
});

/**
 * A run's Changes tab: the dialog doesn't scroll on its own, and a run's
 * answer plus its diffs runs long, so the tab scrolls within the dialog.
 */
export const changesScroll = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
  maxHeight: '65vh',
  overflowY: 'auto',
  overflowX: 'hidden',
  paddingRight: 4,
});

export const runDetails = style({
  ...selectableText,
  display: 'grid',
  gridTemplateColumns: 'max-content 1fr',
  gap: '6px 16px',
  margin: 0,
  fontSize: cssVar('fontSm'),
});

export const runDetailLabel = style({
  color: cssVarV2('text/secondary'),
});

export const runDetailValue = style({
  margin: 0,
  color: cssVarV2('text/primary'),
  wordBreak: 'break-word',
});

/** Files a run uploaded, listed under Details. */
export const runArtifacts = style({
  margin: 0,
  paddingLeft: 18,
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  fontSize: cssVar('fontXs'),
  wordBreak: 'break-all',
});

export const runDetailInput = style({
  ...selectableText,
  margin: 0,
  maxHeight: 240,
  overflow: 'auto',
  whiteSpace: 'pre-wrap',
  fontFamily: cssVar('fontMonoFamily'),
  fontSize: cssVar('fontXs'),
  padding: '6px 8px',
  borderRadius: 4,
  background: cssVarV2('layer/background/secondary'),
  color: cssVarV2('text/primary'),
});

/** A run's decision log: one bordered list, rows split like the run list's. */
export const decisionList = style({
  ...selectableText,
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  margin: 0,
  padding: 0,
  listStyle: 'none',
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 8,
});

export const decisionItem = style({
  display: 'grid',
  gridTemplateColumns: 'max-content minmax(0, 1fr)',
  gap: '4px 10px',
  padding: '8px 10px',
  borderBottom: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  selectors: { '&:last-child': { borderBottom: 'none' } },
});

/** The row's number, as the run counted it ("Decision 2 was wrong: ..."). */
export const decisionNumber = style({
  fontSize: cssVar('fontSm'),
  lineHeight: 1.5,
  color: cssVarV2('text/secondary'),
  fontVariantNumeric: 'tabular-nums',
});

export const decisionText = style({
  margin: 0,
  fontSize: cssVar('fontSm'),
  fontWeight: 500,
  lineHeight: 1.5,
  color: cssVarV2('text/primary'),
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
});

export const decisionFields = style({
  gridColumn: 2,
  display: 'grid',
  gridTemplateColumns: 'max-content minmax(0, 1fr)',
  gap: '2px 10px',
  margin: 0,
  fontSize: cssVar('fontXs'),
  lineHeight: 1.5,
});

export const decisionLabel = style({
  color: cssVarV2('text/secondary'),
});

export const decisionValue = style({
  margin: 0,
  color: cssVarV2('text/primary'),
  whiteSpace: 'pre-wrap',
  // Evidence is often a long URL or path, which must wrap on a phone.
  overflowWrap: 'anywhere',
});

export const attachRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
});

export const projectRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  maxWidth: '100%',
});

export const projectSelect = style({
  minWidth: 0,
  maxWidth: '100%',
  minHeight: 32,
  padding: '4px 8px',
  borderRadius: 4,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/primary'),
  color: cssVarV2('text/primary'),
  fontFamily: 'inherit',
  fontSize: cssVar('fontXs'),
  ':focus-visible': {
    outline: `2px solid ${cssVar('primaryColor')}`,
    outlineOffset: 1,
  },
  ':disabled': {
    opacity: 0.6,
  },
});

/** Good / Not right under an ended run; wraps under each other on a phone. */
export const ratingRow = style({
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 8,
});

/** The rating's question and label: secondary text, readable as a label. */
export const ratingLabel = style({
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/secondary'),
});

export const ratingForm = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
});

/** The note on a Not right: the same box as the project picker, two lines tall. */
export const ratingNote = style([
  projectSelect,
  {
    width: '100%',
    resize: 'vertical',
    fontSize: cssVar('fontSm'),
    lineHeight: 1.5,
  },
]);

export const attachCommand = style({
  fontFamily: cssVar('fontMonoFamily'),
  fontSize: cssVar('fontXs'),
  padding: '2px 6px',
  borderRadius: 4,
  background: cssVarV2('layer/background/secondary'),
  color: cssVarV2('text/primary'),
  userSelect: 'all',
});

export const logView = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
  minHeight: 0,
  minWidth: 0,
});

export const logToolbar = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
});

export const logToggle = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const logScroll = style({
  height: '55dvh',
  flexShrink: 0,
  // Both axes: lines never wrap, so a long one scrolls sideways.
  overflow: 'auto',
  borderRadius: 8,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/secondary'),
  fontFamily: cssVar('fontMonoFamily'),
  fontSize: cssVar('fontXs'),
  lineHeight: 1.55,
  color: cssVarV2('text/primary'),
});

export const logPlaceholder = style({
  padding: '10px 12px',
  color: cssVarV2('text/secondary'),
});

export const logLines = style({
  ...selectableText,
  // Grows to the longest line so every row's highlight spans the full width.
  display: 'inline-block',
  minWidth: '100%',
  padding: '6px 0',
});

export const logLine = style({
  display: 'flex',
  alignItems: 'baseline',
  selectors: {
    '&:hover': { background: cssVarV2('layer/background/hoverOverlay') },
    '&[data-selected]': {
      background: cssVarV2('layer/background/hoverOverlay'),
      boxShadow: `inset 2px 0 0 ${cssVarV2('button/primary')}`,
    },
  },
});

export const logGutter = style({
  // Stays in view while the text scrolls sideways.
  position: 'sticky',
  left: 0,
  display: 'flex',
  flexShrink: 0,
  gap: 8,
  padding: '0 8px 0 4px',
  marginRight: 8,
  background: cssVarV2('layer/background/secondary'),
  borderRight: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  userSelect: 'none',
});

const gutterButton = style({
  padding: 0,
  border: 'none',
  background: 'transparent',
  font: 'inherit',
  color: cssVarV2('text/tertiary'),
  cursor: 'pointer',
  selectors: {
    '&:hover': {
      color: cssVarV2('text/link'),
      textDecoration: 'underline',
    },
  },
});

export const logLineNumber = style([gutterButton, { textAlign: 'right' }]);

export const logTime = style([
  gutterButton,
  { minWidth: '9ch', textAlign: 'left' },
]);

export const logLineText = style({
  whiteSpace: 'pre',
  paddingRight: 12,
});

export const logFold = style({
  whiteSpace: 'pre',
  paddingRight: 12,
  border: 'none',
  background: 'none',
  font: 'inherit',
  color: cssVarV2('text/secondary'),
  cursor: 'pointer',
  textAlign: 'left',
  selectors: {
    '&:hover': { color: cssVarV2('text/primary') },
  },
});

export const logToolsToggle = style({
  marginLeft: 'auto',
});

export const statusBadge = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  flexShrink: 0,
  padding: '1px 8px',
  borderRadius: 999,
  fontSize: cssVar('fontXs'),
  fontWeight: 500,
  lineHeight: '18px',
  whiteSpace: 'nowrap',
  color: cssVarV2('text/secondary'),
  background: cssVarV2('layer/background/secondary'),
  selectors: {
    '&[data-status="done"]': { color: cssVarV2('status/success') },
    '&[data-status="error"]': { color: cssVarV2('status/error') },
    // Not button/primary: the brand theme makes that pink, which reads as
    // an error next to the red error badge.
    '&[data-status="running"]': { color: cssVarV2('edgeless/line/blue') },
    '&[data-status="waiting"]': {
      color: cssVarV2('button/pureWhiteText'),
      background: cssVarV2('button/primary'),
    },
  },
});

const pulse = keyframes({
  '0%, 100%': { opacity: 1 },
  '50%': { opacity: 0.3 },
});

export const statusPulse = style({
  width: 6,
  height: 6,
  borderRadius: '50%',
  background: 'currentColor',
  animation: `${pulse} 1.4s ease-in-out infinite`,
});

export const runDoc = style({
  maxWidth: 220,
  padding: 0,
  border: 'none',
  background: 'transparent',
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/link'),
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  cursor: 'pointer',
  selectors: { '&:hover': { textDecoration: 'underline' } },
});

export const panelFooter = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  width: '100%',
});

export const sessionHeadSide = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexShrink: 0,
});

export const linkButton = style({
  padding: 0,
  border: 'none',
  background: 'transparent',
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/link'),
  cursor: 'pointer',
  selectors: { '&:hover': { textDecoration: 'underline' } },
});

export const questionCard = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  width: '100%',
  padding: '10px 12px',
  borderRadius: 8,
  border: `1px solid ${cssVarV2('button/primary')}`,
  background: cssVarV2('layer/background/primary'),
});

export const questionLabel = style({
  fontSize: cssVar('fontXs'),
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
  color: cssVarV2('button/primary'),
});

export const questionText = style({
  ...selectableText,
  margin: 0,
  fontSize: cssVar('fontSm'),
  lineHeight: 1.5,
  color: cssVarV2('text/primary'),
  whiteSpace: 'pre-wrap',
});

/** Approve and undo over a run's log dialog, above its tabs. */
export const reviewBar = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: 8,
  padding: '8px 12px',
  borderRadius: 8,
  border: `1px solid ${cssVarV2('button/primary')}`,
  background: cssVarV2('layer/background/primary'),
});

/** A finished run's answer, cut to four lines; the rest is in its summary. */
export const reviewSummary = style({
  ...selectableText,
  display: '-webkit-box',
  WebkitLineClamp: 4,
  WebkitBoxOrient: 'vertical',
  overflow: 'hidden',
});

export const outputMore = style([
  linkButton,
  { alignSelf: 'flex-start', marginTop: -4 },
]);

export const reviewMore = style([
  linkButton,
  { alignSelf: 'flex-start', marginTop: -4 },
]);

export const questionDetail = style({
  margin: 0,
  maxHeight: 160,
  overflow: 'auto',
  padding: '6px 8px',
  borderRadius: 6,
  background: cssVarV2('layer/background/secondary'),
  fontFamily: cssVar('fontMonoFamily'),
  fontSize: cssVar('fontXs'),
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
});

export const questionOptions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
});

/** Files a run attached to its question: previews stacked, full width. */
export const questionAttachments = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  width: '100%',
  minWidth: 0,
});

/** A preview video or image: never wider than the card, never taller than most of the screen. */
export const questionMedia = style({
  display: 'block',
  width: '100%',
  maxWidth: '100%',
  maxHeight: '60vh',
  objectFit: 'contain',
  borderRadius: 6,
  background: cssVarV2('layer/background/secondary'),
});

export const questionFile = style({
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/link'),
  wordBreak: 'break-all',
});

export const forkPanel = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: '8px 10px',
  borderRadius: 6,
  border: `1px dashed ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/secondary'),
});

export const forkHead = style({
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
});

export const forkMessages = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  maxHeight: 320,
  overflow: 'auto',
});

export const forkUser = style({
  alignSelf: 'flex-end',
  maxWidth: '85%',
  margin: 0,
  padding: '6px 10px',
  borderRadius: 8,
  background: cssVarV2('layer/background/primary'),
  fontSize: cssVar('fontSm'),
  lineHeight: 1.5,
  color: cssVarV2('text/primary'),
  whiteSpace: 'pre-wrap',
});

export const forkReply = style({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: 6,
});

export const questionInput = style({
  width: '100%',
  resize: 'vertical',
  padding: '6px 8px',
  borderRadius: 6,
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/secondary'),
  color: cssVarV2('text/primary'),
  fontSize: cssVar('fontSm'),
  fontFamily: 'inherit',
});

// The side chat's reply and composer follow the main AI chat panel
// (ai-chat-input): a rounded box with the files above the text and the
// attach and send buttons below it.
export const forkReplyText = style({
  ...selectableText,
  width: '100%',
  minWidth: 0,
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/primary'),
});

export const forkUserFiles = style({
  alignSelf: 'flex-end',
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  gap: 4,
  maxWidth: '85%',
});

export const chatComposer = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: '8px 6px 6px 8px',
  borderRadius: 12,
  background: cssVarV2('input/background'),
  boxShadow: `0 0 0 0.5px ${cssVarV2('layer/insideBorder/border')}, 0 2px 3px rgba(0, 0, 0, 0.05)`,
  transition: 'box-shadow 0.23s ease',
  selectors: {
    '&:focus-within': {
      boxShadow: `0 0 0 0.5px ${cssVarV2('layer/insideBorder/border')}, 0 4px 6px rgba(0, 0, 0, 0.05)`,
    },
    '&[data-dragging="true"]': {
      boxShadow: `0 0 0 1px ${cssVarV2('icon/activated')}`,
    },
  },
});

export const chatComposerInput = style({
  width: '100%',
  minHeight: 44,
  maxHeight: 160,
  resize: 'none',
  border: 'none',
  outline: 'none',
  padding: 0,
  background: 'transparent',
  color: cssVarV2('text/primary'),
  fontSize: cssVar('fontSm'),
  lineHeight: '22px',
  fontFamily: 'inherit',
  selectors: {
    '&::placeholder': { color: cssVarV2('text/placeholder') },
  },
});

export const chatComposerActions = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 8,
});

export const chatIconButton = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 2,
  border: 'none',
  borderRadius: 4,
  background: 'transparent',
  color: cssVarV2('icon/primary'),
  fontSize: 20,
  cursor: 'pointer',
  selectors: {
    '&:hover': { background: cssVarV2('layer/background/hoverOverlay') },
    '&:disabled': { cursor: 'not-allowed', opacity: 0.5 },
  },
});

export const chatSendButton = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 28,
  height: 28,
  flexShrink: 0,
  padding: 0,
  border: 'none',
  borderRadius: '50%',
  fontSize: 20,
  background: cssVarV2('icon/activated'),
  color: cssVarV2('layer/pureWhite'),
  cursor: 'pointer',
  selectors: {
    '&[aria-disabled="true"]': {
      cursor: 'not-allowed',
      background: cssVarV2('button/disable'),
    },
  },
});

/** Sits beside Send: hands what is typed to a new run instead. */
export const chatContinueButton = style({
  marginLeft: 'auto',
  minHeight: 28,
  padding: '0 10px',
  border: `1px solid ${cssVarV2('layer/insideBorder/border')}`,
  borderRadius: 14,
  background: 'transparent',
  fontSize: cssVar('fontSm'),
  color: cssVarV2('text/primary'),
  cursor: 'pointer',
  selectors: {
    '&:hover': { background: cssVarV2('layer/background/hoverOverlay') },
    '&[aria-disabled="true"]': {
      cursor: 'not-allowed',
      color: cssVarV2('text/disable'),
    },
  },
});

export const chatChips = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: 4,
});

export const chatChip = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  maxWidth: 200,
  height: 24,
  padding: '0 4px 0 6px',
  borderRadius: 4,
  border: `0.5px solid ${cssVarV2('layer/insideBorder/border')}`,
  background: cssVarV2('layer/background/primary'),
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/primary'),
});

export const chatChipName = style({
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

export const chatChipRemove = style({
  display: 'flex',
  padding: 0,
  border: 'none',
  background: 'transparent',
  color: cssVarV2('icon/secondary'),
  fontSize: 14,
  cursor: 'pointer',
});

/**
 * The Ask tab on a phone: a flat, full-screen chat. The dialog is the
 * viewport, so the keyboard's height is taken off its bottom (the Android
 * WebView doesn't resize for it) and the composer rides above the keyboard.
 */
export const flatChatDialog = style({
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  padding: '12px 12px 0',
  paddingBottom: `calc(${fallbackVar(globalVars.appKeyboardHeight, '0px')} + env(safe-area-inset-bottom, 0px))`,
});

/**
 * A question with its side chat open, reached from a notification. On a phone
 * the dialog is the viewport and scrolls above the keyboard, as flatChatDialog
 * does, so both the chat and the answer buttons can be reached while typing.
 */
export const askDialog = style({
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  paddingBottom: `calc(${fallbackVar(globalVars.appKeyboardHeight, '0px')} + env(safe-area-inset-bottom, 0px) + 20px)`,
});
// Opened from a phone's notification: Allow and Deny sit side by side, so
// each is a full finger's size there.
globalStyle(`${askDialog} button`, {
  '@media': {
    '(pointer: coarse)': { minWidth: 44, minHeight: 44 },
  },
});

export const flatChatBody = style({
  flex: 1,
  minHeight: 0,
});

export const chatFill = style({
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
});

export const chatFillMessages = style({
  flex: 1,
  minHeight: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  padding: '4px 0',
});

const workingPulse = keyframes({
  '0%, 80%, 100%': { opacity: 0.25, transform: 'scale(0.8)' },
  '40%': { opacity: 1, transform: 'scale(1)' },
});

export const chatWorking = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  fontSize: cssVar('fontXs'),
  color: cssVarV2('text/secondary'),
});

export const chatWorkingDots = style({
  display: 'inline-flex',
  gap: 3,
});

globalStyle(`${chatWorkingDots} > span`, {
  width: 6,
  height: 6,
  borderRadius: '50%',
  background: cssVarV2('icon/activated'),
  animation: `${workingPulse} 1.2s ease-in-out infinite`,
});
globalStyle(`${chatWorkingDots} > span:nth-child(2)`, {
  animationDelay: '0.15s',
});
globalStyle(`${chatWorkingDots} > span:nth-child(3)`, {
  animationDelay: '0.3s',
});
globalStyle(`${chatWorkingDots} > span`, {
  '@media': {
    '(prefers-reduced-motion: reduce)': { animation: 'none' },
  },
});

globalStyle(`${chatComposer}[data-fill="true"]`, {
  flexShrink: 0,
  marginBottom: 8,
});

globalStyle(`${chatComposer}[data-fill="true"] textarea`, {
  // 16px stops iOS zooming the page when the box is focused.
  fontSize: 16,
});
