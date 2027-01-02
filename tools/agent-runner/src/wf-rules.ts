/**
 * wf's own rules for what an unattended run may do, asked of the wf in this
 * image (Dockerfile, WF_REF), so a cloud run and a run on a Mac keep to the
 * same ones: which pushes need a yes (workflow/deploy/push_guard.py) and what
 * a skill's header may say (workflow/deploy/repo_config.py).
 */
import { spawn } from 'node:child_process';

import type { Wrap } from './agent-user';

const PYTHON = process.env.RUNNER_WF_PYTHON || '/opt/wf/bin/python';
const TIMEOUT_MS = 120_000;

const SCRIPT = `
import json, sys
from pathlib import Path

asked = json.load(sys.stdin)
if "skill" in asked:
    from workflow.deploy.repo_config import without_grants
    print(json.dumps({"text": without_grants(asked["skill"])}))
    sys.exit()

from workflow.deploy.push_guard import GitError, Push, changes, pushes
cwd = Path(asked["cwd"])
if asked.get("command") is None:
    found, uncommitted = [Push(cwd, [])], True
else:
    found, uncommitted = pushes(asked["command"], cwd)
files, diffs = {}, []
try:
    for push in found:
        part = changes(push, uncommitted)
        for path, ids in part.files.items():
            files.setdefault(path, set()).update(ids)
        if part.diff:
            diffs.append(part.diff)
except GitError as e:
    print(json.dumps({"error": str(e)}))
    sys.exit()
print(json.dumps({"files": {path: sorted(ids) for path, ids in files.items()},
                  "diff": "\\n".join(diffs)}))
`;

/** Files in a push that run by themselves, with the ids of their content. */
export interface PushedFiles {
  files: Record<string, string[]>;
  diff: string;
}

export interface WfRules {
  /**
   * What the pushes in a shell command would send; without a command, what a
   * push of everything in `cwd` would, uncommitted changes included. Throws
   * when that can't be told.
   */
  pushed(
    cwd: string,
    command: string | null,
    env: Record<string, string | undefined>,
    /** Runs git in the checkout as whoever the job runs as. */
    wrap?: Wrap
  ): Promise<PushedFiles>;
  /** A skill's text without the header fields that grant tools or run hooks. */
  withoutGrants(text: string): Promise<string>;
}

function askWf(
  request: unknown,
  env: Record<string, string | undefined>,
  wrap: Wrap = (command, args) => [command, args]
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    // -P keeps the run's own folder off Python's import path.
    const [command, args] = wrap(PYTHON, ['-P', '-c', SCRIPT]);
    const child = spawn(command, args, {
      env: { PATH: env.PATH, HOME: env.HOME, LANG: 'C.UTF-8' } as any,
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: TIMEOUT_MS,
    });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', chunk => (out += chunk));
    child.stderr.setEncoding('utf8').on('data', chunk => (err += chunk));
    child.on('error', reject);
    child.stdin.on('error', () => {});
    child.on('close', code => {
      try {
        if (code !== 0) {
          throw new Error(
            err.trim().split('\n').pop() || `wf's rules exited with ${code}`
          );
        }
        resolve(JSON.parse(out));
      } catch (e) {
        reject(e);
      }
    });
    child.stdin.end(JSON.stringify(request));
  });
}

export const wfRules: WfRules = {
  async pushed(cwd, command, env, wrap) {
    const reply = await askWf({ cwd, command }, env, wrap);
    if (typeof reply.error === 'string') throw new Error(reply.error);
    return reply as unknown as PushedFiles;
  },
  async withoutGrants(text) {
    return (await askWf({ skill: text }, process.env)).text as string;
  },
};

/**
 * Files a run has no reason to read: they are read by programs. As wf's
 * SECRET_FILES, plus what only this container has. Claude Code holds Edit,
 * Write and the shell commands it can follow (cat, sed, ...) to it as well.
 * The run's own GH_TOKEN is in its environment, which this doesn't hide.
 */
export const SECRET_DENIES = [
  '~/.ssh/**',
  '~/.aws/**',
  '~/.config/gh/**',
  '~/.netrc',
  // Not `.env*`: .env.example is how a run learns which variables exist.
  ...[
    '.env',
    '.env.local',
    '.env.*.local',
    '.env.production',
    '.env.prod',
    '.env.staging',
    '.env.development',
    '.credentials.json',
  ].map(name => `//**/${name}`),
  // Terminals' MCP config, with the runner's NotesGraph token.
  '~/.wf/terminal/**',
  // The runner's own environment, with every key it holds.
  '//proc/**/environ',
].map(path => `Read(${path})`);
