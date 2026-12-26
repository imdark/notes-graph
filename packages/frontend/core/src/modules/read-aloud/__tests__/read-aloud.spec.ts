import { Framework, LiveData } from '@notesgraph/infra';
import { beforeEach, expect, test, vi } from 'vitest';

import type { EditorSettingService } from '../../editor-setting';
import type { FeatureFlagService } from '../../feature-flag';
import type {
  ReadAloudProvider,
  ReadAloudState,
  VoiceStatus,
} from '../providers/read-aloud';
import { ReadAloudService } from '../services/read-aloud';
import type { Sentence } from '../utils/collect-sentences';

const sentences = ['One.', 'Two.', 'Three.'].map(
  (text, index): Sentence => ({
    blockId: `block-${index}`,
    start: 0,
    end: text.length,
    source: text,
    text,
  })
);

let voice: VoiceStatus['state'];
let onState: (state: ReadAloudState) => void;
const playback = {
  pause: vi.fn(async () => {}),
  resume: vi.fn(async () => {}),
  skipTo: vi.fn(async () => {}),
  setSpeed: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
};
const provider = {
  voiceStatus: vi.fn(async () => ({ state: voice, downloaded: 0, total: 145 })),
  downloadVoice: vi.fn<ReadAloudProvider['downloadVoice']>(async () => {}),
  play: vi.fn<ReadAloudProvider['play']>(async (_, on) => {
    onState = on;
    return playback;
  }),
};

let flag$: LiveData<boolean>;
let speed$: LiveData<number>;
let service: ReadAloudService;
const collect = vi.fn(() => sentences);
const request = { docId: 'doc', title: 'Note', collect };

function create(withProvider = true) {
  const framework = new Framework();
  framework.service(
    ReadAloudService,
    () =>
      new ReadAloudService(
        {
          flags: { enable_read_aloud: { $: flag$ } },
        } as unknown as FeatureFlagService,
        {
          editorSetting: {
            readAloudSpeed: { $: speed$ },
            set: (_: string, value: number) => speed$.next(value),
          },
        } as unknown as EditorSettingService,
        withProvider ? provider : undefined
      )
  );
  return framework.provider().get(ReadAloudService);
}

beforeEach(() => {
  vi.clearAllMocks();
  voice = 'ready';
  flag$ = new LiveData(true);
  speed$ = new LiveData(1);
  service = create();
});

test('is there only with the flag on and a voice to be had', () => {
  expect(service.enabled$.value).toBe(true);
  flag$.next(false);
  expect(service.enabled$.value).toBe(false);
  flag$.next(true);
  expect(create(false).enabled$.value).toBe(false);
});

test('asks before it downloads the voice, then reads', async () => {
  voice = 'missing';
  await service.open(request);
  expect(service.view$.value).toEqual({
    docId: 'doc',
    kind: 'offer',
    total: 145,
  });
  expect(provider.downloadVoice).not.toHaveBeenCalled();

  provider.downloadVoice.mockImplementationOnce(async onProgress => {
    onProgress({ downloaded: 70, total: 145 });
    expect(service.view$.value).toMatchObject({
      kind: 'downloading',
      downloaded: 70,
    });
  });
  await service.download(145);
  expect(provider.play).toHaveBeenCalledWith(
    {
      title: 'Note',
      sentences: ['One.', 'Two.', 'Three.'],
      start: 0,
      speed: 1,
    },
    expect.any(Function)
  );
  expect(service.view$.value).toMatchObject({ kind: 'reading', index: 0 });
});

test('put away during the download, it does not start talking later', async () => {
  voice = 'missing';
  await service.open(request);
  let finish = () => {};
  provider.downloadVoice.mockImplementationOnce(
    () => new Promise(resolve => (finish = resolve))
  );
  const downloading = service.download(145);
  service.close();
  finish();
  await downloading;
  expect(provider.play).not.toHaveBeenCalled();
  expect(service.view$.value).toBeNull();
});

test('a download that stops is said, and can be tried again', async () => {
  voice = 'missing';
  await service.open(request);
  vi.spyOn(console, 'error').mockImplementationOnce(() => {});
  provider.downloadVoice.mockRejectedValueOnce(new Error('offline'));
  await service.download(145);
  expect(service.view$.value).toMatchObject({ kind: 'download-failed' });
  await service.download(145);
  expect(service.view$.value).toMatchObject({ kind: 'reading' });
});

test('follows along, and goes away at the end', async () => {
  await service.open(request);
  onState({ index: 1, status: 'playing' });
  expect(service.view$.value).toMatchObject({ index: 1, status: 'playing' });
  onState({ index: 2, status: 'ended' });
  expect(service.view$.value).toBeNull();
});

test('pauses, goes on and skips within the note', async () => {
  await service.open(request);
  onState({ index: 1, status: 'playing' });
  service.toggle();
  expect(playback.pause).toHaveBeenCalled();
  onState({ index: 1, status: 'paused' });
  service.toggle();
  expect(playback.resume).toHaveBeenCalled();

  service.skip(1);
  service.skip(1);
  expect(playback.skipTo.mock.calls).toEqual([[2], [2]]);
  service.skip(-1);
  service.skip(-1);
  service.skip(-1);
  expect(playback.skipTo.mock.calls.slice(2)).toEqual([[1], [0], [0]]);
});

test('goes round the speeds, and keeps the one chosen', async () => {
  await service.open(request);
  service.changeSpeed();
  expect(playback.setSpeed).toHaveBeenCalledWith(1.25);
  expect(speed$.value).toBe(1.25);
  speed$.next(2);
  service.changeSpeed();
  expect(speed$.value).toBe(0.75);
});

test('after a failure it goes on from the same sentence', async () => {
  await service.open(request);
  onState({ index: 2, status: 'failed' });
  expect(service.view$.value).toMatchObject({ index: 2, status: 'failed' });
  await service.retry();
  expect(provider.play).toHaveBeenLastCalledWith(
    expect.objectContaining({ start: 2 }),
    expect.any(Function)
  );
});

test('another note takes over from the one being read', async () => {
  await service.open(request);
  const before = onState;
  await service.open({ ...request, docId: 'other' });
  expect(playback.stop).toHaveBeenCalledTimes(1);
  before({ index: 0, status: 'ended' });
  expect(service.view$.value).toMatchObject({ docId: 'other' });
});
