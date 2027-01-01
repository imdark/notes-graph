// The Claude Code plugin's skills are copies. Their source is claude/skills in
// the workflow repo, which `wf skill install` also installs from.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SOURCE_REPO = 'https://github.com/imdark/workflow.git';
export const SOURCE_DIR = 'claude/skills';
export const PLUGIN_DIR = 'plugins/notesgraph';
export const SKILLS = ['compile-into-notes', 'notes-health-check'];

// Claude Code names a plugin's MCP tools mcp__plugin_<plugin>_<server>__<tool>.
const SOURCE_PREFIX = 'mcp__notesgraph__';
const PLUGIN_PREFIX = 'mcp__plugin_notesgraph_notesgraph__';

export const toPluginText = text => text.replaceAll(SOURCE_PREFIX, PLUGIN_PREFIX);

const filesIn = dir =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1))
        .sort()
    : [];

/** One line for each way the copy differs from the source; empty when it doesn't. */
export function drift(sourceSkills, pluginSkills, names = SKILLS) {
  const problems = [];
  for (const name of names) {
    const source = filesIn(join(sourceSkills, name));
    if (!source.includes('SKILL.md')) {
      problems.push(`${name}: the source has no such skill`);
      continue;
    }
    const copy = filesIn(join(pluginSkills, name));
    for (const file of source) {
      if (!copy.includes(file)) {
        problems.push(`${name}/${file}: missing from the plugin`);
      } else if (
        toPluginText(readFileSync(join(sourceSkills, name, file), 'utf8')) !==
        readFileSync(join(pluginSkills, name, file), 'utf8')
      ) {
        problems.push(`${name}/${file}: differs from the source`);
      }
    }
    for (const file of copy) {
      if (!source.includes(file)) problems.push(`${name}/${file}: not in the source`);
    }
  }
  const shipped = existsSync(pluginSkills) ? readdirSync(pluginSkills) : [];
  for (const name of shipped) {
    if (!names.includes(name)) problems.push(`${name}: not listed in SKILLS`);
  }
  return problems;
}

/** Replaces the plugin's skills with the source's. */
export function copySkills(sourceSkills, pluginSkills, names = SKILLS) {
  for (const name of names) {
    if (!existsSync(join(sourceSkills, name, 'SKILL.md'))) {
      throw new Error(`${name}: the source has no such skill`);
    }
  }
  rmSync(pluginSkills, { recursive: true, force: true });
  for (const name of names) {
    const target = join(pluginSkills, name);
    cpSync(join(sourceSkills, name), target, { recursive: true });
    for (const file of filesIn(target)) {
      const path = join(target, file);
      writeFileSync(path, toPluginText(readFileSync(path, 'utf8')));
    }
  }
}
