// node --test scripts/lib/specs.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { readSpecs, specPurpose } from './specs.mjs';

const checkout = files => {
  const root = mkdtempSync(join(tmpdir(), 'specs-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
};

test('a checkout with no openspec folder has no specs', () => {
  assert.deepEqual(readSpecs(checkout({})), { readme: null, specs: [] });
});

test('reads each spec.md by area and name, and leaves other files out', () => {
  const spec = '# b Specification\n\n## Purpose\n\nWhat b\ndoes.\n\nMore.\n\n## Requirements\n';
  const { readme, specs } = readSpecs(
    checkout({
      'openspec/README.md': '# Specs',
      'openspec/specs/notes/b/spec.md': spec,
      'openspec/specs/notes/b/sources.md': 'code',
      'openspec/specs/agents/z/spec.md': '# z',
      'openspec/specs/agents/unwritten/sources.md': 'code',
      'openspec/changes/x/specs/notes/b/spec.md': 'a proposal',
    })
  );
  assert.equal(readme, '# Specs');
  assert.deepEqual(
    specs.map(s => s.id),
    ['agents/z', 'notes/b']
  );
  assert.deepEqual(specs[1], {
    id: 'notes/b',
    area: 'notes',
    name: 'b',
    purpose: 'What b does.',
    markdown: spec,
  });
});

test('a purpose at the end of the file, and a missing one', () => {
  assert.equal(specPurpose('# a\n\n## Purpose\nLast line.'), 'Last line.');
  assert.equal(specPurpose('# a\n\n## Requirements\n'), '');
  assert.equal(specPurpose('# a\n\n## Purpose\n\n## Requirements\nx'), '');
});
