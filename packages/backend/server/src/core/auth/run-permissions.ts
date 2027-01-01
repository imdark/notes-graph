import { SetMetadata } from '@nestjs/common';

import { ActionForbidden } from '../../base';

/**
 * What a run may do with its own access token, action by action.
 *
 * A run signs in with a token minted for it alone, for the person it works
 * for. That token reads and writes notes as the person does, but acting on
 * runs, secrets and credentials is granted one action at a time here. A
 * person's own tokens and sessions (a runner's included) are not limited by
 * this.
 *
 * - `any`: whatever the person may do.
 * - `self`: only on the run the token was minted for.
 * - `never`: a person, or the runner for them, has to do it.
 */
export const RUN_ACTIONS = {
  /** Queue another run. */
  'run.start': 'any',
  /** Progress, title, questions, files, checkpoints: a run's own record. */
  'run.report': 'self',
  /** Run it again. */
  'run.resume': 'self',
  'run.stop': 'self',
  /** Hand a run to another device. */
  'run.move': 'never',
  /** Say something into a run as the person who started it. */
  'run.steer': 'never',
  /** Answer a run's question, or allow it a tool. */
  'run.approve': 'never',
  'run.rate': 'never',
  /** Take a job off the queue: the answer carries its secrets' values. */
  'secret.read': 'never',
  /** Set, rename or delete a secret: a rename can put one under a known name. */
  'secret.change': 'never',
  /** Change an automation's code, or which secrets that code is given. */
  'automation.change': 'never',
  /** Get or remove a credential that outlives the run. */
  'credential.change': 'never',
  /** Devices, budgets and routing that runs are held to. */
  'fleet.change': 'never',
} as const satisfies Record<string, 'any' | 'self' | 'never'>;

export type RunAction = keyof typeof RUN_ACTIONS;

const REFUSED: Record<RunAction, string> = {
  'run.start': 'start runs',
  'run.report': 'report on another run',
  'run.resume': 'resume another run',
  'run.stop': 'stop another run',
  'run.move': 'move a run to another device',
  'run.steer': 'steer a run',
  'run.approve': 'answer or approve for a person',
  'run.rate': 'rate a run',
  'secret.read': 'claim jobs, which carry secrets',
  'secret.change': 'change secrets',
  'automation.change': 'change an automation',
  'credential.change': 'create or remove sign-ins',
  'fleet.change': 'change devices, budgets or routing',
};

/** The run an access token was minted for. */
export type TokenRun =
  | { kind: 'agent'; jobId: string }
  | { kind: 'automation'; automationId: string; runId: string };

/** The access token minted for an automation run, by name. */
export const runTokenName = (automationId: string, runId: string) =>
  `automation:${automationId}:${runId}`;

/** The access token minted for an agent run, by name. */
export const agentRunTokenName = (jobId: string) => `agent-run:${jobId}`;

/** The run a token (by its name) was minted for; null for a person's own. */
export function runOfToken(name: string | null | undefined): TokenRun | null {
  const automation = /^automation:([^:]+):([^:]+)$/.exec(name ?? '');
  if (automation) {
    return {
      kind: 'automation',
      automationId: automation[1],
      runId: automation[2],
    };
  }
  const agent = /^agent-run:([^:]+)$/.exec(name ?? '');
  return agent ? { kind: 'agent', jobId: agent[1] } : null;
}

/** The automation a token was minted for, else null. */
export const automationOfToken = (name: string | null | undefined) => {
  const run = runOfToken(name);
  return run?.kind === 'automation' ? run.automationId : null;
};

/**
 * Throw unless the token may do `action`. `isSelf` says whether the action is
 * on the token's own run, and is only asked where that decides it. A token
 * that isn't a run's passes.
 */
export async function assertRunMay(
  tokenName: string | null | undefined,
  action: RunAction,
  isSelf: (run: TokenRun) => boolean | Promise<boolean> = () => false
) {
  const run = runOfToken(tokenName);
  if (!run) return;
  const granted = RUN_ACTIONS[action];
  if (granted === 'any') return;
  if (granted === 'self' && (await isSelf(run))) return;
  throw new ActionForbidden(`A run may not ${REFUSED[action]}.`);
}

export const RUN_PERMISSION_SYMBOL = Symbol('run-permission');

/**
 * The run action a route or mutation is, checked by AuthGuard. A `self`
 * action reads the run from the route's `:workspaceId` and `:jobId`.
 *
 * Global guards don't run for a GraphQL `@ResolveField`: call `assertRunMay`
 * in one.
 */
export const RunPermission = (action: RunAction) =>
  SetMetadata(RUN_PERMISSION_SYMBOL, action);
