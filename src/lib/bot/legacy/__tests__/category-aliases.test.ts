import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { migrateLegacyCategoryAlias, userCategoryNames } from '../category-aliases';
import { computeContentHash } from '@/lib/ads/content-hash';

const NONE = new Set<string>();

describe('migrateLegacyCategoryAlias (#1397)', () => {
  it('rewrites a removed alias to its ID and keeps an unchanged ad unchanged', () => {
    const ad: Record<string, unknown> = { title: 'iPhone 12', category: 'Handy_Apple', price: 200 };
    ad.content_hash = computeContentHash(ad);

    expect(migrateLegacyCategoryAlias(ad, false, NONE)).toBe('Handy_Apple');
    expect(ad.category).toBe('161/173/apple');
    expect(ad.content_hash).toBe(computeContentHash(ad));
  });

  it('keeps the stored hash of an ad with pending edits, so it stays "Geändert"', () => {
    const ad: Record<string, unknown> = { title: 'iPhone 12', category: 'Handy_Apple', content_hash: 'stale' };
    migrateLegacyCategoryAlias(ad, true, NONE);
    expect(ad.content_hash).toBe('stale');
  });

  it('leaves IDs, current category names and unknown text untouched', () => {
    for (const category of ['161/173/apple', 'Elektronik > Handy & Telefon', 'constructor', '', undefined]) {
      const ad: Record<string, unknown> = { category };
      expect(migrateLegacyCategoryAlias(ad, false, NONE)).toBeNull();
      expect(ad.category).toBe(category);
    }
  });
});

describe('user aliases in config.yaml categories', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
    delete process.env.BOT_DIR;
  });

  it('a legacy name the user maps in the root or workspace config is never rewritten', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cat-alias-'));
    dirs.push(root);
    const ws = path.join(root, 'users', 'a');
    fs.mkdirSync(ws, { recursive: true });
    process.env.BOT_DIR = root;
    fs.writeFileSync(path.join(root, 'config.yaml'), 'categories:\n  Lautsprecher: 161/999\n');
    fs.writeFileSync(path.join(ws, 'config.yaml'), 'categories:\n  Handy_Apple: 161/173/eigene\n');

    const names = userCategoryNames(ws);
    for (const category of ['Lautsprecher', 'Handy_Apple']) {
      const ad: Record<string, unknown> = { category };
      expect(migrateLegacyCategoryAlias(ad, false, names)).toBeNull();
      expect(ad.category).toBe(category);
    }
    // Other legacy names are still migrated.
    expect(migrateLegacyCategoryAlias({ category: 'Kopfhörer' }, false, names)).toBe('Kopfhörer');
  });
});
