import fs from 'fs';
import path from 'path';
import { planFiles, valueFile } from '../dataset';
import { botDir } from '../file';
import { REGISTRY } from '../registry';

/** Test setup: put `value` into the dataset file as the app would have stored it, without going through the schema. */
export function seedDataset(ws: string, name: string, value: unknown, version = 1): string {
  const entry = REGISTRY.find((e) => e.name === name);
  if (!entry) throw new Error(`Unknown dataset "${name}"`);
  const file = valueFile(entry, entry.scope === 'global' ? botDir() : ws);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ name, version, value }, null, 2)}\n`, { mode: entry.mode });
  return file;
}

/** Test setup: the file the previous release wrote for the dataset (relative to the scope root, as the registry names it). */
export function legacyFileOf(ws: string, name: string): string {
  const entry = REGISTRY.find((e) => e.name === name);
  if (!entry?.legacy?.file) throw new Error(`Dataset "${name}" has no legacy file`);
  return path.join(entry.scope === 'global' ? botDir() : ws, entry.legacy.file);
}

let seedClock = Date.now();

/** Test setup: write a dataset's target form (`{ current, entries }` for month datasets) with a fresh mtime per file. */
export function seedTarget(ws: string, name: string, target: unknown): void {
  const entry = REGISTRY.find((e) => e.name === name);
  if (!entry) throw new Error(`Unknown dataset "${name}"`);
  fs.rmSync(path.join(ws, '.data', name), { recursive: true, force: true });
  for (const { file, text } of planFiles(entry, ws, target)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode: entry.mode });
    seedClock += 2;
    fs.utimesSync(file, seedClock / 1000, seedClock / 1000);
  }
}

/**
 * Test setup: the `ad-stats` dataset (current state, month files) a workspace has after the migration of a stats file in the
 * former layout: `{ last_updated, ads: { id: { current, history, price_suggestion? } }, quota? }`; quota and price
 * recommendations land in their own datasets. Replaces what was seeded before; every written file gets its own mtime, so a
 * read after a re-seed never serves the previous content from the file cache.
 */
export function seedAdStats(ws: string, stats: { last_updated?: string; ads?: Record<string | number, unknown>; quota?: unknown } = {}): void {
  const entry = REGISTRY.find((e) => e.name === 'ad-stats');
  if (!entry?.legacy?.toTarget) throw new Error('ad-stats has no legacy mapping');
  seedTarget(ws, 'ad-stats', entry.legacy.toTarget({ last_updated: '', ...stats, ads: stats.ads ?? {} }));
  fs.rmSync(path.join(ws, '.data', 'quota'), { recursive: true, force: true });
  fs.rmSync(path.join(ws, '.data', 'price-suggestions'), { recursive: true, force: true });
  if (stats.quota) seedTarget(ws, 'quota', REGISTRY.find((e) => e.name === 'quota')!.legacy!.toTarget!(stats.quota));
  const prices = Object.fromEntries(
    Object.entries(stats.ads ?? {}).flatMap(([id, rec]) => {
      const suggestion = (rec as { price_suggestion?: unknown } | null)?.price_suggestion;
      return suggestion ? [[id, suggestion]] : [];
    }),
  );
  if (Object.keys(prices).length > 0) seedTarget(ws, 'price-suggestions', REGISTRY.find((e) => e.name === 'price-suggestions')!.legacy!.toTarget!(prices));
}
