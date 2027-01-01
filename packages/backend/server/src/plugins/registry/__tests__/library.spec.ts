import test from 'ava';

import { permissionAlwaysAsks, profileFor } from '../agent-profiles';
import { RegistryJobService } from '../jobs';
import { approvable, cleanAnalysis } from '../library/analysis';
import { grantFor, librarySkillRef } from '../library/refs';
import { LibraryService } from '../library/service';
import {
  agentFromFile,
  findInTree,
  parseFrontmatter,
  parseRepoUrl,
  refCandidates,
  safeRelativePath,
  skillFromFile,
} from '../library/source';

// ── links ────────────────────────────────────────────────────────────────

test('a GitHub link reads as owner, repo and what follows /tree/', t => {
  t.deepEqual(parseRepoUrl('https://github.com/anthropics/skills'), {
    owner: 'anthropics',
    repo: 'skills',
    rest: [],
  });
  t.deepEqual(parseRepoUrl('anthropics/skills.git'), {
    owner: 'anthropics',
    repo: 'skills',
    rest: [],
  });
  t.deepEqual(
    parseRepoUrl('https://github.com/o/r/tree/release/1.2/skills/pdf?x=1#top'),
    { owner: 'o', repo: 'r', rest: ['release', '1.2', 'skills', 'pdf'] }
  );
  t.deepEqual(parseRepoUrl('git@github.com:o/r.git'), {
    owner: 'o',
    repo: 'r',
    rest: [],
  });
  t.is(parseRepoUrl('https://gitlab.com/o/r'), null);
  t.is(parseRepoUrl('https://github.com/o/r/issues/3'), null);
  t.is(parseRepoUrl('https://github.com/o/r/tree/main/../x'), null);
  t.is(parseRepoUrl('just-a-name'), null);
});

test('a ref with slashes is tried at each split, shortest first', t => {
  t.deepEqual(refCandidates(['release', '1.2', 'skills']), [
    { ref: 'release', path: '1.2/skills' },
    { ref: 'release/1.2', path: 'skills' },
    { ref: 'release/1.2/skills', path: '' },
  ]);
});

// ── frontmatter ──────────────────────────────────────────────────────────

test('frontmatter reads plain, quoted, folded and list values', t => {
  const { data, body } = parseFrontmatter(
    [
      '---',
      'name: pdf-tools',
      'description: >',
      '  Fill PDF forms',
      '  and merge files.',
      "quoted: 'it''s'",
      'json: "a \\"b\\""',
      'allowed-tools: [Bash(qpdf:*), Read]',
      'tools:',
      '  - Read',
      '  - Grep',
      'metadata:',
      '  nested: skipped',
      '---',
      '# Body',
    ].join('\n')
  );
  t.is(data.name, 'pdf-tools');
  t.is(data.description, 'Fill PDF forms and merge files.');
  t.is(data.quoted, "it's");
  t.is(data.json, 'a "b"');
  t.deepEqual(data['allowed-tools'], ['Bash(qpdf:*)', 'Read']);
  t.deepEqual(data.tools, ['Read', 'Grep']);
  t.is(body, '# Body');
});

test('a file without frontmatter is all body', t => {
  t.deepEqual(parseFrontmatter('# Just text\n'), {
    data: {},
    body: '# Just text\n',
  });
});

test('a SKILL.md names itself, or is named by its folder', t => {
  t.deepEqual(
    skillFromFile(
      'skills/pdf/SKILL.md',
      '---\nname: PDF Tools\ndescription: Work with PDFs\nallowed-tools: Bash(qpdf:*), Read\n---\n'
    ),
    {
      name: 'pdf-tools',
      description: 'Work with PDFs',
      allowedTools: ['Bash(qpdf:*)', 'Read'],
    }
  );
  t.deepEqual(
    skillFromFile('skills/video-cut/SKILL.md', '# Video\n\nCuts video.\n'),
    {
      name: 'video-cut',
      description: 'Cuts video.',
      allowedTools: [],
    }
  );
});

