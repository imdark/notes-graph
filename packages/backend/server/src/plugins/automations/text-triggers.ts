import { runInNewContext } from 'node:vm';

import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import * as Y from 'yjs';

import { OnEvent } from '../../base';
import { PgWorkspaceDocStorageAdapter } from '../../core/doc';
import { Models } from '../../models';
import { AutomationService } from './service';
import { type NoteTask, noteTasks, taskRunInput } from './task-triggers';
import {
  DEFAULT_SETTLE_SECONDS,
  DEFAULT_TASK_SETTLE_SECONDS,
  type TaskTrigger,
  type TextTrigger,
  type Trigger,
} from './triggers';

/**
 * The `text` trigger: text added to a note that matches an expression starts
 * a run, once it has stayed in the note for the trigger's settle time.
 *
 * "Added" is worked out from what the note held before: the matches at the
 * last look, kept here while the server runs, or on the first look at a note
 * the matches in its last kept version (its history). A match that already
 * started a run of the automation for that note never starts another: the
 * run itself is the record, so nothing is repeated after a restart.
 */

/** One block's text, with the addresses of its links. */
export interface NoteText {
  blockId: string;
  text: string;
}

export interface TextMatch {
  blockId: string;
  /** The block's whole text, as {@link NoteText} has it. */
  text: string;
  /** What the expression matched. */
  match: string;
  /** Its capture groups, in order; null for one that took no part. */
  groups: (string | null)[];
}

/** Most of one block's text that is searched. */
const MAX_BLOCK_CHARS = 20_000;
/** Most matches taken from one note. */
const MAX_MATCHES = 200;
/** Longest one note's search may take: a pattern that backtracks is cut off. */
const MATCH_TIMEOUT_MS = 150;
/** Most new matches of one trigger in one note that are followed at a time. */
const MAX_NEW_PER_LOOK = 10;
/** Most matches waiting out their settle time at once, over all notes. */
const MAX_PENDING = 500;
/** Most notes whose last matches are remembered. */
const MAX_REMEMBERED = 5000;

/**
 * What can be searched in a note: each block's text, the addresses its text
 * links to, and the address of a link block (a bookmark or an embedded
 * video, which is what a pasted link often becomes).
 */
export function noteTexts(binary: Uint8Array): NoteText[] {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, binary);
  const texts: NoteText[] = [];
  for (const [blockId, block] of doc.getMap<unknown>('blocks')) {
    if (!(block instanceof Y.Map)) continue;
    const parts: string[] = [];
    const text = block.get('prop:text');
    if (text instanceof Y.Text) {
      const plain = text.toString();
      if (plain.trim()) parts.push(plain);
      for (const op of text.toDelta() as {
        attributes?: { link?: unknown };
      }[]) {
        const link = op.attributes?.link;
        if (typeof link === 'string' && link && !plain.includes(link)) {
          parts.push(link);
        }
      }
    }
    const url = block.get('prop:url');
    if (typeof url === 'string' && url) parts.push(url);
    if (parts.length) {
      texts.push({
        blockId,
        text: parts.join('\n').slice(0, MAX_BLOCK_CHARS),
      });
    }
  }
  return texts;
}

/** Runs inside the search's own context; see {@link findMatches}. */
const SEARCH = `(() => {
  const re = new RegExp(pattern, flags);
  const texts = JSON.parse(textsJson);
  const found = [];
  for (let i = 0; i < texts.length && found.length < max; i++) {
    re.lastIndex = 0;
    let m;
    while (found.length < max && (m = re.exec(texts[i]))) {
      if (!m[0]) { re.lastIndex++; continue; }
      found.push([i, m[0], m.slice(1).map(g => (g === undefined ? null : g))]);
    }
  }
  return JSON.stringify(found);
})()`;

/**
 * Every match of the trigger's expression in these texts. The search runs
 * under a time limit, since the expression is a person's: one that never
 * finishes is cut off and finds nothing.
 */
export function findMatches(
  texts: NoteText[],
  trigger: Pick<TextTrigger, 'pattern' | 'flags'>
): TextMatch[] {
  if (!texts.length) return [];
  const flags = Array.from(new Set(`g${trigger.flags ?? ''}`)).join('');
  const found = JSON.parse(
    runInNewContext(
      SEARCH,
      {
        pattern: trigger.pattern,
        flags,
        textsJson: JSON.stringify(texts.map(t => t.text)),
        max: MAX_MATCHES,
      },
      { timeout: MATCH_TIMEOUT_MS }
    ) as string
  ) as [number, string, (string | null)[]][];
  return found.map(([index, match, groups]) => ({
    blockId: texts[index].blockId,
    text: texts[index].text,
    match,
    groups,
  }));
}

