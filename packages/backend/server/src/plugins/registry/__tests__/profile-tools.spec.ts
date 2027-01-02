import test from 'ava';

import { WorkspaceMcpProvider } from '../../copilot/mcp/provider';
import {
  type AgentProfile,
  PROFILE_MODELS,
  profileFor,
  SKILL_CATALOG,
} from '../agent-profiles';
import { RegistryJobService } from '../jobs';

/**
 * The contract between a profile's prompt and its tools: every MCP tool the
 * prompt names is one the run has. A prompt that names a missing tool fails
 * silently, as the agent works around it or asks for a permission nobody
 * expects.
 */

/** The names the NotesGraph MCP server offers, with write tools on as in prod. */
async function notesgraphTools(): Promise<Set<string>> {
  process.env.NOTESGRAPH_MCP_WRITE_TOOLS = 'true';
  const ac = {
    user: () => ({ workspace: () => ({ assert: async () => {} }) }),
  };
  const moduleRef = {
    get: (token: unknown) => {
      if (token !== RegistryJobService) throw new Error('unknown provider');
      return {};
    },
  };
  const provider = new WorkspaceMcpProvider(
    ac as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    undefined,
    moduleRef as any
  );
  const server = await provider.for('user', 'ws');
  return new Set(server.tools.map(tool => tool.name));
}

/** What the prompt names that the run lacks, each with the reason. */
function missingTools(
  profile: Pick<
    AgentProfile,
    'systemPrompt' | 'allowedTools' | 'mcpServers' | 'automation'
  >,
  notesgraph: ReadonlySet<string>
): string[] {
  const mentions = new Set(profile.systemPrompt.match(/mcp__[\w*-]+/g) ?? []);
  return [...mentions].flatMap(mention => {
    const [, server, ...rest] = mention.split('__');
    const name = rest.join('__');
    // "mcp__x", "mcp__x__*" and a prefix ("mcp__x__automation_") name no one
    // tool, so only the server is checked.
    const oneTool = name !== '' && !/[*_]$/.test(name);

    // The runner adds this server, and allows all of it, when the automation
    // has tools (tools/agent-runner run-job.ts).
    if (server === 'automation') {
      const { tools } = profile.automation;
      if (!tools.length) return [`${mention}: the automation has no tools`];
      return oneTool && !tools.some(tool => tool.name === name)
        ? [`${mention}: not in automation.tools`]
        : [];
    }

    if (!(profile.mcpServers as string[]).includes(server)) {
      return [`${mention}: ${server} is not in mcpServers`];
    }
    const wholeServer = `mcp__${server}`;
    const allowed = profile.allowedTools.some(
      rule =>
        rule === wholeServer ||
        (oneTool ? rule === mention : rule.startsWith(`${wholeServer}__`))
    );
    if (!allowed) return [`${mention}: not in allowedTools`];
    // allowedTools lets the whole NotesGraph server through, so a renamed or
    // misspelled tool shows only against what the server offers.
    return server === 'notesgraph' && oneTool && !notesgraph.has(name)
      ? [`${mention}: the NotesGraph MCP server has no such tool`]
      : [];
  });
}

for (const model of PROFILE_MODELS) {
  test(`${model}: every MCP tool its prompt names is one the run has`, async t => {
    const profile = profileFor(model)!;
    t.regex(profile.systemPrompt, /mcp__run__ask_user/);
    t.deepEqual(missingTools(profile, await notesgraphTools()), []);
  });
}

const skillNames = (model: string, skills?: unknown) =>
  profileFor(model, skills)!.skills.map(skill => skill.name);

test('every skill a tool needs is in the catalog', t => {
  const catalog = new Set(SKILL_CATALOG.map(skill => skill.name));
  const unknown = PROFILE_MODELS.flatMap(model =>
    profileFor(model)!.automation.tools.flatMap(tool =>
      (tool.skills ?? [])
        .filter(name => !catalog.has(name))
        .map(name => `${model} ${tool.name}: ${name}`)
    )
  );
  t.deepEqual(unknown, []);
});

test("a tool's skills come with it, whatever skills the job names", t => {
  const hyperframes = [
    'hyperframes',
    'hyperframes-cli',
    'media-use',
    'hyperframes-registry',
  ];
  t.deepEqual(skillNames('video-editor', []), ['video-use']);
  t.deepEqual(skillNames('video-maker', []), hyperframes);
  t.deepEqual(skillNames('video-editor', ['antislop', 'made-up']), [
    'antislop',
    'video-use',
  ]);
  // Named by the job or a default as well, a skill still comes once.
  t.deepEqual(skillNames('video-editor', ['video-use']), ['video-use']);
  t.deepEqual(skillNames('video-editor'), ['video-use']);
  t.deepEqual(skillNames('video-maker'), hyperframes);
});

test('a model whose tools need no skill gets exactly the ones named', t => {
  t.deepEqual(skillNames('claude-code', []), []);
  t.deepEqual(skillNames('research', []), []);
  t.deepEqual(skillNames('research'), ['omniseek-investigate']);
});

test('a tool the run lacks is reported, whichever way it is missing', t => {
  const profile = {
    allowedTools: ['mcp__notesgraph', 'mcp__run__ask_user', 'mcp__omniseek'],
    mcpServers: ['notesgraph' as const, 'run' as const],
    automation: {
      setup: [],
      tools: [{ name: 'render', run: 'true', description: '' }],
      teardown: [],
    },
  };
  const missing = (systemPrompt: string, over: Partial<AgentProfile> = {}) =>
    missingTools(
      { ...profile, systemPrompt, ...over },
      new Set(['read_document'])
    );

  t.deepEqual(
    missing(
      'Use mcp__notesgraph, mcp__notesgraph__*, mcp__notesgraph__automation_ ' +
        'and its name, mcp__notesgraph__read_document, mcp__run__ask_user, ' +
        'mcp__run__*, (mcp__automation__*) and mcp__automation__render.'
    ),
    []
  );
  t.deepEqual(missing('Use mcp__notesgraph__read_doc.'), [
    'mcp__notesgraph__read_doc: the NotesGraph MCP server has no such tool',
  ]);
  t.deepEqual(missing('Use mcp__run__ask_person.'), [
    'mcp__run__ask_person: not in allowedTools',
  ]);
  t.deepEqual(missing('Use mcp__omniseek__*.'), [
    'mcp__omniseek__*: omniseek is not in mcpServers',
  ]);
  t.deepEqual(missing('Use mcp__automation__grade.'), [
    'mcp__automation__grade: not in automation.tools',
  ]);
  t.deepEqual(
    missing('Use mcp__automation__*.', {
      automation: { setup: [], tools: [], teardown: [] },
    }),
    ['mcp__automation__*: the automation has no tools']
  );
});