test('an agent file needs a name, a description and instructions', t => {
  t.deepEqual(
    agentFromFile(
      '---\nname: code-reviewer\ndescription: Reviews diffs\ntools: Read, Grep, Bash\nmodel: sonnet\n---\nYou review code.\n'
    ),
    {
      name: 'code-reviewer',
      description: 'Reviews diffs',
      tools: ['Read', 'Grep', 'Bash'],
      model: 'sonnet',
      instructions: 'You review code.',
    }
  );
  t.is(agentFromFile('---\nname: x\n---\nbody'), null);
  t.is(agentFromFile('# A README in agents/\n'), null);
});

// ── the tree ─────────────────────────────────────────────────────────────

const blob = (path: string, size = 100) => ({ path, type: 'blob', size });

test("each SKILL.md's folder is a skill, with the text files no deeper skill owns", t => {
  const tree = [
    blob('README.md'),
    blob('skills/pdf/SKILL.md'),
    blob('skills/pdf/scripts/fill.py'),
    blob('skills/pdf/reference.md'),
    blob('skills/pdf/logo.png'),
    blob('skills/pdf/huge.json', 300 * 1024),
    blob('skills/pdf/forms/SKILL.md'),
    blob('skills/pdf/forms/template.txt'),
    blob('skills/pdf/node_modules/x/index.js'),
    blob('.claude/agents/reviewer.md'),
    blob('skills/pdf/agents/inner.md'),
    { path: 'skills', type: 'tree' },
  ];
  t.deepEqual(findInTree(tree), [
    {
      kind: 'skill',
      path: 'skills/pdf/SKILL.md',
      folder: 'skills/pdf',
      files: ['agents/inner.md', 'reference.md', 'scripts/fill.py'],
      skipped: 2,
    },
    {
      kind: 'skill',
      path: 'skills/pdf/forms/SKILL.md',
      folder: 'skills/pdf/forms',
      files: ['template.txt'],
      skipped: 0,
    },
    { kind: 'agent', path: '.claude/agents/reviewer.md' },
  ]);
});

test('a link into a folder, or to a SKILL.md, finds only what is there', t => {
  const tree = [
    blob('skills/a/SKILL.md'),
    blob('skills/a/run.sh'),
    blob('skills/b/SKILL.md'),
  ];
  t.deepEqual(
    findInTree(tree, 'skills/b').map(f => f.path),
    ['skills/b/SKILL.md']
  );
  t.deepEqual(
    findInTree(tree, 'skills/a/SKILL.md').map(f => f.path),
    ['skills/a/SKILL.md']
  );
});

test("a skill file's path can't leave its folder", t => {
  t.is(safeRelativePath('scripts/run.py'), 'scripts/run.py');
  t.is(safeRelativePath('./a//b.md'), 'a/b.md');
  t.is(safeRelativePath('../etc/passwd'), null);
  t.is(safeRelativePath('a/../../b'), null);
  t.is(safeRelativePath('a\\b'), null);
  t.is(safeRelativePath(''), null);
});

// ── analysis ─────────────────────────────────────────────────────────────

test('an analysis keeps what checks out and drops the rest', t => {
  const analysis = cleanAnalysis({
    summary: '  Cuts   video. ',
    dependencies: [
      { command: 'ffmpeg', install: 'brew install ffmpeg' },
      { command: 'ffmpeg', install: 'again' },
      { command: 'rm -rf /', install: 'x' },
      'yt-dlp',
      { command: 'jq', install: 'line one\nline two' },
    ],
    platforms: ['macOS', 'linux', 'beos'],
    placement: 'device',
    placementReason: 'Needs the screen.',
    needs: { network: true, browser: 'yes', gpu: false },
    secrets: ['OPENAI_API_KEY', 'lowercase', 'A B'],
    permissions: ['Bash(ffmpeg:*)', 'WebFetch', 'not a rule', 'Bash(a(b))'],
    notes: 42,
  });
  t.deepEqual(analysis, {
    summary: 'Cuts video.',
    dependencies: [
      { command: 'ffmpeg', install: 'brew install ffmpeg' },
      { command: 'yt-dlp' },
    ],
    platforms: ['macos', 'linux'],
    platformReason: '',
    placement: 'device',
    placementReason: 'Needs the screen.',
    needs: { network: true, browser: false, gpu: false },
    secrets: ['OPENAI_API_KEY'],
    permissions: ['Bash(ffmpeg:*)', 'WebFetch'],
    notes: '42',
  });
  t.is(cleanAnalysis(null).placement, 'any');
});

