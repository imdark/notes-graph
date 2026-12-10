import { describe, expect, test } from 'vitest';

import {
  hasTools,
  installQuestion,
  installSummary,
  requiresFromText,
  requiresToText,
  toolsCheck,
  toolsInstall,
  toolsRunError,
} from './automation-tools';
import type { Automation, AutomationRun } from './automations';

const run = (changes: Partial<AutomationRun>): AutomationRun => ({
  id: 'r1',
  versionId: 'v1',
  target: 'mac',
  trigger: { type: 'check' },
  status: 'succeeded',
  attempt: 1,
  output: null,
  error: null,
  jobId: 'j1',
  createdAt: 0,
  startedAt: 0,
  finishedAt: 1,
  ...changes,
});

describe('the list in the editor', () => {
  test('reads one command a line, with how to install it', () => {
    expect(
      requiresFromText(
        'yt-dlp: brew install yt-dlp\n\n  ffmpeg  \nwhisper-cli: curl -L https://example.com/w.sh | sh\nffmpeg: again'
      )
    ).toEqual({
      requires: [
        { command: 'yt-dlp', install: 'brew install yt-dlp' },
        { command: 'ffmpeg' },
        {
          command: 'whisper-cli',
          install: 'curl -L https://example.com/w.sh | sh',
        },
      ],
      problem: null,
    });
  });

  test('names a line that is not a command name', () => {
    const { requires, problem } = requiresFromText(
      'brew install yt-dlp\nffmpeg'
    );
    expect(requires).toEqual([{ command: 'ffmpeg' }]);
    expect(problem).toContain('"brew install yt-dlp" is not a command name');
  });

  test('writes back what it reads', () => {
    const text = 'yt-dlp: brew install yt-dlp\nffmpeg';
    expect(requiresToText(requiresFromText(text).requires)).toBe(text);
    expect(requiresToText(undefined)).toBe('');
  });
});

test('only a shell automation with a list has tools to check', () => {
  const requires = [{ command: 'ffmpeg' }];
  expect(hasTools({ runtime: 'shell', requires } as Automation)).toBe(true);
  expect(hasTools({ runtime: 'node', requires } as Automation)).toBe(false);
  expect(
    hasTools({ runtime: 'shell', requires: [] } as unknown as Automation)
  ).toBe(false);
  // An older server sends no list.
  expect(hasTools({ runtime: 'shell' } as Automation)).toBe(false);
});

describe('reading a check or install run', () => {
  test('a run that did not succeed says why', () => {
    expect(toolsRunError(run({}))).toBeNull();
    expect(
      toolsRunError(run({ status: 'failed', error: 'sh is not defined' }))
    ).toBe('sh is not defined');
    expect(toolsRunError(run({ status: 'timed_out' }))).toBe(
      'The device did not answer in time.'
    );
    expect(toolsRunError(run({ status: 'cancelled' }))).toBe(
      'The run ended cancelled.'
    );
  });

  test('output of another shape reads as nothing found', () => {
    expect(toolsCheck(run({ output: 'text' }))).toEqual({
      missing: [],
      found: [],
    });
    expect(toolsInstall(run({ output: null }))).toEqual({
      installed: [],
      missing: [],
      failed: [],
    });
  });

  test('a check lists what is missing', () => {
    expect(
      toolsCheck(
        run({
          output: {
            missing: [{ command: 'yt-dlp', install: 'brew install yt-dlp' }],
            found: ['ffmpeg'],
          },
        })
      )
    ).toEqual({
      missing: [{ command: 'yt-dlp', install: 'brew install yt-dlp' }],
      found: ['ffmpeg'],
    });
  });
});

describe('asking before an install', () => {
  test('shows the commands that would run on the device', () => {
    expect(
      installQuestion('Transcripts', 'Mac', [
        { command: 'yt-dlp', install: 'brew install yt-dlp' },
        { command: 'ffmpeg', install: 'brew install ffmpeg' },
      ])
    ).toEqual({
      title: 'Install yt-dlp, ffmpeg on Mac?',
      description:
        'Transcripts needs yt-dlp, ffmpeg, missing on Mac. Installing runs on Mac: brew install yt-dlp; brew install ffmpeg.',
      canInstall: true,
    });
  });

  test('says which ones are for the person to install', () => {
    const question = installQuestion('Transcripts', 'Mac', [
      { command: 'yt-dlp', install: 'brew install yt-dlp' },
      { command: 'whisper-cli' },
    ]);
    expect(question.title).toBe('Install yt-dlp on Mac?');
    expect(question.description).toContain(
      'whisper-cli has no install command: install it on the device.'
    );
  });

  test('with nothing it can install there is no question', () => {
    expect(
      installQuestion('Transcripts', 'Mac', [{ command: 'whisper-cli' }])
    ).toMatchObject({
      title: 'Mac is missing whisper-cli',
      canInstall: false,
    });
  });
});

describe('how an install went', () => {
  test('everything installed', () => {
    expect(
      installSummary('Mac', {
        installed: ['yt-dlp', 'ffmpeg'],
        missing: [],
        failed: [],
      })
    ).toEqual({
      ok: true,
      title: 'Installed yt-dlp, ffmpeg on Mac',
      message: '',
    });
  });

  test('what is still missing comes with its reason', () => {
    expect(
      installSummary('Mac', {
        installed: ['ffmpeg'],
        missing: [
          { command: 'yt-dlp', install: 'brew install yt-dlp' },
          { command: 'whisper-cli', install: 'brew install whisper-cpp' },
          { command: 'jq' },
        ],
        failed: [{ command: 'yt-dlp', error: 'brew: command not found' }],
      })
    ).toEqual({
      ok: false,
      title: 'Still missing on Mac: yt-dlp, whisper-cli, jq',
      message:
        'Installed ffmpeg. yt-dlp: brew: command not found whisper-cli: installed, but the command is still not found jq: no install command',
    });
  });
});
