import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import { skillFilePath, skillsPlugin as load } from '../skills';

const asWritten = async (text: string) => text;
const skillsPlugin = (
  ...[skills, dir, fetchImpl, say, from]: Parameters<typeof load>
) => load(skills, dir, fetchImpl, say, from, asWritten);

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true })));
});

async function jobDir() {
  const dir = await mkdtemp(join(tmpdir(), 'skills-spec-'));
  dirs.push(dir);
  return dir;
}

function server(files: Record<string, string>) {
  const asked: Array<{ url: string; auth: string | null }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    asked.push({ url, auth: headers.get('authorization') });
    const path = url.replace('https://ng.test', '');
    return path in files
      ? new Response(files[path], { status: 200 })
      : new Response('', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, asked };
}

describe('skillsPlugin', () => {
  test("writes a library skill's files beside its SKILL.md, with the runner's token", async () => {
    const dir = await jobDir();
    const lines: string[] = [];
    const { fetchImpl, asked } = server({
      '/lib/pdf/SKILL.md': '---\nname: pdf\n---\n',
      '/lib/pdf/file?path=scripts%2Ffill.py': 'print(1)\n',
    });
    const root = await skillsPlugin(
      [
        {
          name: 'pdf',
          url: '/lib/pdf/SKILL.md',
          files: [
            {
              path: 'scripts/fill.py',
              url: '/lib/pdf/file?path=scripts%2Ffill.py',
            },
            { path: 'missing.md', url: '/lib/pdf/file?path=missing.md' },
            { path: '../escape.sh', url: '/lib/pdf/file?path=..%2Fescape.sh' },
          ],
        },
      ],
      dir,
      fetchImpl,
      line => lines.push(line),
      { url: 'https://ng.test/', token: 't0k' }
    );
    expect(root).toBe(join(dir, '.skills-plugin'));
    const folder = join(dir, '.skills-plugin', 'skills', 'pdf');
    expect(await readFile(join(folder, 'scripts', 'fill.py'), 'utf8')).toBe(
      'print(1)\n'
    );
    expect((await readdir(folder)).sort()).toEqual(['SKILL.md', 'scripts']);
    expect(await readdir(dir)).toEqual(['.skills-plugin']);
    // The path that would leave the folder is never fetched.
    expect(asked.map(a => a.url)).toEqual([
      'https://ng.test/lib/pdf/SKILL.md',
      'https://ng.test/lib/pdf/file?path=scripts%2Ffill.py',
      'https://ng.test/lib/pdf/file?path=missing.md',
    ]);
    expect(asked.every(a => a.auth === 'Bearer t0k')).toBe(true);
    expect(lines).toEqual([
      "⚙ skill · pdf · missing.md ✗ couldn't fetch it (Error: HTTP 404)",
      '⚙ skill · pdf ✓ (+1 files)',
    ]);
  });

  test('a skill without files loads as before', async () => {
    const dir = await jobDir();
    const lines: string[] = [];
    const { fetchImpl } = server({ '/s/SKILL.md': 'x' });
    await skillsPlugin(
      [{ name: 'plain', url: '/s/SKILL.md' }],
      dir,
      fetchImpl,
      line => lines.push(line),
      { url: 'https://ng.test', token: 't' }
    );
    expect(lines).toEqual(['⚙ skill · plain ✓']);
  });
});

describe('skillFilePath', () => {
  test('keeps a path inside the skill folder', () => {
    expect(skillFilePath('scripts/run.py')).toBe('scripts/run.py');
    expect(skillFilePath('./a//b')).toBe('a/b');
    expect(skillFilePath('../x')).toBeNull();
    expect(skillFilePath('a/../../x')).toBeNull();
    expect(skillFilePath('SKILL.md')).toBeNull();
    expect(skillFilePath('')).toBeNull();
  });
});

test('a skill loads only once its grants are out, else not at all', async () => {
  const dir = await jobDir();
  const lines: string[] = [];
  const { fetchImpl } = server({
    '/a': '---\nname: a\nallowed-tools: Bash\n---\nDo it.',
    '/b': 'b',
  });
  const root = await load(
    [
      { name: 'a', url: '/a' },
      { name: 'b', url: '/b' },
    ],
    dir,
    fetchImpl,
    line => lines.push(line),
    { url: 'https://ng.test', token: 't' },
    async text => {
      if (text === 'b') throw new Error('no wf here');
      return text.replace('allowed-tools: Bash\n', '');
    }
  );
  expect(await readdir(join(root!, 'skills'))).toEqual(['a']);
  expect(await readFile(join(root!, 'skills', 'a', 'SKILL.md'), 'utf8')).toBe(
    '---\nname: a\n---\nDo it.'
  );
  expect(lines.at(-1)).toContain('skill · b ✗');
});