/** What a run started by a text trigger is given as `input`. */
export function textRunInput(
  docId: string,
  trigger: TextTrigger,
  found: TextMatch
) {
  return {
    trigger: 'text',
    pattern: trigger.pattern,
    docId,
    blockId: found.blockId,
    // As a hand-off from a line gives them, so code written for one reads
    // the other.
    blockIds: [found.blockId],
    text: found.text,
    match: found.match,
    groups: found.groups,
  };
}

const textTriggers = (automation: { triggers: unknown }, docId: string) =>
  (automation.triggers as Trigger[]).filter(
    (trigger): trigger is TextTrigger =>
      trigger.type === 'text' && (!trigger.docId || trigger.docId === docId)
  );

const taskTriggers = (automation: { triggers: unknown }, docId: string) =>
  (automation.triggers as Trigger[]).filter(
    (trigger): trigger is TaskTrigger =>
      trigger.type === 'task' && trigger.docId === docId
  );

const sameTrigger = (a: TextTrigger, b: TextTrigger) =>
  a.pattern === b.pattern &&
  (a.flags ?? '') === (b.flags ?? '') &&
  (a.docId ?? '') === (b.docId ?? '');

@Injectable()
export class TextTriggerWatcher implements OnModuleDestroy {
  private readonly logger = new Logger(TextTriggerWatcher.name);
  /** The matches each trigger found in each note at its last look. */
  private readonly seen = new Map<string, Set<string>>();
  /** The matches and tasks waiting out their settle time. */
  private readonly pending = new Map<string, () => void>();
  /** The words each waiting task had when its wait began. */
  private readonly waitingTasks = new Map<string, string>();
  /**
   * How long a first look at a note waits before reading its history: the
   * version this change replaced is kept just after the change is saved.
   */
  protected historyWaitMs = 1000;

  constructor(
    private readonly models: Models,
    private readonly storage: PgWorkspaceDocStorageAdapter,
    private readonly automations: AutomationService
  ) {}

  onModuleDestroy() {
    for (const cancel of this.pending.values()) cancel();
    this.pending.clear();
    this.waitingTasks.clear();
  }

  /** Call `fn` after `ms`; returns what cancels it. */
  protected later(ms: number, fn: () => void): () => void {
    const timer = setTimeout(fn, ms);
    timer.unref?.();
    return () => clearTimeout(timer);
  }

  @OnEvent('doc.snapshot.updated')
  async onSnapshot({
    workspaceId,
    docId,
    blob,
  }: Events['doc.snapshot.updated']) {
    // The workspace's own doc is its list of notes, not a note.
    if (workspaceId === docId) return;
    try {
      const automations =
        await this.models.automation.listWithNoteTriggers(workspaceId);
      if (!automations.length) return;
      let texts: NoteText[] | null = null;
      let tasks: NoteTask[] | null = null;
      for (const automation of automations) {
        for (const trigger of textTriggers(automation, docId)) {
          texts ??= noteTexts(blob);
          await this.look(workspaceId, docId, automation.id, trigger, texts);
        }
        // Several task triggers on one note are one: a task starts one run.
        const [trigger] = taskTriggers(automation, docId);
        if (trigger) {
          tasks ??= noteTasks(blob);
          await this.lookForTasks(workspaceId, automation.id, trigger, tasks);
        }
      }
    } catch (err) {
      this.logger.warn(
        `text triggers on ${workspaceId}/${docId}: ${(err as Error).message}`
      );
    }
  }

  /** Follow the matches this change added to the note. */
  private async look(
    workspaceId: string,
    docId: string,
    automationId: string,
    trigger: TextTrigger,
    texts: NoteText[]
  ) {
    const key = `${automationId}\n${trigger.pattern}\n${trigger.flags ?? ''}\n${docId}`;
    const now = new Set(findMatches(texts, trigger).map(found => found.match));
    const before =
      this.seen.get(key) ??
      (await this.inHistory(workspaceId, docId, binary =>
        findMatches(noteTexts(binary), trigger).map(found => found.match)
      ));
    this.remember(key, now);
    let followed = 0;
    for (const match of now) {
      if (before.has(match)) continue;
      const waiting = `${key}\n${match}`;
      if (this.pending.has(waiting)) continue;
      if (followed++ >= MAX_NEW_PER_LOOK || this.pending.size >= MAX_PENDING) {
        this.logger.warn(
          `automation ${automationId}: too many new matches in ${docId}; the rest are left`
        );
        break;
      }
      const seconds = trigger.settleSeconds ?? DEFAULT_SETTLE_SECONDS;
      this.pending.set(
        waiting,
        this.later(seconds * 1000, () => {
          this.pending.delete(waiting);
          this.settled(workspaceId, docId, automationId, trigger, match).catch(
            err => {
              this.logger.warn(
                `automation ${automationId} on text in ${docId}: ${(err as Error).message}`
              );
            }
          );
        })
      );
    }
  }

