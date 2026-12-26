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
} from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const tokens = vi.hoisted(() => ({
  EditorService: class EditorService {},
  VoiceTasksService: class VoiceTasksService {},
}));
const services = vi.hoisted(() => new Map<unknown, unknown>());
const insertTasks = vi.hoisted(() => vi.fn((_doc, tasks: string[]) => tasks));
const vocabulary = vi.hoisted(() => ({ current: [] }));

vi.mock('@notesgraph/infra', () => ({
  useService: (token: unknown) => services.get(token),
  useLiveData: (live: { value: unknown }) => live.value,
}));
vi.mock('@blocksuite/icons/rc', () => ({
  CloseIcon: () => null,
  MicrophoneIcon: () => null,
}));
vi.mock('@notesgraph/component', () => ({
  Button: ({
    children,
    onClick,
    disabled,
    variant: _variant,
    size: _size,
    ...rest
  }: any) => (
    <button onClick={onClick} disabled={disabled} {...rest}>
      {children}
    </button>
  ),
  IconButton: ({ onClick }: any) => <button onClick={onClick} />,
  Modal: ({ open, children }: any) => (open ? <div>{children}</div> : null),
  toast: vi.fn(),
}));
vi.mock('@notesgraph/core/modules/editor', () => ({
  EditorService: tokens.EditorService,
}));
// The real dictation rules; the index would pull in the mocked infra.
vi.mock('@notesgraph/core/modules/voice-tasks', async () => ({
  ...(await import('../../../modules/voice-tasks/utils/spoken-edits')),
  ...(await import('../../../modules/voice-tasks/utils/split-tasks')),
  VoiceTasksService: tokens.VoiceTasksService,
  insertTasks,
}));
vi.mock('@notesgraph/core/components/capture/use-dictation-vocabulary', () => ({
  useDictationVocabulary: () => vocabulary,
}));
// The English strings, with {{…}} filled in and _one/_other picked by count.
vi.mock('@notesgraph/i18n', async () => {
  const en = (await import('../../../../../i18n/src/resources/en.json'))
    .default as Record<string, string>;
  const format = (key: string, options: Record<string, unknown> = {}) => {
    const plural =
      options.count === undefined
        ? undefined
        : en[`${key}_${options.count === 1 ? 'one' : 'other'}`];
    return (plural ?? en[key]).replace(/\{\{(\w+)\}\}/g, (_m, name: string) =>
      String(options[name])
    );
  };
  const t = new Proxy(
    {},
    {
      get: (_target, key: string) =>
        key === 't'
          ? format
          : (options?: Record<string, unknown>) => format(key, options),
    }
  );
  return { useI18n: () => t };
});

import { VoiceTasksSheet } from './index';

/** Opens the sheet listening; `say` speaks finished words through it. */
function setup({
  lang = 'en-US',
  listen,
}: {
  lang?: string;
  listen?: (handlers: SpeechToTextHandlers) => void;
} = {}) {
  let handlers: SpeechToTextHandlers | null = null;
  const close = vi.fn();
  services.set(tokens.EditorService, {
    editor: { doc: { id: 'doc1', blockSuiteDoc: {} } },
  });
  services.set(tokens.VoiceTasksService, {
    request$: { value: { docId: 'doc1', anchorBlockId: null } },
    lang,
    close,
    listen: vi.fn(async (given: SpeechToTextHandlers) => {
      handlers = given;
      listen?.(given);
      return { stop: vi.fn(async () => {}) };
    }),
  });
  render(<VoiceTasksSheet />);
  const mic = () => handlers as unknown as SpeechToTextHandlers;
  const say = (...segments: string[]) => {
    for (const segment of segments) act(() => mic().onSegment(segment));
  };
  const transcript = () =>
    (screen.getByTestId('voice-tasks-transcript') as HTMLTextAreaElement).value;
  const add = () => screen.getByTestId('voice-tasks-add') as HTMLButtonElement;
  return { mic, say, transcript, add, close };
}

beforeEach(() => {
  insertTasks.mockClear();
});
afterEach(() => {
  cleanup();
  services.clear();
});

test('the hint says "scratch that" removes what was just said', () => {
  setup();
  expect(screen.getByTestId('voice-tasks-hint').textContent).toBe(
    'Say a task, then say “next task” before the next one. Pausing is fine; ' +
      "it won't start a new task. Say “scratch that” to remove what you just said."
  );
});

test('the hint leaves it out where commands do not act', () => {
  setup({ lang: 'fr-FR' });
  expect(screen.getByTestId('voice-tasks-hint').textContent).not.toContain(
    'scratch that'
  );
});

test('scratch that drops the last task and the Add count follows', () => {
  const { say, transcript, add } = setup();
  say('buy milk next task call mom');
  expect(add().textContent).toBe('Add 2 tasks');

  say('scratch that');
  expect(transcript()).toBe('buy milk\n');
  expect(add().textContent).toBe('Add 1 task');
  expect(screen.getByTestId('dictation-removed').textContent).toContain(
    'Removed “call mom”'
  );

  say('buy eggs');
  expect(transcript()).toBe('buy milk\nbuy eggs');
});

test('an empty task line goes with the task before it', () => {
  const { say, transcript, add } = setup();
  say('buy milk next task', 'scratch that');
  expect(transcript()).toBe('');
  expect(add().disabled).toBe(true);
});

test('Restore brings the task back on its own line', () => {
  const { say, transcript } = setup();
  say('buy milk next task call mom', 'scratch that', 'buy eggs');
  fireEvent.click(screen.getByTestId('dictation-restore'));
  expect(transcript()).toBe('buy milk\ncall mom\nbuy eggs');
  expect(screen.queryByTestId('dictation-removed')).toBeNull();
});

test('Add right after a command adds neither phrase', () => {
  const { say, add } = setup();
  say('buy milk next task buy eggs', 'buy milk scratch that');
  fireEvent.click(add());
  expect(insertTasks).toHaveBeenCalledWith({}, ['Buy milk', 'Buy eggs'], null);
});

test('Add with the command still in the live words adds neither phrase', () => {
  const { say, mic, add } = setup();
  say('buy milk next task');
  act(() => mic().onPartial('buy eggs scratch that'));
  expect(add().textContent).toBe('Add 2 tasks');
  fireEvent.click(add());
  expect(insertTasks).toHaveBeenCalledWith({}, ['Buy milk'], null);
});

test('without the microphone nothing about commands shows', () => {
  setup({ listen: handlers => handlers.onEnd('permission-denied') });
  expect(
    screen.getByText('Allow microphone access to dictate tasks.')
  ).toBeTruthy();
  expect(screen.queryByText(/scratch that/)).toBeNull();
  expect(screen.queryByTestId('dictation-removed')).toBeNull();
});
