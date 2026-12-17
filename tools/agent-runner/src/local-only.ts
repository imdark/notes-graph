/**
 * Why a file must stay on this machine, or null when it may be uploaded.
 * scripts/verify-app.sh saves each shot's page HTML under .verify/; the HTML
 * holds whatever the page held (tokens in links, note text), so only the
 * screenshots leave the machine.
 */
export function localOnlyReason(path: string): string | null {
  const parts = path.split(/[\\/]/);
  const inVerify = parts.slice(0, -1).includes('.verify');
  if (inVerify && /\.html?$/i.test(path)) {
    return (
      `${path} is a page snapshot from scripts/verify-app.sh, which can hold ` +
      `tokens and note text; it stays on this machine. Upload the shot's PNG ` +
      `and describe the HTML instead.`
    );
  }
  return null;
}
