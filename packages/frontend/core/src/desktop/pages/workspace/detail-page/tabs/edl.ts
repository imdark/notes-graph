import type { RemoteArtifact } from '@notesgraph/core/modules/agents';

/**
 * A video run's cut list (an EDL, edit decision list), as the video-use skill
 * writes it to edit/edl.json: ranges of the source footage, in the order they
 * play.
 */
export interface EdlCut {
  /** The name the cut list gives the footage, e.g. "C0103". */
  source: string;
  /** In and out points in the source, in seconds. */
  start: number;
  end: number;
  /** What the cut does in the story, e.g. "HOOK". */
  beat: string;
  reason: string;
}

export interface CutTime {
  /** Where the cut plays in the rendered video, in seconds. */
  start: number;
  end: number;
}

const EDL_NAME = /(^|[-_. ])edl([-_. ].*)?\.json$/i;
const VIDEO_NAME = /\.(mp4|webm|mov|m4v)$/i;

/** Of two made in the same second, the one listed later. */
const newest = (artifacts: RemoteArtifact[]) =>
  artifacts.reduce<RemoteArtifact | null>(
    (best, item) => (best && best.createdAt > item.createdAt ? best : item),
    null
  );

/**
 * The newest cut list a run uploaded, with the video to play it in: its
 * newest preview, or its newest video when none is called a preview. Null
 * for a run with no cut list.
 */
export const findCutList = (
  artifacts: RemoteArtifact[]
): { edl: RemoteArtifact; video: RemoteArtifact | null } | null => {
  const edl = newest(artifacts.filter(({ name }) => EDL_NAME.test(name)));
  if (!edl) return null;
  const videos = artifacts.filter(({ name }) => VIDEO_NAME.test(name));
  const previews = videos.filter(({ name }) => /preview/i.test(name));
  return { edl, video: newest(previews.length ? previews : videos) };
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Throws, saying what is wrong, when the text is not a cut list. */
export const parseEdl = (json: string): EdlCut[] => {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('it is not valid JSON.');
  }
  const ranges = (data as { ranges?: unknown } | null)?.ranges;
  if (!Array.isArray(ranges)) throw new Error('it has no list of ranges.');
  return ranges.map((range: Record<string, unknown> | null, index) => {
    const start = Number(range?.start ?? NaN);
    const end = Number(range?.end ?? NaN);
    if (!(start >= 0 && end > start && Number.isFinite(end))) {
      throw new Error(`range ${index + 1} has no valid start and end.`);
    }
    return {
      source: text(range?.source),
      start,
      end,
      beat: text(range?.beat),
      reason: text(range?.reason),
    };
  });
};

export const totalLength = (cuts: EdlCut[]) =>
  cuts.reduce((sum, { start, end }) => sum + end - start, 0);

/**
 * Whether a video is as long as the cut list says. Each cut is rounded to
 * whole frames as it renders, so more cuts may drift more; the render's own
 * report (CUT_REPORT_SCRIPT on the server) allows the same.
 */
export const matchesLength = (cuts: EdlCut[], duration: number) =>
  Math.abs(duration - totalLength(cuts)) <= 0.1 + 0.05 * cuts.length;

/**
 * Where each cut plays in the rendered video: one after the other, with the
 * rounding of a matching video spread over them so the last doesn't slip.
 */
export const cutTimes = (
  cuts: EdlCut[],
  duration: number | null
): CutTime[] => {
  const drift =
    duration !== null && cuts.length && matchesLength(cuts, duration)
      ? (duration - totalLength(cuts)) / cuts.length
      : 0;
  let at = 0;
  return cuts.map(cut => {
    const start = at;
    at += Math.max(0, cut.end - cut.start + drift);
    return { start, end: at };
  });
};

/** The cut playing at a time, or -1 past the last one. */
export const cutAt = (times: CutTime[], time: number) =>
  times.findIndex(({ start, end }) => time >= start && time < end);

/** Seconds as 1:02.50, or 1:01:02.50 from an hour up. */
export const formatTimecode = (seconds: number) => {
  const hundredths = Math.round(seconds * 100);
  const pad = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(hundredths / 360000);
  const minutes = Math.floor(hundredths / 6000) % 60;
  const rest = `${pad(Math.floor(hundredths / 100) % 60)}.${pad(hundredths % 100)}`;
  return hours ? `${hours}:${pad(minutes)}:${rest}` : `${minutes}:${rest}`;
};
