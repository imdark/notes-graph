import * as Y from 'yjs';

import { readStatus } from '../registry/task-status';
import type { TaskTrigger } from './triggers';

/**
 * The `task` trigger's reading of a note: its open tasks. A task is what the
 * registry calls one (task-status.ts): a block with a status chip, a typed
 * status, or a checkbox. Open means to do: an unticked checkbox, `[ ]` or
 * TODO. The watcher that follows them is TextTriggerWatcher.
 */

export interface NoteTask {
  blockId: string;
  /** The task's words, without its status. */
  text: string;
}

const OPEN_STATUSES = new Set(['[ ]', 'TODO']);
/** Most of one task's text that is handed to a run. */
const MAX_TASK_CHARS = 20_000;

/** The open tasks in a note that say something, by block. */
export function noteTasks(binary: Uint8Array): NoteTask[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const tasks: NoteTask[] = [];
  for (const [blockId, block] of doc.getMap<unknown>('blocks')) {
    if (!(block instanceof Y.Map)) continue;
    const status = readStatus(block as Y.Map<unknown>);
    if (!status || !OPEN_STATUSES.has(status.text)) continue;
    const text = (block.get('prop:text') as Y.Text)
      .toString()
      .slice(status.length)
      .trim()
      .slice(0, MAX_TASK_CHARS);
    // A checkbox nobody has written in yet is not a task to act on.
    if (text) tasks.push({ blockId, text });
  }
  return tasks;
}

/** What a run started by a task trigger is given as `input`. */
export function taskRunInput(trigger: TaskTrigger, task: NoteTask) {
  return {
    trigger: 'task',
    docId: trigger.docId,
    blockId: task.blockId,
    // As a hand-off from a line gives them, so code written for one reads
    // the other.
    blockIds: [task.blockId],
    text: task.text,
  };
}
