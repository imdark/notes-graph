import type { RemoteArtifact } from '@notesgraph/core/modules/agents';
import { describe, expect, test } from 'vitest';

import {
  cutAt,
  cutTimes,
  findCutList,
  formatTimecode,
  matchesLength,
  parseEdl,
} from './edl';

const file = (name: string, createdAt: number): RemoteArtifact => ({
  id: `${name}-${createdAt}`,
  key: `${name}-${createdAt}`,
  name,
  mime: 'application/octet-stream',
  size: 1,
  url: '',
  createdAt,
});

const cut = (start: number, end: number) => ({
  source: 'C0103',
  start,
  end,
  beat: '',
  reason: '',
});

describe('findCutList', () => {
  test('takes the newest cut list and the newest preview', () => {
    const found = findCutList([
      file('edl.json', 1),
      file('preview.mp4', 1),
      file('edl.json', 5),
      file('preview-v2.mp4', 5),
      file('final.mp4', 9),
      file('filmstrip.png', 9),
    ]);
    expect(found?.edl.createdAt).toBe(5);
    expect(found?.video?.name).toBe('preview-v2.mp4');
  });

  test('of two from the same second, takes the one listed later', () => {
    const [a, b] = [file('edl.json', 1), file('edl-v2.json', 1)];
    expect(findCutList([a, b])?.edl.name).toBe('edl-v2.json');
  });

  test('falls back to any video, then to none', () => {
    expect(
      findCutList([file('edl.json', 1), file('final.mp4', 2)])?.video?.name
    ).toBe('final.mp4');
    expect(findCutList([file('edl.json', 1)])?.video).toBeNull();
  });

  test('a run with no cut list has none', () => {
    expect(
      findCutList([file('preview.mp4', 1), file('pedlar.json', 1)])
    ).toBeNull();
  });
});

describe('parseEdl', () => {
  test('reads the ranges in order, and leaves missing text empty', () => {
    expect(
      parseEdl(
        JSON.stringify({
          version: 1,
          sources: { C0103: '/footage/C0103.MP4' },
          ranges: [
            {
              source: 'C0103',
              start: 2.42,
              end: 6.85,
              beat: 'HOOK',
              quote: 'Ninety percent',
              reason: 'Cleanest take',
            },
            { source: 'C0108', start: '1', end: '2' },
          ],
        })
      )
    ).toEqual([
      {
        source: 'C0103',
        start: 2.42,
        end: 6.85,
        beat: 'HOOK',
        reason: 'Cleanest take',
      },
      { source: 'C0108', start: 1, end: 2, beat: '', reason: '' },
    ]);
  });

  test('says what is wrong with a file that is no cut list', () => {
    expect(() => parseEdl('<html>')).toThrow('not valid JSON');
    expect(() => parseEdl('null')).toThrow('no list of ranges');
    expect(() => parseEdl('{"ranges":{}}')).toThrow('no list of ranges');
    for (const bad of [
      null,
      { start: 1 },
      { start: 3, end: 3 },
      { start: -1, end: 2 },
    ]) {
      expect(() =>
        parseEdl(JSON.stringify({ ranges: [{ start: 0, end: 1 }, bad] }))
      ).toThrow('range 2');
    }
  });
});

describe('where a cut plays', () => {
  const cuts = [cut(10, 12), cut(3, 6), cut(40, 41)];

  test('the cuts follow each other from the start of the video', () => {
    expect(cutTimes(cuts, null)).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 5 },
      { start: 5, end: 6 },
    ]);
  });

  test('frame rounding is spread, so the last cut ends with the video', () => {
    const times = cutTimes(cuts, 6.12);
    expect(times[0].end).toBeCloseTo(2.04);
    expect(times[2].end).toBeCloseTo(6.12);
  });

  test('a video of another length is not stretched to fit', () => {
    expect(matchesLength(cuts, 6.24)).toBe(true);
    expect(matchesLength(cuts, 9)).toBe(false);
    expect(cutTimes(cuts, 9)[2]).toEqual({ start: 5, end: 6 });
  });

  test('a time belongs to the cut that starts there', () => {
    const times = cutTimes(cuts, null);
    expect(cutAt(times, 0)).toBe(0);
    expect(cutAt(times, 2)).toBe(1);
    expect(cutAt(times, 6)).toBe(-1);
  });
});

test('timecodes carry into minutes and hours', () => {
  expect(formatTimecode(2.42)).toBe('0:02.42');
  expect(formatTimecode(59.999)).toBe('1:00.00');
  expect(formatTimecode(3725.5)).toBe('1:02:05.50');
});
