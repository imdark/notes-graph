// Reads the OpenSpec specs (openspec/specs/<area>/<name>/spec.md) of a
// checkout, for the deploy to ship them with the build and the app's Specs
// page to show (core/config/specs.ts).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const folders = dir =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort()
    : [];

/** The first paragraph under "## Purpose", on one line. */
export function specPurpose(markdown) {
  const section = /^## Purpose[ \t]*\n([\s\S]*?)(?=^#|(?![\s\S]))/m.exec(
    markdown
  );
  return (section?.[1] ?? '')
    .trim()
    .split(/\n\s*\n/)[0]
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The checkout's specs in order of area and name, and the README that
 * introduces them. No specs and a null README when it has none.
 */
export function readSpecs(root) {
  const base = join(root, 'openspec');
  const readmeFile = join(base, 'README.md');
  const specs = [];
  for (const area of folders(join(base, 'specs'))) {
    for (const name of folders(join(base, 'specs', area))) {
      const file = join(base, 'specs', area, name, 'spec.md');
      if (!existsSync(file)) continue;
      const markdown = readFileSync(file, 'utf8');
      specs.push({
        id: `${area}/${name}`,
        area,
        name,
        purpose: specPurpose(markdown),
        markdown,
      });
    }
  }
  return {
    readme: existsSync(readmeFile) ? readFileSync(readmeFile, 'utf8') : null,
    specs,
  };
}