test('permissions that would let through what always asks are never approvable', t => {
  for (const rule of [
    'Bash',
    'Bash(*)',
    'Bash(:*)',
    'Bash(git:*)',
    'Bash(git push:*)',
    'Bash(rm:*)',
    'Bash(rm -rf build)',
    'Bash(npm publish)',
    'Bash(curl:*)',
    'Bash(./deploy.sh)',
    'Bash(kubectl:*)',
    // Each runs whatever follows: an interpreter, a shell, a wrapper, find
    // (-exec), or a tool that reaches another machine or writes any file.
    'Bash(python3:*)',
    'Bash(node:*)',
    'Bash(bash:*)',
    'Bash(sh:*)',
    'Bash(npx:*)',
    'Bash(env:*)',
    'Bash(xargs:*)',
    'Bash(find:*)',
    'Bash(ssh:*)',
    'Bash(scp:*)',
    'Bash(nc:*)',
    'Bash(wget:*)',
    'Bash(python3 -c:*)',
    'Bash(bash -c:*)',
    'Bash(/usr/bin/node:*)',
    'Bash(sudo python3:*)',
    'Bash(timeout 60:*)',
    'Bash(ssh prod-1:*)',
    // A prefix of something that always asks, however it is written.
    'Bash(sudo rm:*)',
    'Bash(git -C:*)',
    'Bash(git stash:*)',
    'Bash(psql:*)',
    'mcp__stripe__create_payment',
    'mcp__notes__delete_doc',
    'mcp__gmail__send_email',
    'mcp__slack__post_message',
    'Bash(gh pr comment 1 -b x)',
    'Bash(gh pr comment:*)',
    'Bash(gh issue:*)',
    'Bash(wf slack:*)',
  ]) {
    t.true(permissionAlwaysAsks(rule), rule);
    t.false(approvable(rule), rule);
  }
  for (const rule of [
    'Bash(ffmpeg:*)',
    'Bash(git status)',
    'Bash(git log:*)',
    'Bash(python3 scripts/fill.py:*)',
    'Bash(node scripts/build.mjs:*)',
    'Bash(npx prettier:*)',
    'Bash(timeout 60 yarn test:*)',
    'Bash(git -C . status)',
    'Bash(npm install)',
    'Bash(gh pr view 1)',
    'Bash(gh pr view:*)',
    'WebFetch',
    'Write',
    'mcp__omniseek__gather',
    'mcp__notesgraph__update_block',
    'mcp__notesgraph__create_document',
    'mcp__notesgraph__reply_to_comment',
    'mcp__run__ask_user',
    'mcp__run__log_decision',
  ]) {
    t.false(permissionAlwaysAsks(rule), rule);
    t.true(approvable(rule), rule);
  }
  t.false(approvable('not a rule'));
});

// ── what a job gets ──────────────────────────────────────────────────────

const item = (over: Record<string, unknown>): any => ({
  id: 'i1',
  workspaceId: 'ws-1',
  kind: 'skill',
  name: 'pdf',
  description: '',
  source: {},
  content: '---\nname: pdf\n---\n',
  files: [{ path: 'scripts/fill.py', content: 'print(1)' }],
  analysis: null,
  analysisState: 'none',
  approvedPermissions: [],
  createdBy: 'user-1',
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...over,
});

test('a library skill comes with its files; an agent entry brings only its permissions', t => {
  const grant = grantFor(
    'ws-1',
    ['library:i1', 'library:i2', 'library:gone', 'antislop', 'library:i1'],
    [
      item({ approvedPermissions: ['Bash(qpdf:*)', 'Bash(git:*)'] }),
      item({
        id: 'i2',
        kind: 'agent',
        name: 'reviewer',
        approvedPermissions: ['WebFetch', 'Bash(qpdf:*)'],
      }),
    ]
  );
  t.deepEqual(grant, {
    skills: [
      {
        ref: 'library:i1',
        skill: {
          name: 'pdf',
          url: '/api/registry/workspaces/ws-1/library/i1/SKILL.md',
          files: [
            {
              path: 'scripts/fill.py',
              url: '/api/registry/workspaces/ws-1/library/i1/file?path=scripts%2Ffill.py',
            },
          ],
        },
      },
    ],
    // A rule that always asks never gets through, even if it was stored.
    permissions: ['Bash(qpdf:*)', 'WebFetch'],
  });
});

