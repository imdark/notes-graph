/**
 * The command-line tools an agent profile needs on its device, and the setup
 * step that installs the missing ones before the agent starts, so a run
 * started from the phone doesn't stop at "brew install ffmpeg". The step is
 * plain sh in the profile's setup, so every runner (wf on a Mac, the cloud
 * runner) gets it with no change of its own.
 *
 * Homebrew on a Mac, apt-get on Linux (as root, or through sudo when it
 * needs no password). Homebrew itself is never installed: that asks for an
 * administrator password, so a Mac without it gets told so.
 */
import type { Automation, AutomationStep } from './agent-profiles';

export interface ToolRequirement {
  /** The command that must be on PATH, e.g. ffmpeg. */
  command: string;
  /** Other commands the same package brings, checked too (ffprobe). */
  also?: string[];
  /** Homebrew formula; default the command. */
  brew?: string;
  /** apt package; none means it can't be installed on Linux. */
  apt?: string;
  /** Oldest version that works, read from `<command> --version`. */
  minVersion?: string;
  /** What the agent needs it for, said when it is installed or missing. */
  for: string;
  /** Missing after the attempt: say so and carry on. */
  optional?: boolean;
}

/** ffmpeg and ffprobe, which every video tool runs. */
export const FFMPEG: ToolRequirement = {
  command: 'ffmpeg',
  also: ['ffprobe'],
  apt: 'ffmpeg',
  for: 'reading and rendering video',
};

const NAME = /^[A-Za-z0-9][A-Za-z0-9@._+-]{0,63}$/;
const VERSION = /^\d+(\.\d+){0,3}$/;

/** Where Homebrew puts commands; a runner's PATH may lack them. */
export const BREW_PATH = 'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"';

const PRELUDE = [
  `${BREW_PATH} HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1`,
  // install <brew formula> <apt package>; upgrade first, for one too old.
  'install() { case "$(uname -s)" in ' +
    'Darwin) command -v brew >/dev/null || { echo "Homebrew is not installed on this Mac (https://brew.sh)"; return 1; }; ' +
    'brew upgrade -q "$1" >/dev/null 2>&1 || brew install -q "$1";; ' +
    'Linux) [ -n "$2" ] || { echo "no package to install it from on Linux"; return 1; }; ' +
    'if [ "$(id -u)" = 0 ]; then apt-get install -y -q "$2"; else sudo -n apt-get install -y -q "$2"; fi;; ' +
    '*) echo "no installer on $(uname -s)"; return 1;; esac; }',
  // at_least <text holding a version> <minimum>
  'at_least() { v=$(printf "%s" "$1" | grep -oE "[0-9]+(\\.[0-9]+)+" | head -1); ' +
    '[ -n "$v" ] && [ "$(printf "%s\\n%s\\n" "$2" "$v" | sort -t. -k1,1n -k2,2n -k3,3n -k4,4n | head -1)" = "$2" ]; }',
  'missing=""',
].join('\n');

function check(req: ToolRequirement): string {
  const commands = [req.command, ...(req.also ?? [])];
  const found = commands.map(c => `command -v ${c} >/dev/null`).join(' && ');
  return req.minVersion
    ? `{ ${found} && at_least "$(${req.command} --version 2>&1)" ${req.minVersion}; }`
    : `{ ${found}; }`;
}

function line(req: ToolRequirement): string {
  for (const name of [req.command, ...(req.also ?? []), req.brew, req.apt]) {
    if (name !== undefined && !NAME.test(name)) {
      throw new Error(`not a command or package name: ${name}`);
    }
  }
  if (req.minVersion && !VERSION.test(req.minVersion)) {
    throw new Error(`not a version: ${req.minVersion}`);
  }
  const label = req.minVersion
    ? `${req.command} ${req.minVersion}+`
    : req.command;
  const why = req.for.replace(/[^A-Za-z0-9 ,.()/+-]/g, '');
  const ok = check(req);
  const failed = req.optional
    ? `echo "note: ${label} is not installed, so ${why} will not work"`
    : `missing="$missing ${label}"`;
  return (
    `if ${ok}; then echo "${label}: ok"; ` +
    `else echo "installing ${label} (${why})"; ` +
    `install ${req.brew ?? req.command} "${req.apt ?? ''}"; ` +
    `if ${ok}; then echo "${label}: installed"; else ${failed}; fi; fi`
  );
}

/** The setup step that checks each tool and installs what is missing. */
export function requiresStep(requires: ToolRequirement[]): AutomationStep {
  return {
    name: 'tools',
    run: [
      PRELUDE,
      ...requires.map(line),
      '[ -z "$missing" ] || { echo "could not install:$missing. Install them on this device and run again."; exit 1; }',
    ].join('\n'),
    // A first ffmpeg or VHS install from Homebrew takes minutes.
    timeout: 1800,
  };
}

/** The automation with `requires` listed and installed as its first step. */
export function withRequires(
  requires: ToolRequirement[],
  automation: Automation
): Automation {
  return {
    ...automation,
    requires,
    setup: [requiresStep(requires), ...automation.setup],
  };
}
