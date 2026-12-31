import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Controller, Get, NotFoundException, Param } from '@nestjs/common';

/**
 * The OpenSpec specs in the running build, written by
 * scripts/prod/deploy-info.mjs as `specs.json` beside the server's
 * package.json. The app's Specs page shows them, read-only.
 */
export interface Spec {
  /** `<area>/<name>`, its folder under openspec/specs. */
  id: string;
  area: string;
  name: string;
  /** The first paragraph of its Purpose. */
  purpose: string;
  markdown: string;
}

export interface SpecsRecord {
  /** The commit the specs were read from. */
  commit: string;
  readme: string | null;
  specs: Spec[];
}

const NO_SPECS: SpecsRecord = { commit: '', readme: null, specs: [] };

/** The record in `dir`; no specs when the build was made without them. */
export async function loadSpecs(dir: string): Promise<SpecsRecord> {
  try {
    const value = JSON.parse(await readFile(join(dir, 'specs.json'), 'utf8'));
    return Array.isArray(value?.specs) ? value : NO_SPECS;
  } catch {
    return NO_SPECS;
  }
}

// Fixed for the life of the process: a deploy replaces the container.
let cached: Promise<SpecsRecord> | null = null;
const readSpecs = () => (cached ??= loadSpecs(process.cwd()));

/** The record without the specs' text, which is over a megabyte in all. */
export function specsList({ commit, readme, specs }: SpecsRecord) {
  return {
    commit,
    readme,
    specs: specs.map(({ markdown: _, ...spec }) => spec),
  };
}

@Controller('/api/server/specs')
export class SpecsController {
  @Get('/')
  async list() {
    return specsList(await readSpecs());
  }

  @Get('/:area/:name')
  async spec(@Param('area') area: string, @Param('name') name: string) {
    const { specs } = await readSpecs();
    const spec = specs.find(s => s.area === area && s.name === name);
    if (!spec) throw new NotFoundException('This release has no such spec');
    return { spec };
  }
}
