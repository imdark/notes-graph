/**
 * @vitest-environment happy-dom
 */

import type * as Infra from '@notesgraph/infra';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const RunnerToken = vi.hoisted(() => class RemoteAgentRunnerService {});
const WorkspaceToken = vi.hoisted(() => class WorkspaceService {});
const runner = vi.hoisted(() => ({
  blobText: vi.fn(),
  blobUrl: (ws: string, key: string) => `http://server/${ws}/${key}`,
}));

vi.mock('@notesgraph/component', () => ({
  Button: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => <button onClick={onClick}>{children}</button>,
}));
vi.mock('@notesgraph/core/modules/agents', () => ({
  RemoteAgentRunnerService: RunnerToken,
}));
vi.mock('@notesgraph/core/modules/workspace', () => ({
  WorkspaceService: WorkspaceToken,
}));
vi.mock('@notesgraph/infra', async importOriginal => ({
  ...(await importOriginal<typeof Infra>()),
  useService: (token: unknown) =>
    token === WorkspaceToken ? { workspace: { id: 'ws' } } : runner,
}));

import { AgentRunCuts } from './agent-run-cuts';

const file = (name: string) => ({
  id: name,
  key: name,
  name,
  mime: 'application/octet-stream',
  size: 1,
  url: '',
  createdAt: 1,
});
const EDL = JSON.stringify({
  ranges: [
    { source: 'A', start: 10, end: 12, beat: 'HOOK', reason: 'Clean take' },
    { source: 'B', start: 3, end: 6, beat: 'PROBLEM', reason: 'Says it once' },
    { source: 'A', start: 40, end: 41, beat: 'END', reason: '' },
  ],
});

/** happy-dom plays nothing, so the test is the video. */
const fakePlayer = (duration: number) => {
  const video = screen.getByTestId('agent-run-cuts-player') as HTMLVideoElement;
  let paused = true;
  Object.defineProperties(video, {
    duration: { value: duration },
    paused: { get: () => paused },
    seeking: { value: false },
    currentTime: { value: 0, writable: true },
  });
  video.play = async () => {
    // A video that is playing already says nothing when told to play.
    if (!paused) return;
    paused = false;
    fireEvent.play(video);
    fireEvent.playing(video);
  };
  video.pause = () => {
    paused = true;
    fireEvent.pause(video);
  };
  fireEvent.loadedMetadata(video);
  return video;
};

let frames: FrameRequestCallback[] = [];
/** Plays on to a time, and lets the board look. */
const playTo = (video: HTMLVideoElement, time: number) =>
  act(() => {
    video.currentTime = time;
    for (const frame of frames.splice(0)) frame(0);
    fireEvent.timeUpdate(video);
  });

