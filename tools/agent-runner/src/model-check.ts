/**
 * Say when a run was served by another model than the one it was routed to,
 * or billed another way than the runner is set up for.
 *
 * The router hands Claude Code an alias (opus, sonnet, ...) and a fallback.
 * An overloaded model, a fallback or an SDK build that maps the alias
 * differently can put a whole run on a lower model with nothing in the
 * transcript to show it. LifeOS added its ModelDriftGuard after exactly that
 * (danielmiessler/LifeOS hooks/ModelDriftGuard.hook.ts). wf's local runner
 * gets the same check in PERSONAL-383.
 */
import type { ModelRoute } from './api';

/** Claude Code's background helper; its use says nothing about the routed model. */
const HELPER = 'haiku';

/** Whether a model id belongs to an alias's family: claude-opus-5-5 is opus. */
export const ofFamily = (model: string, alias: string) =>
  model.toLowerCase().includes(alias.toLowerCase());

/**
 * One line for the transcript when the run did not run on its route; null
 * when it did, or when there is nothing to compare (no route, no init).
 */
export function modelDrift(
  route: ModelRoute | undefined,
  started: string | null,
  used: string[]
): string | null {
  if (!route?.model) return null;
  const alias = route.model;
  const fallback = route.fallbackModel;
  if (started && !ofFamily(started, alias)) {
    return (
      `this run was routed to ${alias} but started on ${started}` +
      (fallback && ofFamily(started, fallback) ? ' (its fallback)' : '') +
      '.'
    );
  }
  // A run whose answers came from other models only: the fallback took over.
  const answered = used.filter(
    model => alias === HELPER || !ofFamily(model, HELPER)
  );
  if (answered.length && !answered.some(model => ofFamily(model, alias))) {
    return (
      `this run was routed to ${alias}, but every answer came from ` +
      `${answered.join(', ')}` +
      (fallback && answered.some(model => ofFamily(model, fallback))
        ? ' (its fallback)'
        : '') +
      '.'
    );
  }
  return null;
}

/**
 * One line when the run was billed to the API while the runner is set up
 * for a Claude subscription; null otherwise. A run that takes API credit
 * without anyone choosing that is how background jobs ran up bills.
 */
export function billingDrift(
  subscription: boolean,
  apiKeySource: string | null
): string | null {
  if (subscription && apiKeySource === 'ANTHROPIC_API_KEY') {
    return (
      'this runner signs in with a Claude subscription, but the run was ' +
      'billed to an Anthropic API key.'
    );
  }
  return null;
}
