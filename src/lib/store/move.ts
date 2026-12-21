import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { readJson, writeAtomic } from './file';
import { REGISTRY, SETTINGS } from './registry';
import { moveUserSettings } from './settings';

/** The legacy file that stays at the installation root for everyone: the bot writes one log there and `/api/logs` reads it. */
const SHARED_LEGACY_FILE = 'kleinanzeigen-bot.log';

/**
 * Single → multi user switch: hand the user-scope dataset files of `fromWs` (the installation root while it was the
 * only workspace) to `toWs`: `.data/<name>.json` with its backup and, for month-partitioned datasets, the folder.
 * What `toWs` already holds wins; the source copy is then dropped so no stale second copy stays behind.
 * Synchronous: it runs inside the switch, before the new workspace serves any request.
 */
export function moveUserDatasets(fromWs: string, toWs: string): void {
  const from = path.resolve(fromWs, '.data');
  const to = path.resolve(toWs, '.data');
  if (from === to || !fs.existsSync(from)) return;
  for (const entry of REGISTRY) {
    if (entry.scope !== 'user') continue;
    for (const rel of [`${entry.name}.json`, `${entry.name}.json.bak`, entry.name]) {
      const src = path.join(from, rel);
      if (!fs.existsSync(src)) continue;
      const dest = path.join(to, rel);
      if (fs.existsSync(dest)) {
        fs.rmSync(src, { recursive: true, force: true });
        continue;
      }
      fs.mkdirSync(to, { recursive: true, mode: 0o700 });
      fs.renameSync(src, dest);
    }
  }
}

/**
 * The legacy files of the user-scope entries (relative to the workspace): they move with the owner so a later
 * start still finds a file whose dataset has not been migrated yet. What `toWs` already holds stays as it is.
 */
export function moveUserLegacyFiles(fromWs: string, toWs: string): void {
  if (path.resolve(fromWs) === path.resolve(toWs)) return;
  const files = new Set<string>();
  for (const e of [...REGISTRY, ...SETTINGS]) {
    if (e.scope === 'user' && e.legacy?.file && e.legacy.file !== SHARED_LEGACY_FILE) files.add(e.legacy.file);
  }
  for (const rel of files) {
    const src = path.join(fromWs, rel);
    const dest = path.join(toWs, rel);
    if (!fs.existsSync(src) || fs.existsSync(dest)) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(src, dest);
  }
}

const journalDoc = z.object({ version: z.number(), datasets: z.record(z.string(), z.unknown()) });

/**
 * Copy the migration journal records of the user-scope datasets and keys to `toWs`, so what was handled at `fromWs`
 * (a cleared history, a finished or failed hand-over) is still known after the move. Records `toWs` has win.
 */
function moveUserJournal(fromWs: string, toWs: string): void {
  const from = path.resolve(fromWs, '.data', 'migration.json');
  const to = path.resolve(toWs, '.data', 'migration.json');
  if (from === to) return;
  const source = readJson(from, journalDoc);
  if (!source) return;
  const names = new Set<string>([
    ...REGISTRY.filter((e) => e.scope === 'user').map((e) => e.name),
    ...SETTINGS.filter((s) => s.scope === 'user').map((s) => s.key),
  ]);
  const target = readJson(to, journalDoc) ?? { version: source.version, datasets: {} };
  let changed = false;
  for (const [name, rec] of Object.entries(source.datasets)) {
    if (!names.has(name) || name in target.datasets) continue;
    target.datasets[name] = rec;
    changed = true;
  }
  if (changed) writeAtomic(to, `${JSON.stringify(target, null, 2)}\n`);
}

/** Everything of a user that lives in the store: settings, datasets, their migration records and the legacy files not yet migrated. */
export function moveUserData(fromWs: string, toWs: string): void {
  moveUserSettings(fromWs, toWs);
  moveUserDatasets(fromWs, toWs);
  moveUserJournal(fromWs, toWs);
  moveUserLegacyFiles(fromWs, toWs);
}
