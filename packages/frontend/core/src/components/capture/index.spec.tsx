/**
 * @vitest-environment happy-dom
 */
/* eslint-disable rxjs/finnish -- fakes of the services, whose LiveData fields end in $ */

import type { SpeechToTextHandlers } from '@notesgraph/core/modules/voice-tasks';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const tokens = vi.hoisted(() => ({
  DocsService: class DocsService {},
  FeatureFlagService: class FeatureFlagService {},
  JournalService: class JournalService {},
  VoiceTasksService: class VoiceTasksService {},
  WorkbenchService: class WorkbenchService {},
}));
const services = vi.hoisted(() => new Map<unknown, unknown>());
const writeCapture = vi.hoisted(() => vi.fn());
const vocabulary = vi.hoisted(() => ({ current: [] }));

vi.mock('@notesgraph/infra', () => ({
  useService: (token: unknown) => services.get(token),
  useLiveData: (live: { value: unknown }) => live.value,
}));
vi.mock('@blocksuite/icons/rc', () => ({ MicrophoneIcon: () => null }));
vi.mock('@notesgraph/component', () => ({
  Button: ({
    children,
    onClick,
    disabled,
    variant: _variant,
    ...rest
  }: any) => (
    <button onClick={onClick} disabled={disabled} {...rest}>
      {children}
    </button>
  ),
}));
vi.mock('@notesgraph/core/modules/doc', () => ({
  DocsService: tokens.DocsService,
}));
vi.mock('@notesgraph/core/modules/feature-flag', () => ({
  FeatureFlagService: tokens.FeatureFlagService,
}));
vi.mock('@notesgraph/core/modules/journal', () => ({
  JournalService: tokens.JournalService,
}));
vi.mock('@notesgraph/core/modules/workbench', () => ({
  WorkbenchService: tokens.WorkbenchService,
}));
// The real dictation rules; the index would pull in the mocked infra.
vi.mock('@notesgraph/core/modules/voice-tasks', async () => ({
  ...(await import('../../modules/voice-tasks/utils/spoken-edits')),
  VoiceTasksService: tokens.VoiceTasksService,
  addCaptureRecording: vi.fn(),
  compressRecording: vi.fn(),
  writeCapture,
}));
vi.mock('./hand-off', () => ({ CaptureHandOff: () => null }));
vi.mock('./on-device-model', () => ({ OnDeviceModelOffer: () => null }));
vi.mock('./use-dictation-vocabulary', () => ({
  useDictationVocabulary: () => vocabulary,
}));

import { CaptureView } from './index';

/** Renders Capture listening; `mic()` speaks through its recognizer. */
function setup({
  lang = 'en-US',
  listen,
}: {
  lang?: string;
  listen?: (handlers: SpeechToTextHandlers) => void;
} = {}) {
  let handlers: SpeechToTextHandlers | null = null;
  const stop = vi.fn(async () => {});
  const moveToTrash = vi.fn();
  services.set(tokens.VoiceTasksService, {
    supported: true,
    lang,
    listen: vi.fn(async (given: SpeechToTextHandlers) => {
      handlers = given;
      listen?.(given);
      return { stop, recording: Promise.resolve(null) };
    }),
  });
  services.set(tokens.DocsService, {
    createDoc: () => ({ id: 'doc1', setProperty: vi.fn() }),
    open: () => ({ doc: { blockSuiteDoc: {} }, release: vi.fn() }),
    list: { doc$: () => ({ value: { moveToTrash } }) },
  });
  services.set(tokens.JournalService, {
    addToTodayJournal: vi.fn(async () => {}),
  });
  services.set(tokens.WorkbenchService, { workbench: { openDoc: vi.fn() } });
  services.set(tokens.FeatureFlagService, {
    flags: { enable_capture_hand_off: { $: { value: false } } },
  });
  const view = render(<CaptureView autoListen />);
  const mic = () => handlers as unknown as SpeechToTextHandlers;
  const say = (...segments: string[]) => {
    for (const segment of segments) act(() => mic().onSegment(segment));
  };
  const textarea = () =>
    screen.getByTestId('capture-text') as HTMLTextAreaElement;
  return { view, mic, say, textarea, stop };
}

/** What the note was last written with. */
const saved = () => writeCapture.mock.calls.at(-1)?.[1];

beforeEach(() => {
  writeCapture.mockClear();
});
afterEach(() => {
  cleanup();
  services.clear();
});

test('the hint says "scratch that" removes what was just said', () => {
  setup();
  expect(screen.getByTestId('capture-hint').textContent).toBe(
    'Listening. Tap to stop. Say “scratch that” to remove what you just said.'
  );
});

test('the hint leaves it out where commands do not act', () => {
  setup({ lang: 'fr-FR' });
  expect(screen.getByTestId('capture-hint').textContent).toBe(
    'Listening. Tap to stop.'
  );
});

test('scratch that removes the last phrase, and the notice shows it', () => {
  const { say, textarea } = setup();
  say('buy milk', 'call mom', 'scratch that');
  expect(textarea().value).toBe('buy milk');
  expect(screen.getByTestId('dictation-removed').textContent).toContain(
    'Removed “call mom”'
  );
});

test('Restore puts the words back and the notice goes', () => {
  const { say, textarea } = setup();
  say('buy milk', 'scratch that', 'buy eggs');
  fireEvent.click(screen.getByTestId('dictation-restore'));
  expect(textarea().value).toBe('buy milk buy eggs');
  expect(screen.queryByTestId('dictation-removed')).toBeNull();
});

test('a second removal replaces the notice', () => {
  const { say, textarea } = setup();
  say('buy milk', 'call mom', 'scratch that', 'scratch that');
  expect(textarea().value).toBe('');
  const notices = screen.getAllByTestId('dictation-removed');
  expect(notices).toHaveLength(1);
  expect(notices[0].textContent).toContain('Removed “buy milk”');
});

test('the live line shows the words being said, the command as said', () => {
  const { mic, textarea } = setup();
  act(() => mic().onPartial('uh buy milk scratch that'));
  expect(screen.getByText('buy milk scratch that')).toBeTruthy();
  expect(textarea().value).toBe('');
});

test('after typing, a command removes nothing and is not written', () => {
  const { say, textarea } = setup();
  say('buy milk');
  fireEvent.change(textarea(), { target: { value: 'buy milk now' } });
  say('scratch that');
  expect(textarea().value).toBe('buy milk now');
  expect(screen.queryByTestId('dictation-removed')).toBeNull();
});

test('Stop right after a command saves neither phrase', async () => {
  const { say, view } = setup();
  say('buy milk');
  await waitFor(() => expect(saved()).toBe('buy milk'));
  say('scratch that');
  fireEvent.click(screen.getByTestId('capture-mic'));
  await waitFor(() => expect(saved()).toBe(''));
  view.unmount();
  expect(saved()).toBe('');
});

test('leaving with the command still in the live words saves neither', async () => {
  const { say, mic, view } = setup();
  say('buy milk');
  await waitFor(() => expect(saved()).toBe('buy milk'));
  act(() => mic().onPartial('scratch that'));
  view.unmount();
  expect(saved()).toBe('');
});

test('without the microphone nothing about commands shows', async () => {
  setup({ listen: handlers => handlers.onEnd('permission-denied') });
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
  expect(screen.queryByTestId('capture-hint')).toBeNull();
  expect(screen.queryByText(/scratch that/)).toBeNull();
  expect(screen.queryByTestId('dictation-removed')).toBeNull();
});
