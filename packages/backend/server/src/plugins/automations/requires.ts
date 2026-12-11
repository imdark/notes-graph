/**
 * What a `shell` automation needs on its device: the commands it runs (yt-dlp,
 * ffmpeg...) and how to install each. Three pieces of code are made from the
 * list, all run on the device with the `sh` a shell automation is given:
 *
 * - a prefix put in front of the automation's own code on every run, so a run
 *   on a device missing a tool fails at once and names it;
 * - a check, run alone, that reports which are there and which are missing;
 * - an install, run alone once the person has said yes, that runs the
 *   install command of each missing one and checks again.
 */

export interface Requirement {
  /** The command's name, as `command -v` finds it. */
  command: string;
  /** A shell command that installs it, e.g. `brew install yt-dlp`. */
  install?: string;
  /**
   * A shell command that brings it up to date, e.g. `brew upgrade yt-dlp`.
   * Run only when a person asks: a tool that talks to a site that keeps
   * changing (yt-dlp) stops working when it is months old.
   */
  update?: string;
}

export class RequiresError extends Error {}

export const MAX_REQUIREMENTS = 30;
const MAX_INSTALL_CHARS = 500;
/** A name is put into a shell command, so it is letters, digits and . _ + -. */
const COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

/** The list as a person or a template wrote it, checked. */
export function parseRequires(raw: unknown): Requirement[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new RequiresError(
      'requires must be a list of {command, install?, update?}'
    );
  }
  if (raw.length > MAX_REQUIREMENTS) {
    throw new RequiresError(
      `requires may name at most ${MAX_REQUIREMENTS} commands`
    );
  }
  const out: Requirement[] = [];
  for (const item of raw) {
    const entry = typeof item === 'string' ? { command: item } : (item ?? {});
    const command = String((entry as Requirement).command ?? '').trim();
    if (!COMMAND_NAME.test(command)) {
      throw new RequiresError(
        `"${command.slice(0, 80)}" is not a command name (letters, digits and . _ + -)`
      );
    }
    if (out.some(r => r.command === command)) continue;
    const requirement: Requirement = { command };
    for (const kind of ['install', 'update'] as const) {
      const line = String((entry as Requirement)[kind] ?? '').trim();
      if (line.length > MAX_INSTALL_CHARS || /[\r\n]/.test(line)) {
        throw new RequiresError(
          `the ${kind} command for ${command} must be one line of at most ${MAX_INSTALL_CHARS} characters`
        );
      }
      if (line) requirement[kind] = line;
    }
    out.push(requirement);
  }
  return out;
}

/** The list as stored on an automation; anything unreadable counts as none. */
export function storedRequires(raw: unknown): Requirement[] {
  try {
    return parseRequires(raw);
  } catch {
    return [];
  }
}

/** Only a `shell` automation is given `sh`, which the checks are run with. */
export const checksRequires = (runtime: string) => runtime === 'shell';

// Homebrew's folders: a device's runner often starts without them on PATH.
const PATH_FIX = 'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"; ';

/** JavaScript that resolves to the requirements missing on the device. */
const missingExpr = (requires: Requirement[]) =>
  `(async () => { const m = []; for (const r of ${JSON.stringify(
    requires
  )}) { const f = await sh(${JSON.stringify(
    PATH_FIX
  )} + 'command -v ' + r.command + ' >/dev/null 2>&1', { check: false }); if (f.code !== 0) m.push(r); } return m; })()`;

/** What a run says when it stops for a missing tool. */
export const MISSING_PREFIX = 'Missing on this device: ';

/**
 * Put in front of an automation's code. One line with no line break after
 * it, so the code's own line numbers in an error stay as written.
 */
export function preflightPrefix(requires: Requirement[]): string {
  if (!requires.length) return '';
  return (
    `{ const m = await ${missingExpr(requires)}; if (m.length) throw new Error(` +
    `${JSON.stringify(MISSING_PREFIX)} + m.map(r => r.command + (r.install ? ' (' + r.install + ')' : '')).join(', ') + ` +
    `'. Install from the Automations page (Check tools), or on the device.'); } `
  );
}

export interface CheckOutput {
  missing: Requirement[];
  found: string[];
}

/** Code that only checks: its output is a CheckOutput. */
export function checkCode(requires: Requirement[]): string {
  return (
    `const missing = await ${missingExpr(requires)};\n` +
    `const all = ${JSON.stringify(requires.map(r => r.command))};\n` +
    `return { missing, found: all.filter(c => !missing.some(r => r.command === c)) };\n`
  );
}

export interface InstallOutput {
  installed: string[];
  /** Still missing: no install command, the install failed, or it put the command somewhere else. */
  missing: Requirement[];
  failed: { command: string; error: string }[];
}

/**
 * Code that installs what is missing, one install command at a time, then
 * checks again. Its output is an InstallOutput.
 */
export function installCode(requires: Requirement[]): string {
  return (
    `const before = await ${missingExpr(requires)};\n` +
    `const failed = [];\n` +
    `for (const r of before) {\n` +
    `  if (!r.install) continue;\n` +
    `  console.log('installing ' + r.command + ': ' + r.install);\n` +
    `  try { await sh(${JSON.stringify(PATH_FIX)} + r.install); }\n` +
    `  catch (err) { failed.push({ command: r.command, error: String(err && err.message || err).slice(-500) }); }\n` +
    `}\n` +
    `const missing = await ${missingExpr(requires)};\n` +
    `const installed = before.map(r => r.command).filter(c => !missing.some(r => r.command === c));\n` +
    `return { installed, missing, failed };\n`
  );
}

export interface UpdateOutput {
  updated: string[];
  failed: { command: string; error: string }[];
  /** Not on the device, so not updated: installing is the install run's job. */
  missing: Requirement[];
}

/** The requirements that say how to bring themselves up to date. */
export const updatable = (requires: Requirement[]) =>
  requires.filter(r => r.update);

/**
 * Code that runs the update command of each tool that has one and is on the
 * device, one at a time. Its output is an UpdateOutput.
 */
export function updateCode(requires: Requirement[]): string {
  return (
    `const missing = await ${missingExpr(requires)};\n` +
    `const updated = [];\n` +
    `const failed = [];\n` +
    `for (const r of ${JSON.stringify(updatable(requires))}) {\n` +
    `  if (missing.some(m => m.command === r.command)) continue;\n` +
    `  console.log('updating ' + r.command + ': ' + r.update);\n` +
    `  try { await sh(${JSON.stringify(PATH_FIX)} + r.update); updated.push(r.command); }\n` +
    `  catch (err) { failed.push({ command: r.command, error: String(err && err.message || err).slice(-500) }); }\n` +
    `}\n` +
    `return { updated, failed, missing };\n`
  );
}
