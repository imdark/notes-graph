import { PriorityQueue } from './priority-queue';

export class AsyncPriorityQueue extends PriorityQueue {
  private _resolveUpdate: (() => void) | null = null;
  private _waitForUpdate: Promise<void> | null = null;

  async asyncPop(
    minimumPriority?: number,
    abort?: AbortSignal
  ): Promise<string> {
    const update = this.pop(minimumPriority);
    if (update) {
      return update;
    } else {
      if (!this._waitForUpdate) {
        this._waitForUpdate = new Promise(resolve => {
          this._resolveUpdate = resolve;
        });
      }

      await Promise.race([
        this._waitForUpdate,
        new Promise((_, reject) => {
          if (abort?.aborted) {
            reject(abort?.reason);
          }
          abort?.addEventListener('abort', () => {
            reject(abort.reason);
          });
        }),
      ]);

      return this.asyncPop(minimumPriority, abort);
    }
  }

  /**
   * Waits until a job is pushed (or reprioritized) or `ms` pass, taking
   * nothing off the queue, so the caller can then pick which job to pop.
   */
  async waitForPush(ms: number, abort?: AbortSignal): Promise<void> {
    if (!this._waitForUpdate) {
      this._waitForUpdate = new Promise(resolve => {
        this._resolveUpdate = resolve;
      });
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    try {
      await Promise.race([
        this._waitForUpdate,
        new Promise<void>(resolve => {
          timer = setTimeout(resolve, ms);
        }),
        new Promise<void>((_, reject) => {
          if (abort?.aborted) {
            reject(abort.reason);
            return;
          }
          onAbort = () => reject(abort?.reason);
          abort?.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (onAbort) abort?.removeEventListener('abort', onAbort);
    }
  }

  override push(id: string, priority: number = 0) {
    super.push(id, priority);
    this.notify();
  }

  /** Wakes whoever is waiting, as a push would. */
  notify() {
    if (this._resolveUpdate) {
      const resolve = this._resolveUpdate;
      this._resolveUpdate = null;
      this._waitForUpdate = null;
      resolve();
    }
  }
}
