/**
 * Where a task sits on a timeline, worked out from the stamps it already
 * carries, so a Gantt chart of plain to-dos fills itself in.
 */
import { inferLaneRole } from './org-lanes';
import { orgStatusLabel } from './org-status';

export type TimelineEdge = 'start' | 'end';

export type TaskTimelineInput = {
  scheduled?: number | null;
  deadline?: number | null;
  started?: number | null;
  closed?: number | null;
  created?: number | null;
  /** When the note holding the task was made: the last resort for a start. */
  noteCreated?: number | null;
  /** The task's org status text (`[ ]`, `[-]`, `BLOCKED`…), if it has one. */
  statusText?: string | null;
};

/** Statuses that ended the task without finishing it. */
const DROPPED = /^(cancel|fail)/i;

const isTime = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export const isDoneStatus = (statusText: string | null | undefined) =>
  !!statusText && inferLaneRole(orgStatusLabel(statusText)) === 'done';

const isUnderWay = (statusText: string | null | undefined) =>
  !!statusText &&
  !DROPPED.test(statusText) &&
  !['start', 'done'].includes(inferLaneRole(orgStatusLabel(statusText)));

/**
 * A task's bar. The end is when it closed, else its deadline, else today for
 * a task under way; a task not begun and with no deadline has none, and shows
 * as a single day. The start is the first of planned, started, created and
 * the note's own date that isn't after the end, so a task closed ahead of
 * its planned start still gets a bar.
 */
export function taskTimeline(
  task: TaskTimelineInput,
  now: number
): { start: number | null; end: number | null } {
  const ends = isDoneStatus(task.statusText)
    ? [task.closed, task.deadline]
    : [task.deadline];
  let end = ends.find(isTime) ?? null;
  if (end === null && isUnderWay(task.statusText)) {
    end = new Date(now).setHours(0, 0, 0, 0);
  }

  const starts = [
    task.scheduled,
    task.started,
    task.created,
    task.noteCreated,
  ].filter(isTime);
  // Compared by day: a task made this afternoon and due today starts today.
  const lastDay = end === null ? Infinity : new Date(end).setHours(23, 59, 59);
  const start = starts.find(time => time <= lastDay) ?? end;
  return { start: start ?? null, end };
}

/** Which edge of the timeline a date column stands for, by its name. */
export function timelineEdgeForDateColumn(name: string): TimelineEdge | null {
  switch (name.trim().toLowerCase()) {
    case 'timeline start':
      return 'start';
    case 'timeline end':
      return 'end';
    default:
      return null;
  }
}