function claimWith(
  job: Record<string, unknown>,
  items: any[]
): { service: RegistryJobService; asked: any[] } {
  const asked: any[] = [];
  const models: any = {
    registryDevice: { touchRunner: async () => {} },
    registryJob: {
      claim: async () => ({
        id: 'job-1',
        workspaceId: 'ws-1',
        deviceKey: 'cloud',
        agentId: 'a',
        agentName: 'a',
        instructions: 'fill the form',
        context: '',
        model: 'claude-code',
        tools: [],
        maxSteps: 8,
        status: 'running',
        createdBy: 'user-1',
        createdAt: new Date(0),
        ...job,
      }),
    },
    doc: { findByTitlePrefix: async () => [] },
    library: {
      getMany: async (workspaceId: string, ids: string[]) => {
        asked.push({ workspaceId, ids });
        return items.filter(
          i => i.workspaceId === workspaceId && ids.includes(i.id)
        );
      },
    },
  };
  return { service: new RegistryJobService(models), asked };
}

test('a claimed job gets its library skills from its own workspace, and their approved permissions', async t => {
  const { service, asked } = claimWith(
    { skills: ['library:i1', 'library:other-ws'] },
    [
      item({ approvedPermissions: ['Bash(qpdf:*)'] }),
      item({ id: 'other-ws', workspaceId: 'ws-2', name: 'stolen' }),
    ]
  );
  const claimed = await service.claim('ws-1', 'cloud', 'runner');
  t.deepEqual(asked, [{ workspaceId: 'ws-1', ids: ['i1', 'other-ws'] }]);
  t.deepEqual(
    claimed?.profile?.skills.map(s => s.name),
    ['pdf']
  );
  t.true(claimed?.profile?.allowedTools.includes('Bash(qpdf:*)'));
  t.deepEqual(
    claimed?.profile?.allowedTools.filter(
      tool => !profileFor('claude-code')!.allowedTools.includes(tool)
    ),
    ['Bash(qpdf:*)']
  );
});

test('a read-only job gets the skill but not the approved permissions', async t => {
  const { service } = claimWith({ skills: ['library:i1'], access: 'read' }, [
    item({ approvedPermissions: ['Bash(qpdf:*)'] }),
  ]);
  const claimed = await service.claim('ws-1', 'cloud', 'runner');
  t.deepEqual(
    claimed?.profile?.skills.map(s => s.name),
    ['pdf']
  );
  t.false(claimed?.profile?.allowedTools.includes('Bash(qpdf:*)'));
});

const analyzed = (
  secrets: string[],
  commands: string[],
  over: Record<string, unknown> = {}
) =>
  item({
    analysis: {
      secrets,
      dependencies: commands.map(command => ({ command })),
    },
    analysisState: 'done',
    ...over,
  });

test('a claimed job says its device, and the commands and secrets its skills declare', async t => {
  const { service } = claimWith({ skills: ['library:i1', 'library:i2'] }, [
    analyzed(['PDF_KEY', 'SHARED_KEY'], ['qpdf']),
    analyzed(['SHARED_KEY'], ['qpdf', 'pdftk'], { id: 'i2', name: 'forms' }),
  ]);
  const asked: string[] = [];
  const models = (service as any).models;
  models.registryDevice.get = async (ws: string, key: string) => ({
    key,
    name: `Runner of ${ws}`,
    host: 'box.internal',
  });
  // No `reveal`: reading a value would throw.
  models.workspaceSecret = {
    list: async (ws: string) => {
      asked.push(ws);
      return [{ name: 'SHARED_KEY' }, { name: 'OTHER' }];
    },
  };
  const claimed = await service.claim('ws-1', 'cloud', 'runner');
  t.deepEqual(claimed?.profile?.surroundings, {
    device: { key: 'cloud', name: 'Runner of ws-1' },
    commands: [
      { command: 'qpdf', skills: ['pdf', 'forms'] },
      { command: 'pdftk', skills: ['forms'] },
    ],
    secrets: [
      { name: 'PDF_KEY', skills: ['pdf'], saved: false },
      { name: 'SHARED_KEY', skills: ['pdf', 'forms'], saved: true },
    ],
  });
  t.deepEqual(asked, ['ws-1']);
});

