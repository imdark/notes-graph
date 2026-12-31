import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import test from 'ava';

import { loadSpecs, specsList } from '../specs';

const folder = async (text?: string) => {
  const dir = await mkdtemp(join(tmpdir(), 'specs-'));
  if (text !== undefined) await writeFile(join(dir, 'specs.json'), text);
  return dir;
};

const NONE = { commit: '', readme: null, specs: [] };

test('a build made without specs, or with a broken record, has none', async t => {
  t.deepEqual(await loadSpecs(await folder()), NONE);
  t.deepEqual(await loadSpecs(await folder('{"specs":')), NONE);
  t.deepEqual(await loadSpecs(await folder('null')), NONE);
});

test('the list leaves the text of each spec out', async t => {
  const spec = { id: 'notes/a', area: 'notes', name: 'a', purpose: 'Does a.' };
  const record = {
    commit: 'abc',
    readme: '# Specs',
    specs: [{ ...spec, markdown: '# a' }],
  };
  const loaded = await loadSpecs(await folder(JSON.stringify(record)));
  t.deepEqual(loaded, record);
  t.deepEqual(specsList(loaded), { ...record, specs: [spec] });
});
