// @vitest-environment node
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { REGISTRY, SETTINGS, validateRegistry, validateSettings } from '../registry';

const gitignore = fs.readFileSync(path.join(process.cwd(), '.gitignore'), 'utf-8');

describe('registry', () => {
  it('every name unique, every legacy path covered by .gitignore', () => {
    expect(validateRegistry(REGISTRY, gitignore)).toEqual([]);
    expect(validateSettings(SETTINGS, gitignore)).toEqual([]);

    const bad = validateRegistry(
      [
        { name: 'a', version: 1, legacy: { file: '.data/a.json' } },
        { name: 'a', version: 1, legacy: { file: 'not-ignored-anywhere.json' } },
      ],
      gitignore,
    );
    expect(bad).toEqual(['a: duplicate name', 'a: legacy file "not-ignored-anywhere.json" is not covered by .gitignore']);
  });

  it('a key without legacy needs no migrate', () => {
    expect(validateRegistry([{ name: 'fresh', version: 1 }], gitignore)).toEqual([]);
    expect(validateSettings([{ key: 'fresh' }], gitignore)).toEqual([]);
  });

  it('a version above 1 needs a migrate step per version', () => {
    expect(validateRegistry([{ name: 'm', version: 3, migrate: { 1: v => v } }], gitignore)).toEqual([
      'm: missing migrate step 2 -> 3',
    ]);
  });
});
