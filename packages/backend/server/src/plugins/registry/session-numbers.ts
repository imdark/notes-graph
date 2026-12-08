import { Injectable } from '@nestjs/common';

/**
 * The number a session goes by until it has a title ("Claude Session (2)").
 *
 * Each live session of a harness in a workspace holds the lowest number no
 * other holds, and keeps it until it ends, so a list of untitled sessions
 * stays told apart without the numbers climbing forever. Terminal sessions
 * and reported `wf ai` sessions draw from the same numbers: they sit in one
 * list. In memory, like the sessions it numbers.
 */
@Injectable()
export class SessionNumbers {
  /** scope ("workspace harness") → session id → its number. */
  private readonly held = new Map<string, Map<string, number>>();

  private scope(workspaceId: string, harness: string) {
    return `${workspaceId}\n${harness}`;
  }

  take(workspaceId: string, harness: string, id: string): number {
    const scope = this.scope(workspaceId, harness);
    const held = this.held.get(scope) ?? new Map<string, number>();
    this.held.set(scope, held);
    const mine = held.get(id);
    if (mine) return mine;
    const used = new Set(held.values());
    let number = 1;
    while (used.has(number)) number += 1;
    held.set(id, number);
    return number;
  }

  release(workspaceId: string, harness: string, id: string): void {
    const scope = this.scope(workspaceId, harness);
    const held = this.held.get(scope);
    if (!held) return;
    held.delete(id);
    if (held.size === 0) this.held.delete(scope);
  }
}
