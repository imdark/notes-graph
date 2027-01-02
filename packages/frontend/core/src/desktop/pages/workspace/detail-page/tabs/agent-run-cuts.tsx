import { Button } from '@notesgraph/component';
import {
  RemoteAgentRunnerService,
  type RemoteArtifact,
} from '@notesgraph/core/modules/agents';
import { WorkspaceService } from '@notesgraph/core/modules/workspace';
import { useService } from '@notesgraph/infra';
import clsx from 'clsx';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';

import * as styles from './agent-run-cuts.css';
import * as agentStyles from './agents.css';
import {
  cutAt,
  type CutTime,
  cutTimes,
  type EdlCut,
  formatTimecode,
  matchesLength,
  parseEdl,
  totalLength,
} from './edl';

/** Wide enough for a card on a 2x screen. */
const THUMBNAIL_WIDTH = 352;
/** A cut stops this far before its end, so its own last frame stays up. */
const LAST_FRAME = 0.04;

/**
 * Draws the middle frame of each cut into its card. A second, hidden video
 * does the seeking, so the one on screen stays where the reader left it.
 */
const useThumbnails = (
  videoUrl: string | null,
  times: CutTime[],
  strip: RefObject<HTMLOListElement | null>
) => {
  useEffect(() => {
    if (!videoUrl || !times.length) return;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    let index = 0;
    const seek = () => {
      if (index >= times.length) return;
      const { start, end } = times[index];
      video.currentTime = (start + end) / 2;
    };
    const draw = () => {
      const canvas = strip.current?.querySelectorAll('canvas')[index];
      if (canvas && video.videoWidth) {
        canvas.width = THUMBNAIL_WIDTH;
        canvas.height = Math.round(
          (THUMBNAIL_WIDTH * video.videoHeight) / video.videoWidth
        );
        canvas
          .getContext('2d')
          ?.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
      index++;
      seek();
    };
    video.addEventListener('loadeddata', seek, { once: true });
    video.addEventListener('seeked', draw);
    video.src = videoUrl;
    return () => {
      video.removeEventListener('loadeddata', seek);
      video.removeEventListener('seeked', draw);
      // Dropping the source is what ends the download.
      video.removeAttribute('src');
      video.load();
    };
  }, [videoUrl, times, strip]);
};

const CutBoard = ({
  cuts,
  videoUrl,
  videoName,
}: {
  cuts: EdlCut[];
  videoUrl: string | null;
  videoName: string | null;
}) => {
  const player = useRef<HTMLVideoElement>(null);
  const strip = useRef<HTMLOListElement>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [current, setCurrent] = useState(-1);
  const times = useMemo(() => cutTimes(cuts, duration), [cuts, duration]);
  // The cut a card is playing, to stop at its end. Null while the reader
  // plays the video itself, which runs on.
  const playing = useRef<CutTime | null>(null);
  // The thumbnails wait for the duration: it moves the cuts slightly.
  useThumbnails(duration === null ? null : videoUrl, times, strip);

  // `timeupdate` comes about four times a second, which would run well into
  // the next cut; a frame callback stops on time.
  const frame = useRef(0);
  const stopAtEnd = () => {
    const video = player.current;
    const cut = playing.current;
    if (!video || !cut || video.paused || video.seeking) return;
    if (video.currentTime < cut.end - LAST_FRAME) return;
    playing.current = null;
    video.pause();
    if (video.currentTime > cut.end) video.currentTime = cut.end - LAST_FRAME;
  };
  const watchEnd = () => {
    cancelAnimationFrame(frame.current);
    const tick = () => {
      stopAtEnd();
      if (!playing.current || player.current?.paused !== false) return;
      frame.current = requestAnimationFrame(tick);
    };
    tick();
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const play = (index: number) => {
    const video = player.current;
    if (!video) return;
    playing.current = times[index];
    video.currentTime = times[index].start;
    setCurrent(index);
    // Rejects when another card is pressed first, or when the video can't
    // play, which `onError` reports.
    video.play().catch(() => {});
    watchEnd();
  };

  const onSeeking = () => {
    const time = player.current?.currentTime ?? 0;
    const cut = playing.current;
    // The reader moved the video out of the cut, so it is theirs again.
    if (cut && (time < cut.start - LAST_FRAME || time > cut.end)) {
      playing.current = null;
    }
  };

  const onTime = () => {
    // A hidden tab gets no frame callbacks, but it still gets these.
    stopAtEnd();
    const video = player.current;
    if (!video || !video.duration) return;
    // At its very end the video is past the last cut, which just played.
    setCurrent(
      cutAt(times, Math.min(video.currentTime, video.duration - 0.01))
    );
  };

  useEffect(() => {
    if (current < 0) return;
    const list = strip.current;
    const card = list?.children[current] as HTMLElement | undefined;
    if (!list || !card) return;
    // Not scrollIntoView, which would scroll the dialog too.
    const left = card.offsetLeft - list.offsetLeft;
    if (
      left < list.scrollLeft ||
      left + card.offsetWidth > list.scrollLeft + list.clientWidth
    ) {
      list.scrollLeft = left;
    }
  }, [current]);

  const total = totalLength(cuts);
  const canPlay = !!videoUrl && !failed;

  return (
    <div className={styles.board} data-testid="agent-run-cuts">
      {videoUrl && !failed ? (
        <video
          ref={player}
          className={styles.player}
          src={videoUrl}
          controls
          playsInline
          preload="metadata"
          aria-label={videoName ?? undefined}
          onLoadedMetadata={event => setDuration(event.currentTarget.duration)}
          onError={() => setFailed(true)}
          onSeeking={onSeeking}
          onTimeUpdate={onTime}
          // A cut paused midway and played on still stops at its end.
          onPlay={watchEnd}
          onEnded={() => {
            playing.current = null;
          }}
          data-testid="agent-run-cuts-player"
        />
      ) : (
        <p className={agentStyles.empty} data-testid="agent-run-cuts-no-video">
          {failed
            ? `Couldn't play ${videoName}, so these cuts can only be read.`
            : 'The run sent no preview video, so these cuts can only be read.'}
        </p>
      )}
      <p className={styles.summary}>
        {cuts.length} cut{cuts.length === 1 ? '' : 's'}, {formatTimecode(total)}{' '}
        in total.
        {canPlay ? ' Press a card to play its cut.' : ''}
      </p>
      {canPlay && duration !== null && !matchesLength(cuts, duration) ? (
        <p
          className={agentStyles.empty}
          role="status"
          data-testid="agent-run-cuts-mismatch"
        >
          {videoName} is {formatTimecode(duration)} long, not{' '}
          {formatTimecode(total)}, so it may be from another cut list and the
          cards may play the wrong part.
        </p>
      ) : null}
      <ol ref={strip} className={styles.strip}>
        {cuts.map((cut, index) => (
          <li key={index} className={styles.item}>
            <button
              type="button"
              className={clsx(
                styles.card,
                index === current && styles.currentCard
              )}
              aria-current={index === current ? 'true' : undefined}
              disabled={!canPlay}
              onClick={() => play(index)}
              data-testid="agent-run-cut"
            >
              {canPlay ? (
                <canvas className={styles.thumbnail} aria-hidden="true" />
              ) : null}
              <span className={styles.beat}>
                {index + 1}
                {cut.beat ? `. ${cut.beat}` : ''}
              </span>
              <span className={styles.source}>{cut.source}</span>
              <span className={styles.time}>
                {formatTimecode(cut.start)} to {formatTimecode(cut.end)}
              </span>
              {cut.reason ? (
                <span className={styles.reason}>{cut.reason}</span>
              ) : null}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
};

/**
 * A video run's cut list as a strip of cards, one per cut, each playing its
 * part of the run's preview.
 */
export const AgentRunCuts = ({
  edl,
  video,
}: {
  edl: RemoteArtifact;
  video: RemoteArtifact | null;
}) => {
  const remoteRunner = useService(RemoteAgentRunnerService);
  const workspaceId = useService(WorkspaceService).workspace.id;
  const [cuts, setCuts] = useState<EdlCut[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { key, name } = edl;

  useEffect(() => {
    const controller = new AbortController();
    setCuts(null);
    setError(null);
    remoteRunner
      .blobText(workspaceId, key, controller.signal)
      .then(text => {
        if (!controller.signal.aborted) setCuts(parseEdl(text));
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, [remoteRunner, workspaceId, key, attempt]);

  if (error !== null) {
    return (
      <div className={styles.board}>
        <p
          className={agentStyles.empty}
          role="alert"
          data-testid="agent-run-cuts-error"
        >
          Couldn&apos;t read {name}: {error}
        </p>
        <div>
          <Button onClick={() => setAttempt(n => n + 1)}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!cuts) {
    return (
      <p className={agentStyles.empty} role="status">
        Loading the cuts…
      </p>
    );
  }
  if (!cuts.length) {
    return (
      <p className={agentStyles.empty} data-testid="agent-run-cuts-empty">
        {name} has no cuts in it yet.
      </p>
    );
  }
  const videoUrl = video ? remoteRunner.blobUrl(workspaceId, video.key) : null;
  return (
    <CutBoard
      key={`${key} ${videoUrl}`}
      cuts={cuts}
      videoUrl={videoUrl}
      videoName={video?.name ?? null}
    />
  );
};
