// node --test scripts/lib/plugin-skills.test.mjs
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

import { copySkills, drift, PLUGIN_DIR, SKILLS, toPluginText } from './plugin-skills.mjs';

const root = resolve(import.meta.dirname, '../..');
const json = path => JSON.parse(readFileSync(join(root, path), 'utf8'));

const folder = files => {
  const dir = mkdtempSync(join(tmpdir(), 'plugin-skills-test-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};

test('a copy made from the source has no drift, and names the plugin tools', () => {
  const source = folder({ 'a/SKILL.md': 'Use `mcp__notesgraph__*`.', 'a/more/x.md': 'x' });
  const plugin = folder({ 'old/SKILL.md': 'removed from the list' });
  copySkills(source, plugin, ['a']);
  assert.deepEqual(drift(source, plugin, ['a']), []);
  assert.equal(
    readFileSync(join(plugin, 'a/SKILL.md'), 'utf8'),
    'Use `mcp__plugin_notesgraph_notesgraph__*`.'
  );
  assert.deepEqual(readdirSync(plugin), ['a']);
});

test('every way to drift is reported', () => {
  const source = folder({ 'a/SKILL.md': 'new', 'a/added.md': 'x', 'b/SKILL.md': 'b' });
  const plugin = folder({
    'a/SKILL.md': 'old',
    'a/extra.md': 'x',
    'c/SKILL.md': 'c',
    'd/SKILL.md': 'd',
  });
  assert.deepEqual(drift(source, plugin, ['a', 'b', 'c']), [
    'a/SKILL.md: differs from the source',
    'a/added.md: missing from the plugin',
    'a/extra.md: not in the source',
    'b/SKILL.md: missing from the plugin',
    'c: the source has no such skill',
    'd: not listed in SKILLS',
  ]);
});

test('a skill missing from the source leaves the plugin as it was', () => {
  const plugin = folder({ 'a/SKILL.md': 'kept' });
  assert.throws(() => copySkills(folder({}), plugin, ['a']), /no such skill/);
  assert.equal(readFileSync(join(plugin, 'a/SKILL.md'), 'utf8'), 'kept');
});

test('the marketplace lists the plugin where it is', () => {
  const [entry, ...others] = json('.claude-plugin/marketplace.json').plugins;
  assert.deepEqual(others, []);
  assert.equal(entry.source, `./${PLUGIN_DIR}`);
  assert.equal(entry.name, json(`${PLUGIN_DIR}/.claude-plugin/plugin.json`).name);
});

test('the shipped tool prefix matches the plugin and server names', () => {
  const plugin = json(`${PLUGIN_DIR}/.claude-plugin/plugin.json`);
  const [server] = Object.keys(plugin.mcpServers);
  assert.equal(toPluginText('mcp__notesgraph__x'), `mcp__plugin_${plugin.name}_${server}__x`);
});

test('the token is a secret option, and the only credential in the server config', () => {
  const plugin = json(`${PLUGIN_DIR}/.claude-plugin/plugin.json`);
  assert.equal(plugin.userConfig.access_token.sensitive, true);
  assert.deepEqual(plugin.mcpServers.notesgraph.headers, {
    Authorization: 'Bearer ${user_config.access_token}',
  });
});

test('each shipped skill is named after its folder', () => {
  for (const name of SKILLS) {
    const text = readFileSync(join(root, PLUGIN_DIR, 'skills', name, 'SKILL.md'), 'utf8');
    assert.match(text, new RegExp(`^---\\nname: ${name}\\ndescription: \\S`));
  }
});
