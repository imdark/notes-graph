import { Injectable, Logger } from '@nestjs/common';

import { PermissionAccess } from '../../core/permission';
import { SKILL_CATALOG } from './agent-profiles';
import { libraryRefId } from './library/refs';
import { LibraryService } from './library/service';
import { noteSkillDocId, SkillNoteService } from './skill-notes';

/** A skill's SKILL.md text, for a run that reads it in its prompt. */
export interface SkillText {
  ref: string;
  name: string;
  text: string;
}

/** The most refs one request resolves. */
export const MAX_SKILL_REFS = 24;

/** A catalog skill is fetched once an hour at most. */
const CATALOG_TTL_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

/** A SKILL.md's YAML front matter, which a prompt doesn't need. */
export function skillBody(text: string): string {
  const body = text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*\r?\n?/, '');
  return body.trim();
}

/**
 * The skills an agent is given, as text: for the runs that happen in the
 * tab (the on-device model, the server copilot, Research), which have no
 * runner to install a skill folder, so the skill goes in the prompt.
 *
 * A ref is a catalog name (agent-profiles.ts SKILL_CATALOG), a skill note
 * (`note:<docId>`, only one the person can read), or a library skill
 * (`library:<id>`, the workspace's own). Anything else is dropped, as a
 * device run drops it, so a request can't point the server at a URL.
 */
@Injectable()
export class SkillTextService {
  private readonly logger = new Logger(SkillTextService.name);
  private readonly catalog = new Map<string, { at: number; text: string }>();

  constructor(
    private readonly ac: PermissionAccess,
    private readonly skillNotes: SkillNoteService,
    private readonly library: LibraryService
  ) {}

  async resolve(
    workspaceId: string,
    userId: string,
    refs: unknown
  ): Promise<SkillText[]> {
    if (!Array.isArray(refs)) return [];
    const wanted = [
      ...new Set(refs.filter((r): r is string => typeof r === 'string')),
    ].slice(0, MAX_SKILL_REFS);
    const found = await Promise.all(
      wanted.map(ref =>
        this.one(workspaceId, userId, ref).catch(err => {
          // A run goes on without a skill it can't have.
          this.logger.warn(`skill ${ref} for ${workspaceId} failed: ${err}`);
          return null;
        })
      )
    );
    return found.filter((s): s is SkillText => !!s && !!s.text);
  }

  private async one(
    workspaceId: string,
    userId: string,
    ref: string
  ): Promise<SkillText | null> {
    const docId = noteSkillDocId(ref);
    if (docId) {
      const can = await this.ac
        .user(userId)
        .doc(workspaceId, docId)
        .can('Doc.Read');
      if (!can) return null;
      const skill = await this.skillNotes.render(workspaceId, docId);
      return skill
        ? { ref, name: skill.name, text: skillBody(skill.text) }
        : null;
    }
    const libraryId = libraryRefId(ref);
    if (libraryId) {
      const skill = await this.library.file(workspaceId, libraryId);
      return skill
        ? { ref, name: skill.name, text: skillBody(skill.text) }
        : null;
    }
    const entry = SKILL_CATALOG.find(skill => skill.name === ref);
    if (!entry) return null;
    const text = await this.catalogText(entry.url);
    return text ? { ref, name: entry.name, text: skillBody(text) } : null;
  }

  private async catalogText(url: string): Promise<string | null> {
    const cached = this.catalog.get(url);
    if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.text;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      // A stale copy beats none when GitHub has a bad minute.
      if (cached) return cached.text;
      throw new Error(`${response.status} from ${url}`);
    }
    const text = await response.text();
    this.catalog.set(url, { at: Date.now(), text });
    return text;
  }
}
