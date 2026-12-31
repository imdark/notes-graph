/**
 * The profile's skills as one Claude plugin: each SKILL.md fetched from its
 * own repo when the run starts (see agent-profiles.ts, `skills`). A skill
 * that can't be fetched is said in the transcript and left out; the run
 * goes on without it rather than failing.
 *
 * A skill whose url is a path ("/api/…") is a skill note, served by the
 * NotesGraph server this runner talks to: it is fetched from there with the
 * runner's token. Only such a path gets the token, never another host.
 *
 * A skill from the workspace's library also lists the other files of its
 * folder (scripts, references); each is written beside the SKILL.md at its
 * path. A file that can't be fetched is said and skipped, as a skill is.
 *
 * A skill describes work; it doesn't widen what the run may do. Header
 * fields that would (`allowed-tools`, `hooks`) are left out.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { wfRules } from './wf-rules';

const MAX_SKILL_BYTES = 512 * 1024;
const MAX_FILE_BYTES = 256 * 1024;

export interface RunSkill {
  name: string;
  url: string;
  files?: Array<{ path: string; url: string }>;
}

/** A path inside the skill folder, or null for one that would leave it. */
export function skillFilePath(path: string): string | null {
  const parts = path.split('/').filter(p => p && p !== '.');
  if (!parts.length || parts.some(p => p === '..' || p.includes('\\'))) {
    return null;
  }
  if (parts[0] === 'SKILL.md' && parts.length === 1) return null;
  return parts.join('/');
}

export async function skillsPlugin(
  skills: RunSkill[],
  jobDir: string,
  fetchImpl: typeof fetch,
  say: (line: string) => void,
  server?: { url: string; token: string },
  withoutGrants: (text: string) => Promise<string> = wfRules.withoutGrants
): Promise<string | null> {
  if (!skills.length) return null;
  const root = join(jobDir, '.skills-plugin');
  let loaded = 0;
  for (const skill of skills) {
    const name = skill.name.replace(/[^A-Za-z0-9._-]/g, '-');
    try {
      const response = await fetchImpl(...skillRequest(skill.url, server));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.length > MAX_SKILL_BYTES) throw new Error('too large');
      const clean = await withoutGrants(text);
      const folder = join(root, 'skills', name);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'SKILL.md'), clean);
      loaded += 1;
      let files = 0;
      for (const file of skill.files ?? []) {
        const path = skillFilePath(file.path);
        if (!path) continue;
        try {
          const reply = await fetchImpl(...skillRequest(file.url, server));
          if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
          const body = await reply.text();
          if (body.length > MAX_FILE_BYTES) throw new Error('too large');
          await mkdir(dirname(join(folder, path)), { recursive: true });
          await writeFile(join(folder, path), body);
          files += 1;
        } catch (err) {
          say(`⚙ skill · ${name} · ${path} ✗ couldn't fetch it (${err})`);
        }
      }
      say(`⚙ skill · ${name} ✓${files ? ` (+${files} files)` : ''}`);
    } catch (err) {
      say(`⚙ skill · ${name} ✗ couldn't load it (${err}); going on without it`);
    }
  }
  if (!loaded) return null;
  await mkdir(join(root, '.claude-plugin'), { recursive: true });
  await writeFile(
    join(root, '.claude-plugin', 'plugin.json'),
    JSON.stringify({
      name: 'notesgraph-skills',
      version: '1.0.0',
      description: 'Skills from the agent profile',
    })
  );
  return root;
}

function skillRequest(
  url: string,
  server: { url: string; token: string } | undefined
): [string, RequestInit] {
  const signal = AbortSignal.timeout(20_000);
  if (!url.startsWith('/') || url.startsWith('//')) return [url, { signal }];
  if (!server) throw new Error('a skill note needs the NotesGraph server');
  return [
    `${server.url.replace(/\/$/, '')}${url}`,
    { signal, headers: { Authorization: `Bearer ${server.token}` } },
  ];
}
