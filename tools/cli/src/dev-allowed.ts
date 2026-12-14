/**
 * Why a dev server may not start here, or null when it may.
 *
 * NOTESGRAPH_NO_DEV_SERVER is set on hosts that cannot afford one. The cloud
 * agent runner shares the production box: on 2026-12-14 a job's web and
 * mobile dev servers took 5 GB there and the app answered 502 until they
 * were stopped. `1`/`true` gives the stock reason; any other text is shown
 * as the reason.
 */
export function devServerRefusal(
  env: Record<string, string | undefined> = process.env
): string | null {
  const value = env.NOTESGRAPH_NO_DEV_SERVER?.trim();
  if (!value || value === '0' || value.toLowerCase() === 'false') return null;
  const reason =
    value === '1' || value.toLowerCase() === 'true'
      ? 'this host has no memory to spare for one'
      : value;
  return [
    `Dev servers are turned off here (NOTESGRAPH_NO_DEV_SERVER): ${reason}.`,
    'Check the change with tests, typecheck and lint instead, and say in the',
    'pull request that it was not seen in a browser. Do not start the bundler',
    'another way.',
  ].join('\n');
}
