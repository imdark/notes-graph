import test from 'ava';

import { SKILL_CATALOG } from '../agent-profiles';
import { skillBody, SkillTextService } from '../skill-text';

function service(opts: { readable?: string[] } = {}) {
  const readable = new Set(opts.readable ?? ['mine']);
  const ac = {
    user: () => ({
      doc: (_ws: string, docId: string) => ({
        can: async () => readable.has(docId),
      }),
    }),
  };
  const skillNotes = {
    render: async (_ws: string, docId: string) => ({
      name: `note-${docId}`,
      text: `---\nname: note-${docId}\ndescription: x\n---\nBody of ${docId}`,
    }),
  };
  const library = {
    file: async (_ws: string, id: string) =>
      id === 'lib1' ? { name: 'lib-skill', text: 'Library body' } : null,
  };
  return new SkillTextService(ac as any, skillNotes as any, library as any);
}

test('skillBody drops the front matter', t => {
  t.is(
    skillBody('---\nname: a\ndescription: b\n---\n\nDo this.\n'),
    'Do this.'
  );
  t.is(skillBody('No front matter.'), 'No front matter.');
});

test('notes the person can read and the workspace library resolve to text', async t => {
  const skills = await service().resolve('ws', 'u', [
    'note:mine',
    'note:secret',
    'library:lib1',
    'library:missing',
  ]);
  t.deepEqual(skills, [
    { ref: 'note:mine', name: 'note-mine', text: 'Body of mine' },
    { ref: 'library:lib1', name: 'lib-skill', text: 'Library body' },
  ]);
});

test('a name outside the catalog is dropped, not fetched', async t => {
  const fetched: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    fetched.push(String(url));
    return new Response('---\nname: x\n---\nCatalog body');
  }) as any;
  try {
    const name = SKILL_CATALOG[0].name;
    const skills = await service().resolve('ws', 'u', [
      'https://example.com/evil.md',
      name,
      name,
      42,
    ]);
    t.deepEqual(skills, [{ ref: name, name, text: 'Catalog body' }]);
    t.deepEqual(fetched, [SKILL_CATALOG[0].url]);
  } finally {
    globalThis.fetch = original;
  }
});

test('a skill that fails is left out, the rest still come', async t => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response('nope', { status: 500 })) as any;
  try {
    const skills = await service().resolve('ws', 'u', [
      SKILL_CATALOG[1].name,
      'note:mine',
    ]);
    t.deepEqual(
      skills.map(s => s.ref),
      ['note:mine']
    );
  } finally {
    globalThis.fetch = original;
  }
});
