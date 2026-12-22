import { beforeEach, expect, test, vi } from 'vitest';

const { local, system, ready } = vi.hoisted(() => {
  const ready = new Set<string>();
  const listener = () => Promise.resolve({ remove: () => Promise.resolve() });
  return {
    ready,
    local: {
      status: vi.fn(async ({ model }: { model: string }) => ({
        state: ready.has(model) ? 'ready' : 'missing',
        downloaded: 0,
        total: model === 'streaming' ? 169 : 376,
      })),
      start: vi.fn(async () => ({ session: 1 })),
      stop: vi.fn(async () => {}),
      download: vi.fn(async () => {}),
      addListener: vi.fn(listener),
    },
    system: {
      isAvailable: vi.fn(async () => ({ available: true })),
      start: vi.fn(async () => ({ session: 1 })),
      stop: vi.fn(async () => {}),
      addListener: vi.fn(listener),
    },
  };
});

vi.mock('./plugins/local-speech-to-text', () => ({ LocalSpeechToText: local }));
vi.mock('./plugins/speech-to-text', () => ({ SpeechToText: system }));

import { createNativeSpeechToText } from './speech-to-text-glue';

const handlers = { onPartial: vi.fn(), onSegment: vi.fn(), onEnd: vi.fn() };
const options = { lang: 'en-US', record: true, hotwords: ['LifeOS'] };

beforeEach(() => {
  ready.clear();
  vi.clearAllMocks();
});

test('the setting off, Whisper listens even with the streaming model there', async () => {
  ready.add('whisper').add('streaming');
  await createNativeSpeechToText(() => false).start(handlers, options);
  expect(local.start).toHaveBeenCalledWith(
    expect.objectContaining({ model: 'whisper' })
  );
});

test('the setting on, the streaming model listens for the hotwords', async () => {
  ready.add('whisper').add('streaming');
  await createNativeSpeechToText(() => true).start(handlers, options);
  expect(local.start).toHaveBeenCalledWith({
    lang: 'en-US',
    record: true,
    hotwords: ['LifeOS'],
    model: 'streaming',
  });
});

test('until the streaming model is downloaded, Whisper goes on listening', async () => {
  ready.add('whisper');
  await createNativeSpeechToText(() => true).start(handlers, options);
  expect(local.start).toHaveBeenCalledWith(
    expect.objectContaining({ model: 'whisper' })
  );
});

test("without a model, or in another language, it is Android's recognizer", async () => {
  const provider = createNativeSpeechToText(() => true);
  await provider.start(handlers, options);
  ready.add('streaming');
  await provider.start(handlers, { ...options, lang: 'zh-CN' });
  expect(system.start).toHaveBeenCalledTimes(2);
  expect(local.start).not.toHaveBeenCalled();
});

test('the download offered is the model the setting asks for', async () => {
  let streaming = false;
  const model = createNativeSpeechToText(() => streaming).onDeviceModel;
  expect((await model?.status())?.total).toBe(376);
  streaming = true;
  expect((await model?.status())?.total).toBe(169);

  let report: (event: object) => void = () => {};
  local.addListener.mockImplementationOnce(((_: string, on: typeof report) => {
    report = on;
    return Promise.resolve({ remove: () => Promise.resolve() });
  }) as never);
  const progress = vi.fn();
  await model?.download(progress);
  expect(local.download).toHaveBeenCalledWith({ model: 'streaming' });
  report({ model: 'whisper', downloaded: 1, total: 376 });
  expect(progress).not.toHaveBeenCalled();
  report({ model: 'streaming', downloaded: 1, total: 169 });
  expect(progress).toHaveBeenCalledTimes(1);
});