  /** Follow the tasks this change added to the note, and those still being written. */
  private async lookForTasks(
    workspaceId: string,
    automationId: string,
    trigger: TaskTrigger,
    tasks: NoteTask[]
  ) {
    const docId = trigger.docId;
    const key = `${automationId}\ntask\n${docId}`;
    const before =
      this.seen.get(key) ??
      (await this.inHistory(workspaceId, docId, binary =>
        noteTasks(binary).map(task => task.blockId)
      ));
    this.remember(key, new Set(tasks.map(task => task.blockId)));
    let followed = 0;
    for (const task of tasks) {
      const waiting = `${key}\n${task.blockId}`;
      if (this.pending.has(waiting)) {
        // Still being written: its wait starts over.
        if (this.waitingTasks.get(waiting) === task.text) continue;
        this.pending.get(waiting)?.();
      } else if (before.has(task.blockId)) {
        continue;
      } else if (
        followed++ >= MAX_NEW_PER_LOOK ||
        this.pending.size >= MAX_PENDING
      ) {
        this.logger.warn(
          `automation ${automationId}: too many new tasks in ${docId}; the rest are left`
        );
        break;
      }
      this.waitForTask(workspaceId, automationId, trigger, waiting, task);
    }
  }

  private waitForTask(
    workspaceId: string,
    automationId: string,
    trigger: TaskTrigger,
    waiting: string,
    task: NoteTask
  ) {
    const seconds = trigger.settleSeconds ?? DEFAULT_TASK_SETTLE_SECONDS;
    this.waitingTasks.set(waiting, task.text);
    this.pending.set(
      waiting,
      this.later(seconds * 1000, () => {
        this.pending.delete(waiting);
        this.waitingTasks.delete(waiting);
        this.taskSettled(
          workspaceId,
          automationId,
          trigger,
          waiting,
          task
        ).catch(err => {
          this.logger.warn(
            `automation ${automationId} on a task in ${trigger.docId}: ${(err as Error).message}`
          );
        });
      })
    );
  }

  /** The wait is over: start the run if the task is as it was, and to do. */
  private async taskSettled(
    workspaceId: string,
    automationId: string,
    trigger: TaskTrigger,
    waiting: string,
    task: NoteTask
  ) {
    const docId = trigger.docId;
    const automation = await this.models.automation.get(
      workspaceId,
      automationId
    );
    // Turned off, deleted, or the trigger taken away while this waited.
    if (!automation?.enabled || !taskTriggers(automation, docId).length) return;
    const record = await this.storage.getDoc(workspaceId, docId);
    if (!record) return;
    const now = noteTasks(record.bin).find(
      found => found.blockId === task.blockId
    );
    // Deleted, emptied, ticked or taken by someone.
    if (!now) return;
    if (now.text !== task.text) {
      // Written on since, by a change not yet looked at: wait again.
      if (!this.pending.has(waiting)) {
        this.waitForTask(workspaceId, automationId, trigger, waiting, now);
      }
      return;
    }
    if (
      await this.models.automation.hasTaskRun(automationId, docId, task.blockId)
    ) {
      return;
    }
    await this.automations.start(
      automation,
      { type: 'task', docId, blockId: task.blockId },
      taskRunInput(trigger, now)
    );
  }

  private remember(key: string, matches: Set<string>) {
    this.seen.delete(key);
    this.seen.set(key, matches);
    if (this.seen.size > MAX_REMEMBERED) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
  }

  /**
   * What the note's last kept version held, as `read` finds it: what was
   * there before this change, for a note not looked at since the server
   * started. A note with no kept version is new, and everything in it was
   * added.
   */
  private async inHistory(
    workspaceId: string,
    docId: string,
    read: (binary: Uint8Array) => string[]
  ): Promise<Set<string>> {
    if (this.historyWaitMs) {
      await new Promise<void>(resolve =>
        this.later(this.historyWaitMs, resolve)
      );
    }
    const latest = await this.models.history.getLatest(workspaceId, docId);
    const version = latest
      ? await this.models.history.get(workspaceId, docId, latest.timestamp)
      : null;
    if (!version) return new Set();
    return new Set(read(version.blob));
  }

  /** The settle time is over: start the run if the match is still there. */
  private async settled(
    workspaceId: string,
    docId: string,
    automationId: string,
    trigger: TextTrigger,
    match: string
  ) {
    const automation = await this.models.automation.get(
      workspaceId,
      automationId
    );
    // Turned off, deleted, or the trigger changed while this waited.
    if (
      !automation?.enabled ||
      !textTriggers(automation, docId).some(now => sameTrigger(now, trigger))
    ) {
      return;
    }
    const record = await this.storage.getDoc(workspaceId, docId);
    if (!record) return;
    const found = findMatches(noteTexts(record.bin), trigger).find(
      found => found.match === match
    );
    // Typed over, or taken out again.
    if (!found) return;
    if (await this.models.automation.hasTextRun(automationId, docId, match)) {
      return;
    }
    await this.automations.start(
      automation,
      { type: 'text', docId, blockId: found.blockId, match },
      textRunInput(docId, trigger, found)
    );
  }
}
