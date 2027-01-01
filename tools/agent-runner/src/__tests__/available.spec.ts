import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { type AgentProfile, type Job, NotesGraphApi } from '../api';
import { atLeast, probeTools } from '../available';
import { runJob } from '../run-job';
import { FakeNotesGraph } from './fake-notesgraph';

let ng: FakeNotesGraph;
let root: string;

beforeEach(async () => {
  ng = await new FakeNotesGraph().start();
  root = await mkdtemp(join(tmpdir(), 'available-'));
});

afterEach(async () => {
  await ng.stop();
  await rm(root, { recursive: true, force: true });
});

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  systemPrompt: 'Be the agent.',
  allowedTools: [],
  mcpServers: ['notesgraph', 'run'],
  workdir: 'job',
  toolTimeoutMs: 60_000,
  ...over,
});

/** What a run with this profile is told, and what its transcript says. */
async function told(over: Partial<AgentProfile> = {}) {
  let append = '';
  const lines: string[] = [];
  const job: Job = {
    id: 'job-1',
    agentName: 'a',
    instructions: 'go',
    context: '',
    model: 'claude-code',
    status: 'running',
    title: null,
    profile: profile(over),
  };
  await runJob(job, {
    api: new NotesGraphApi(ng.url, 'pat'),
    workspaceId: 'ws-1',
    settings: { workRoot: root, ghToken: 'gh-value', anthropicApiKey: 'sk-1' },
    query: ((params: any) => {
      append = params.options.systemPrompt.append;
      return (async function* () {
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'ok',
          num_turns: 1,
          total_cost_usd: 0,
        };
      })();
    }) as any,
    say: line => lines.push(line),
    signal: new AbortController().signal,
  });
  const at = append.indexOf('## Available here');
  return { append, block: append.slice(at).split('\n'), lines };
}

describe('the "Available here" block', () => {
  test('lists the device, tools, servers, automations and secrets, after the profile’s text', async () => {
    ng.mcpTools = ['search', 'automation_title_notes', 'automation_run_status'];
    const { append, block, lines } = await told({
      automation: {
        setup: [],
        tools: [{ name: 'render', description: 'r', run: 'true' }],
        teardown: [],
        requires: [
          { command: 'sh', for: 'running scripts' },
          {
            command: 'no-such-tool-1',
            also: ['no-such-tool-2'],
            for: 'recording terminals',
            optional: true,
          },
        ],
      },
      surroundings: {
        device: { key: 'cloud', name: 'Cloud\nrunner' },
        commands: [{ command: 'no-such-tool-3', skills: ['pdf', 'forms'] }],
        secrets: [
          { name: 'GH_TOKEN', skills: ['pdf'], saved: false },
          { name: 'PDF_KEY', skills: ['pdf'], saved: true },
          { name: 'FORM_KEY', skills: ['forms'], saved: false },
        ],
      },
    });
    expect(append.startsWith('Be the agent.\n\n## Available here\n')).toBe(
      true
    );
    expect(block.slice(4)).toEqual([
      '- Device: Cloud runner (cloud)',
      '- Command-line tools: sh present; no-such-tool-1 MISSING (recording terminals); no-such-tool-2 MISSING (recording terminals); no-such-tool-3 MISSING (skill pdf, forms)',
      '- MCP servers: notesgraph (3 tools), run, automation',
      "- This agent's own commands: mcp__automation__render",
      '- Workspace automations you can start: mcp__notesgraph__automation_title_notes',
      '- Secrets your skills read: GH_TOKEN set (pdf); PDF_KEY NOT SET (pdf): saved in the workspace, but agent runs are not given workspace secrets; FORM_KEY NOT SET (forms)',
    ]);
    expect(append).not.toContain('gh-value');
    expect(lines).toContain(
      '  Missing here: no-such-tool-1, no-such-tool-2, no-such-tool-3, PDF_KEY (not set), FORM_KEY (not set)'
    );
    // The list depends on the run's access, so the run names itself.
    expect(ng.toolLists).toEqual(['job-1']);
  });

  test('is checked after setup, so a tool setup installed is present', async () => {
    const tool = `setup-made-${process.pid}`;
    const bin = join(root, 'bin');
    await mkdir(bin);
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      const { block, lines } = await told({
        automation: {
          setup: [
            {
              name: 'tools',
              run: `printf '#!/bin/sh\\n' > ${bin}/${tool}; chmod +x ${bin}/${tool}`,
            },
          ],
          tools: [],
          teardown: [],
          requires: [{ command: tool, for: 'x' }],
        },
      });
      expect(block).toContain(`- Command-line tools: ${tool} present`);
      expect(lines.some(l => l.includes('Missing here'))).toBe(false);
    } finally {
      process.env.PATH = path;
    }
  });

  test('a server that says nothing of the surroundings, or cannot list its tools, still gets a run', async () => {
    ng.mcpTools = null;
    const { block } = await told();
    expect(block.slice(4)).toEqual([
      '- MCP servers: notesgraph (its tool list could not be read), run',
    ]);
  });
});

describe('looking for tools', () => {
  test('one older than needed is too old, one whose version cannot be read too', async () => {
    const make = async (name: string, says: string) => {
      await writeFile(join(root, name), `#!/bin/sh\necho "${says}"\n`);
      await chmod(join(root, name), 0o755);
    };
    await make('old-tool', 'old-tool version 1.9.3');
    await make('new-tool', 'new-tool version 1.10.0');
    await make('mute-tool', 'hello');
    const tools = await probeTools(
      ['old-tool', 'new-tool', 'mute-tool'].map(command => ({
        command,
        minVersion: '1.10',
        for: 'x',
      })),
      [],
      { cwd: root, env: { PATH: `${root}:${process.env.PATH}` } }
    );
    expect(tools.map(t => t.tooOld)).toEqual([
      { found: '1.9.3', needed: '1.10' },
      undefined,
      { found: null, needed: '1.10' },
    ]);
  });

  test('a name that is not a command never reaches the shell', async () => {
    const marker = join(root, 'ran');
    const tools = await probeTools(
      [],
      [{ command: `x; touch ${marker}`, skills: ['bad'] }],
      { cwd: root, env: { PATH: process.env.PATH } }
    );
    expect(tools).toEqual([]);
    await expect(rm(marker)).rejects.toThrow();
  });

  test('versions compare number by number', () => {
    expect(atLeast('1.10', '1.9')).toBe(true);
    expect(atLeast('2.0', '2')).toBe(true);
    expect(atLeast('1.9.9', '2')).toBe(false);
  });
});