test('a job is claimed even when its device and the secret names cannot be read', async t => {
  const { service } = claimWith({ skills: ['library:i1'] }, [
    analyzed(['PDF_KEY'], []),
  ]);
  const claimed = await service.claim('ws-1', 'cloud', 'runner');
  t.deepEqual(claimed?.profile?.surroundings, {
    device: { key: 'cloud' },
    commands: [],
    secrets: [{ name: 'PDF_KEY', skills: ['pdf'], saved: null }],
  });
});

// ── the service, against a fake GitHub ───────────────────────────────────

const SHA = 'a'.repeat(40);
const OLD_SHA = 'b'.repeat(40);

function fakeGitHub(files: Record<string, string>, calls: string[] = []) {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  const fetcher = (async (input: string | URL) => {
    const url = String(input);
    calls.push(url.replace('https://api.github.com', ''));
    const path = url.replace('https://api.github.com/repos/o/r', '');
    if (path === '') return json({ default_branch: 'main' });
    if (path === '/commits/main') return json({ sha: SHA });
    if (path === `/commits/${OLD_SHA}`) return json({ sha: OLD_SHA });
    if (path.startsWith('/git/trees/')) {
      return json({
        tree: Object.entries(files).map(([p, text]) => ({
          path: p,
          type: 'blob',
          size: text.length,
        })),
      });
    }
    const content = /^\/contents\/(.+)\?ref=([0-9a-f]+)$/.exec(path);
    if (content) {
      const text = files[decodeURIComponent(content[1])];
      return text === undefined
        ? new Response('', { status: 404 })
        : new Response(text, { status: 200 });
    }
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return fetcher;
}

function fakeLibrary() {
  const rows: any[] = [];
  let next = 1;
  const library = {
    rows,
    list: async (ws: string) => rows.filter(r => r.workspaceId === ws),
    get: async (ws: string, id: string) =>
      rows.find(r => r.workspaceId === ws && r.id === id) ?? null,
    getMany: async () => rows,
    upsert: async (input: any) => {
      const existing = rows.find(
        r =>
          r.workspaceId === input.workspaceId &&
          r.kind === input.kind &&
          r.name === input.name
      );
      if (!existing) {
        const row = item({
          ...input,
          id: `item-${next++}`,
          analysis: null,
          analysisState: 'none',
          analysisJobId: null,
          analysisError: null,
          analyzedAt: null,
          approvedPermissions: [],
        });
        rows.push(row);
        return row;
      }
      const changed = existing.content !== input.content;
      Object.assign(existing, input, changed ? { analysisState: 'none' } : {});
      return existing;
    },
    update: async (id: string, data: any) => {
      const row = rows.find(r => r.id === id);
      Object.assign(row, data);
      return row;
    },
    remove: async () => true,
  };
  return library;
}

const REPO = {
  'README.md': '# Skills',
  'skills/pdf/SKILL.md':
    '---\nname: pdf\ndescription: Work with PDFs\n---\nUse qpdf.\n',
  'skills/pdf/scripts/fill.py': 'print("fill")\n',
  '.claude/agents/reviewer.md':
    '---\nname: reviewer\ndescription: Reviews diffs\ntools: Read, Grep\n---\nYou review code.\n',
  '.claude/agents/notes.md': '# not an agent\n',
};

function libraryService(files: Record<string, string> = REPO) {
  const library = fakeLibrary();
  const enqueued: any[] = [];
  const jobs: any = {
    enqueue: async (ws: string, user: string, device: string, body: any) => {
      enqueued.push({ ws, user, device, body });
      return { id: `job-${enqueued.length}` };
    },
  };
  const releases: any = { token: async () => null };
  const service = new LibraryService(
    { library, registryJob: { get: async () => null } } as any,
    releases,
    jobs
  );
  service.fetcher = fakeGitHub(files);
  return { service, library, enqueued };
}

test('a preview lists the skills and agents at a link, without importing', async t => {
  const { service, library } = libraryService();
  const preview = await service.preview('ws-1', 'https://github.com/o/r');
  t.is(preview.sha, SHA);
  t.is(preview.ref, 'main');
  t.deepEqual(
    preview.items.map(i => [i.kind, i.name, i.path, i.files, i.existing]),
    [
      ['skill', 'pdf', 'skills/pdf/SKILL.md', 1, null],
      ['agent', 'reviewer', '.claude/agents/reviewer.md', 0, null],
    ]
  );
  t.is(library.rows.length, 0);
});

test('an import stores the chosen items with their files at the commit, and starts an analysis of each', async t => {
  const { service, library, enqueued } = libraryService();
  const items = await service.import('ws-1', 'user-1', {
    url: 'o/r',
    sha: SHA,
    paths: ['skills/pdf/SKILL.md'],
  });
  t.is(items.length, 1);
  t.like(items[0], {
    kind: 'skill',
    name: 'pdf',
    ref: librarySkillRef(library.rows[0].id),
    files: ['scripts/fill.py'],
    analysisState: 'running',
    analysisJobId: 'job-1',
  });
  t.like(items[0].source, {
    repo: 'o/r',
    sha: SHA,
    path: 'skills/pdf/SKILL.md',
  });
  t.deepEqual(library.rows[0].files, [
    { path: 'scripts/fill.py', content: 'print("fill")\n' },
  ]);
  t.is(enqueued.length, 1);
  t.like(enqueued[0], { ws: 'ws-1', user: 'user-1', device: 'cloud' });
  t.like(enqueued[0].body, { model: 'analyze-library' });
  t.true(enqueued[0].body.context.includes('print("fill")'));
  t.true(
    enqueued[0].body.instructions.includes(`itemId: "${library.rows[0].id}"`)
  );
});

test('importing the same content again starts no new analysis', async t => {
  const { service, enqueued } = libraryService();
  await service.import('ws-1', 'user-1', { url: 'o/r' });
  t.is(enqueued.length, 2);
  const again = await service.import('ws-1', 'user-1', { url: 'o/r' });
  t.is(again.length, 2);
  t.is(enqueued.length, 2);
  const preview = await service.preview('ws-1', 'o/r');
  t.deepEqual(
    preview.items.map(i => i.existing),
    ['same', 'same']
  );
});

test('an import with nothing at the link says so', async t => {
  const { service } = libraryService({ 'README.md': '# none' });
  await t.throwsAsync(service.import('ws-1', 'user-1', { url: 'o/r' }), {
    message: /No skills/,
  });
  await t.throwsAsync(service.preview('ws-1', 'https://gitlab.com/o/r'), {
    message: /GitHub repository link/,
  });
});

test('only permissions the analysis found, and none that always asks, can be approved', async t => {
  const { service, library } = libraryService();
  const [skill] = await service.import('ws-1', 'user-1', {
    url: 'o/r',
    paths: ['skills/pdf/SKILL.md'],
  });
  await service.saveAnalysis('ws-1', skill.id, {
    permissions: ['Bash(qpdf:*)', 'Bash(rm:*)', 'WebFetch'],
  });
  await t.throwsAsync(service.approve('ws-1', skill.id, ['Bash(rm:*)']), {
    message: /Bash\(rm:\*\)/,
  });
  await t.throwsAsync(service.approve('ws-1', skill.id, ['Bash(curl:*)']), {
    message: /Bash\(curl:\*\)/,
  });
  const approved = await service.approve('ws-1', skill.id, [
    'Bash(qpdf:*)',
    'WebFetch',
  ]);
  t.deepEqual(approved.approvedPermissions, ['Bash(qpdf:*)', 'WebFetch']);
  // A new analysis keeps an approval only while it still asks for it.
  const redone = await service.saveAnalysis('ws-1', skill.id, {
    permissions: ['WebFetch'],
  });
  t.deepEqual(redone.approvedPermissions, ['WebFetch']);
  t.is(library.rows[0].analysisState, 'done');
});

test('preparing a device asks a run there to install the missing commands', async t => {
  const { service, enqueued } = libraryService();
  const [skill] = await service.import('ws-1', 'user-1', {
    url: 'o/r',
    paths: ['skills/pdf/SKILL.md'],
  });
  await t.throwsAsync(service.prepare('ws-1', 'user-1', skill.id, 'mac'), {
    message: /no dependencies/,
  });
  await service.saveAnalysis('ws-1', skill.id, {
    dependencies: [{ command: 'qpdf', install: 'brew install qpdf' }],
  });
  const { jobId } = await service.prepare('ws-1', 'user-1', skill.id, 'mac');
  const job = enqueued.find(e => e.device === 'mac');
  t.is(jobId, `job-${enqueued.length}`);
  t.like(job.body, { model: 'prepare-device' });
  t.true(job.body.instructions.includes('`brew install qpdf`'));
  // Any system will do: nothing to check first.
  t.false(job.body.instructions.includes('uname'));
});

test('a device run for something tied to one system checks the system before installing', async t => {
  const { service, enqueued } = libraryService();
  const [skill] = await service.import('ws-1', 'user-1', {
    url: 'o/r',
    paths: ['skills/pdf/SKILL.md'],
  });
  await service.saveAnalysis('ws-1', skill.id, {
    dependencies: [{ command: 'pngpaste', install: 'brew install pngpaste' }],
    platforms: ['macos'],
    platformReason: 'It reads the clipboard with osascript.',
  });
  await service.prepare('ws-1', 'user-1', skill.id, 'mac');
  const job = enqueued.find(e => e.device === 'mac');
  t.true(
    job.body.instructions.includes(
      'It works only on macOS (It reads the clipboard with osascript.)'
    )
  );
  t.true(job.body.instructions.includes('`uname -s`'));
  t.true(job.body.instructions.includes('install nothing'));
});

test('something that needs another system than Linux is placed on a device', t => {
  const mac = cleanAnalysis({
    platforms: ['macos'],
    platformReason: 'It drives Keynote with osascript.',
    placement: 'cloud',
    placementReason: 'It only reads files.',
  });
  t.like(mac, {
    platforms: ['macos'],
    platformReason: 'It drives Keynote with osascript.',
    placement: 'device',
    placementReason: 'Needs macOS; the Cloud runner is Linux.',
  });
  // A reason the run gave for a device stays.
  t.is(
    cleanAnalysis({
      platforms: ['windows', 'macos'],
      placement: 'device',
      placementReason: 'It opens Office.',
    }).placementReason,
    'It opens Office.'
  );
  // Linux among them: the Cloud runner can still take it.
  t.is(
    cleanAnalysis({ platforms: ['linux', 'macos'], placement: 'cloud' })
      .placement,
    'cloud'
  );
  // All three is the same as none: any system.
  t.like(
    cleanAnalysis({
      platforms: ['macos', 'linux', 'windows'],
      platformReason: 'Portable.',
      placement: 'any',
    }),
    { platforms: [], platformReason: '', placement: 'any' }
  );
});

test('a library skill serves its SKILL.md and its files by path, nothing else', async t => {
  const { service } = libraryService();
  const items = await service.import('ws-1', 'user-1', { url: 'o/r' });
  const skill = items.find(i => i.kind === 'skill')!;
  const agent = items.find(i => i.kind === 'agent')!;
  t.is(
    (await service.file('ws-1', skill.id))?.text,
    REPO['skills/pdf/SKILL.md']
  );
  t.is(
    (await service.file('ws-1', skill.id, 'scripts/fill.py'))?.text,
    'print("fill")\n'
  );
  t.is(await service.file('ws-1', skill.id, '../README.md'), null);
  t.is(await service.file('ws-1', agent.id), null);
  t.is(await service.file('ws-2', skill.id), null);
  t.deepEqual(agent.agent, {
    tools: ['Read', 'Grep'],
    model: '',
    instructions: 'You review code.',
  });
});
