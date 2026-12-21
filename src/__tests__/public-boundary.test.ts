// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Checks that no src file references a path the publish job leaves out of the public tree
// (.github/, docker/public-release.yml), and that this list matches the publish script's.

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Source-path prefixes the publish job strips from the public tree. */
const EXCLUDED = ['.github/', 'docker/public-release.yml'];

/** File types whose content is checked for references. */
const SCANNABLE = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.scss', '.css']);

/** References to the excluded private infrastructure: the .github folder (path or quoted segment, never
 *  github.com URLs) and the tour tooling. api.github.com/github.com are public upstream APIs. */
const REFERENCE = /\.github\/(?!com)|\.github['"]|scripts\/ui-check|\bui-tour\b/;

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === '.next' || entry.startsWith('.')) continue;
      walk(full, files);
    } else if (SCANNABLE.has(extname(entry))) {
      files.push(full);
    }
  }
  return files;
}

describe('public/private boundary', () => {
  it('contains no src file that references an excluded path', () => {
    const self = fileURLToPath(import.meta.url);
    const offenders: string[] = [];
    for (const file of walk(join(ROOT, 'src'))) {
      if (file === self) continue;
      const content = readFileSync(file, 'utf8');
      if (REFERENCE.test(content)) offenders.push(file);
    }
    expect(offenders, `src files referencing excluded paths:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('keeps the exclusion list of this test in sync with the publish script', () => {
    // The script itself is excluded from the public tree; there the list above is the spec.
    const scriptPath = join(ROOT, '.github', 'scripts', 'public-tree.sh');
    if (!existsSync(scriptPath)) return;
    const script = readFileSync(scriptPath, 'utf8');
    const block = /^PRIVATE=\(\n([\s\S]*?)\n\)/m.exec(script)?.[1] ?? '';
    const excludes = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(excludes).toContain('.github/');
    for (const exclude of excludes) {
      if (exclude === '.git') continue;
      expect(EXCLUDED, `publish script excludes '${exclude}' — add it to EXCLUDED here`).toContain(exclude);
    }
  });
});
