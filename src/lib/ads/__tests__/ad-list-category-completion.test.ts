import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildAdList } from '../ad-list';
import { computeContentHash } from '../content-hash';
import { readAd, writeAd } from '@/lib/yaml/ads';

let root: string;

const base = { title: 'Smartwatch', category: '161/405', special_attributes: { typ_s: 'smartwatches' }, description: 'x', price: 10, price_type: 'FIXED' };

/** Writes an ad file; `changed` stores a hash that no longer matches the content. */
function seed(ws: string, changed: boolean): string {
  const file = path.join(ws, 'ads', 'ad_uhr', 'ad_uhr.yaml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeAd(file, { ...base, content_hash: changed ? 'stale-hash' : computeContentHash(base) });
  return file;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-list-completion-'));
  process.env.BOT_DIR = root;
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

const layouts: [string, () => string][] = [
  ['single user', () => root],
  ['multi user', () => path.join(root, 'users', 'anna')],
];

describe.each(layouts)('buildAdList category completion, %s', (_name, workspace) => {
  it('migrate: writes the full path, recomputes the hash of an unchanged ad and adds a compat note', () => {
    const ws = workspace();
    const file = seed(ws, false);
    const { ads, legacyNotes } = buildAdList(ws, { migrate: true });
    const stored = readAd(file);
    expect(stored.category).toBe('161/405/smartwatches');
    expect(stored.content_hash).toBe(computeContentHash(stored));
    expect(ads[0].item.category).toBe('161/405/smartwatches');
    expect(legacyNotes).toEqual(['[Kompatibilität] „Smartwatch“: Kategorie ergänzt 161/405 → 161/405/smartwatches']);
  });

  it('migrate: an edited ad keeps its stored hash so it stays flagged as changed', () => {
    const ws = workspace();
    const file = seed(ws, true);
    buildAdList(ws, { migrate: true });
    const stored = readAd(file);
    expect(stored.category).toBe('161/405/smartwatches');
    expect(stored.content_hash).toBe('stale-hash');
  });

  it('migrate: a second list run adds no further note', () => {
    const ws = workspace();
    seed(ws, false);
    buildAdList(ws, { migrate: true });
    expect(buildAdList(ws, { migrate: true }).legacyNotes).toEqual([]);
  });

  it('no migrate: never writes the file or notes', () => {
    const ws = workspace();
    const file = seed(ws, false);
    const before = fs.readFileSync(file, 'utf-8');
    const { legacyNotes } = buildAdList(ws, { migrate: false });
    expect(fs.readFileSync(file, 'utf-8')).toBe(before);
    expect(legacyNotes).toEqual([]);
  });
});
