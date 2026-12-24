import type { Workbench } from '@notesgraph/core/modules/workbench';

/** What a tapped notification, widget or launcher icon is about. */
export interface NotificationTarget {
  workspaceId?: string;
  docId?: string;
  blockId?: string;
  /** YYYY-MM-DD: that day's journal, or the page to start it from. */
  journal?: string;
  /** A finished run's job: its log on the Agents page, over the note. */
  jobId?: string;
  /** With `jobId`: a question of that run's, to open a chat about. */
  askQuestionId?: string;
  /** Capture mode, from the "NotesGraph Capture" launcher icon. */
  capture?: boolean;
}

/**
 * A page to open rather than a note: capture mode, a journal day, or a run's
 * log, which wins over the note it ran on. Null when the target is a note.
 */
export function targetPage(target: NotificationTarget): string | null {
  if (target.capture) return '/capture';
  if (target.journal) {
    return `/journals?date=${encodeURIComponent(target.journal)}`;
  }
  if (target.jobId) {
    const ask = target.askQuestionId
      ? `&ask=${encodeURIComponent(target.askQuestionId)}`
      : '';
    return `/agents?job=${encodeURIComponent(target.jobId)}${ask}`;
  }
  return null;
}

/**
 * Open the target in the workspace that is showing. False, for native to ask
 * again, until the workspace's page is on screen: the workspace is current
 * before its root doc has loaded, and a page opened in between is replaced by
 * the first URL as the workbench is bound to the router, which left a
 * notification pressed with the app closed on the home page.
 */
export function openTarget(
  workbench: Pick<Workbench, 'basename$' | 'open' | 'openDoc'>,
  workspaceId: string,
  target: NotificationTarget
): boolean {
  if (workbench.basename$.value !== `/workspace/${workspaceId}`) return false;
  const page = targetPage(target);
  if (page) {
    workbench.open(page);
  } else if (target.docId) {
    // A fresh refreshKey makes the editor jump again even when this note
    // is already open at this block, scrolled away since.
    workbench.openDoc({
      docId: target.docId,
      ...(target.blockId
        ? {
            blockIds: [target.blockId],
            refreshKey: 'notification-' + Date.now(),
          }
        : {}),
    });
  } else {
    workbench.open('/agents');
  }
  return true;
}