const current = () =>
  screen
    .getAllByTestId('agent-run-cut')
    .findIndex(card => card.getAttribute('aria-current') === 'true');

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    frames.push(callback)
  );
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
  runner.blobText.mockReset().mockResolvedValue(EDL);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the cuts of a video run', () => {
  test('a card has its source, in and out points, beat and reason', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    const [first] = await screen.findAllByTestId('agent-run-cut');
    for (const text of ['1. HOOK', 'A', '0:10.00 to 0:12.00', 'Clean take']) {
      expect(first.textContent).toContain(text);
    }
    expect(runner.blobText.mock.calls[0].slice(0, 2)).toEqual([
      'ws',
      'edl.json',
    ]);
  });

  test('a card plays its part of the preview and stops at its end', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    const cards = await screen.findAllByTestId('agent-run-cut');
    const video = fakePlayer(6);
    fireEvent.click(cards[1]);
    expect(video.currentTime).toBe(2);
    expect(video.paused).toBe(false);
    playTo(video, 4.5);
    expect(video.paused).toBe(false);
    playTo(video, 4.97);
    expect(video.paused).toBe(true);
    expect(current()).toBe(1);
  });

  test('a card pressed while the video plays by itself still stops', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    const cards = await screen.findAllByTestId('agent-run-cut');
    const video = fakePlayer(6);
    await act(() => video.play());
    playTo(video, 1);
    fireEvent.click(cards[1]);
    playTo(video, 4.97);
    expect(video.paused).toBe(true);
  });

  test('a cut paused midway and played on still stops at its end', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    const cards = await screen.findAllByTestId('agent-run-cut');
    const video = fakePlayer(6);
    fireEvent.click(cards[1]);
    playTo(video, 3);
    act(() => video.pause());
    playTo(video, 3);
    await act(() => video.play());
    playTo(video, 4.97);
    expect(video.paused).toBe(true);
    // Its cut is over, so playing on from here is the reader's own.
    await act(() => video.play());
    playTo(video, 5.5);
    expect(video.paused).toBe(false);
  });

  test('a cut stops at its end in a hidden tab, which draws no frames', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    const cards = await screen.findAllByTestId('agent-run-cut');
    const video = fakePlayer(6);
    fireEvent.click(cards[1]);
    frames = [];
    playTo(video, 5.2);
    expect(video.paused).toBe(true);
    // Back on the cut's own last frame, not in the next cut.
    expect(video.currentTime).toBeCloseTo(4.96);
    expect(current()).toBe(1);
  });

  test('played from its own controls, the video runs on and marks each cut', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    await screen.findAllByTestId('agent-run-cut');
    const video = fakePlayer(6);
    await act(() => video.play());
    playTo(video, 1);
    expect(current()).toBe(0);
    playTo(video, 2.1);
    expect(current()).toBe(1);
    playTo(video, 6);
    expect(current()).toBe(2);
    expect(video.paused).toBe(false);
  });

  test('moving the video out of the cut lets it run on', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    const cards = await screen.findAllByTestId('agent-run-cut');
    const video = fakePlayer(6);
    fireEvent.click(cards[0]);
    video.currentTime = 4;
    fireEvent.seeking(video);
    playTo(video, 4.1);
    expect(video.paused).toBe(false);
  });

  test('says when the preview is not as long as its cuts', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    await screen.findAllByTestId('agent-run-cut');
    fakePlayer(9);
    expect(screen.getByTestId('agent-run-cuts-mismatch').textContent).toContain(
      'preview.mp4 is 0:09.00 long, not 0:06.00'
    );
  });

  test('without a preview the cards can be read, not played', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={null} />);
    const cards = await screen.findAllByTestId('agent-run-cut');
    expect(cards.every(card => (card as HTMLButtonElement).disabled)).toBe(
      true
    );
    expect(screen.getByTestId('agent-run-cuts-no-video')).toBeTruthy();
  });

  test('a preview that will not play says so', async () => {
    render(<AgentRunCuts edl={file('edl.json')} video={file('preview.mp4')} />);
    await screen.findAllByTestId('agent-run-cut');
    fireEvent.error(screen.getByTestId('agent-run-cuts-player'));
    expect(screen.getByTestId('agent-run-cuts-no-video').textContent).toContain(
      "Couldn't play preview.mp4"
    );
  });

  test('a cut list that cannot be read says why, and can be tried again', async () => {
    runner.blobText.mockResolvedValueOnce('<html>');
    render(<AgentRunCuts edl={file('edl.json')} video={null} />);
    const error = await screen.findByTestId('agent-run-cuts-error');
    expect(error.textContent).toBe(
      "Couldn't read edl.json: it is not valid JSON."
    );
    fireEvent.click(screen.getByText('Try again'));
    expect(await screen.findAllByTestId('agent-run-cut')).toHaveLength(3);
  });

  test('a cut list with no cuts says so', async () => {
    runner.blobText.mockResolvedValue('{"ranges":[]}');
    render(<AgentRunCuts edl={file('edl.json')} video={null} />);
    expect(await screen.findByTestId('agent-run-cuts-empty')).toBeTruthy();
  });
});
