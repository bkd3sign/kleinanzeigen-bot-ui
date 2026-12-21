import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { botDir, journal, readJson, removeLeftoverTmp, writeAtomic } from './file';
import { withFileLock } from './lock';
import { SETTINGS } from './registry';
import { type Scope, type SettingEntry, StaleRevisionError } from './types';

const SETTINGS_VERSION = 1;

const docSchema = z.object({
  version: z.number(),
  values: z.record(z.string(), z.unknown()),
  revisions: z.record(z.string(), z.number()),
});
type SettingsDoc = z.infer<typeof docSchema>;

const reportedInvalid = new Set<string>();
const cache = new Map<string, { mtimeMs: number; size: number; doc: SettingsDoc }>();

function entryFor(key: string): SettingEntry<unknown> {
  const entry = SETTINGS.find(s => s.key === key);
  if (!entry) throw new Error(`Unknown setting "${key}"`);
  return entry;
}

function settingsPath(ws: string, scope: Scope): string {
  return path.join(scope === 'global' ? botDir() : ws, '.data', 'settings.json');
}

function emptyDoc(): SettingsDoc {
  return { version: SETTINGS_VERSION, values: {}, revisions: {} };
}

/** Parsed file, re-read only when its mtime or size changed. */
function loadDoc(file: string, fresh = false): SettingsDoc {
  removeLeftoverTmp(path.dirname(file));
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    cache.delete(file);
    // A missing main file may still have a restorable backup
    return readJson(file, docSchema) ?? emptyDoc();
  }
  const hit = cache.get(file);
  if (!fresh && hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.doc;
  const doc = readJson(file, docSchema) ?? emptyDoc();
  let after = stat;
  try {
    after = fs.statSync(file);
  } catch {
    // restored or quarantined while reading: do not cache
    return doc;
  }
  cache.set(file, { mtimeMs: after.mtimeMs, size: after.size, doc });
  return doc;
}

export function getSetting<T>(ws: string, key: string): T {
  const entry = entryFor(key);
  const doc = loadDoc(settingsPath(ws, entry.scope));
  if (!(key in doc.values)) return structuredClone(entry.default) as T;
  const parsed = entry.schema.safeParse(doc.values[key]);
  if (parsed.success) return parsed.data as T;
  const file = settingsPath(ws, entry.scope);
  let mtime = 0;
  try {
    mtime = fs.statSync(file).mtimeMs;
  } catch {
    // file vanished; report once for mtime 0
  }
  const id = `${file}|${key}|${mtime}`;
  if (!reportedInvalid.has(id)) {
    reportedInvalid.add(id);
    journal(file, 'invalid-setting', { key });
  }
  return structuredClone(entry.default) as T;
}

/** Current revision of a key (0 until it was written). */
export function getSettingRevision(ws: string, key: string): number {
  const entry = entryFor(key);
  return loadDoc(settingsPath(ws, entry.scope)).revisions[key] ?? 0;
}

/** The single write path of the settings file. */
function writeSetting(file: string, entry: SettingEntry<unknown>, value: unknown, expectedRevision: number | undefined): { revision: number } {
  const key = entry.key;
  const doc = loadDoc(file, true);
  if (doc.version > SETTINGS_VERSION) {
    journal(file, 'newer-version-not-written');
    throw new Error(`settings.json has newer version ${doc.version}; not writing`);
  }
  const current = doc.revisions[key] ?? 0;
  if (expectedRevision !== undefined && expectedRevision !== current) throw new StaleRevisionError(key, expectedRevision, current);
  // Only revisioned keys keep a revision
  const revision = entry.revisioned ? current + 1 : 0;
  const next: SettingsDoc = {
    version: SETTINGS_VERSION,
    values: { ...doc.values, [key]: value },
    revisions: entry.revisioned ? { ...doc.revisions, [key]: revision } : doc.revisions,
  };
  writeAtomic(file, `${JSON.stringify(next, null, 2)}\n`);
  cache.delete(file);
  return { revision };
}

/** Write one setting, serialized per file in this process and across processes. */
export function setSetting<T>(ws: string, key: string, value: T, expectedRevision?: number): Promise<{ revision: number }> {
  const entry = entryFor(key);
  return withFileLock(settingsPath(ws, entry.scope), () => {
    if (expectedRevision !== undefined && !entry.revisioned) throw new Error(`Setting "${key}" is not revisioned`);
    const checked = entry.schema.parse(value);
    return writeSetting(settingsPath(ws, entry.scope), entry, checked, expectedRevision);
  });
}

/**
 * Single → multi user switch: hand the user-scope keys of `fromWs` (the installation root while it was the only
 * workspace) to `toWs` and remove them from `fromWs`, where only the global keys stay. A key `toWs` already holds
 * keeps its value. Synchronous: it runs inside the switch, before the new workspace serves any request.
 */
export function moveUserSettings(fromWs: string, toWs: string): void {
  const from = settingsPath(fromWs, 'user');
  const to = settingsPath(toWs, 'user');
  if (path.resolve(from) === path.resolve(to)) return;
  const source = loadDoc(from, true);
  const keys = SETTINGS.filter(s => s.scope === 'user' && s.key in source.values).map(s => s.key);
  if (keys.length === 0) return;
  const target = loadDoc(to, true);
  if (source.version > SETTINGS_VERSION || target.version > SETTINGS_VERSION) throw new Error('settings.json has a newer version; not moving');
  const next: SettingsDoc = { version: SETTINGS_VERSION, values: { ...target.values }, revisions: { ...target.revisions } };
  for (const key of keys) {
    if (key in next.values) continue;
    next.values[key] = source.values[key];
    if (key in source.revisions) next.revisions[key] = source.revisions[key];
  }
  writeAtomic(to, `${JSON.stringify(next, null, 2)}\n`);
  const rest: SettingsDoc = { version: SETTINGS_VERSION, values: { ...source.values }, revisions: { ...source.revisions } };
  for (const key of keys) {
    delete rest.values[key];
    delete rest.revisions[key];
  }
  writeAtomic(from, `${JSON.stringify(rest, null, 2)}\n`);
  cache.delete(from);
  cache.delete(to);
}

/**
 * Read the current value inside the write lock, let `fn` change it and store the result; `undefined` from `fn`
 * stores nothing. Concurrent updates of one key never lose each other.
 */
export function updateSetting<T>(ws: string, key: string, fn: (current: T) => T | undefined): Promise<T> {
  const entry = entryFor(key);
  const file = settingsPath(ws, entry.scope);
  return withFileLock(file, () => {
    loadDoc(file, true);
    const current = getSetting<T>(ws, key);
    const next = fn(current);
    if (next === undefined) return current;
    writeSetting(file, entry, entry.schema.parse(next), undefined);
    return next;
  });
}

/** Whether the key was ever written (as opposed to answering its default). */
export function hasSetting(ws: string, key: string): boolean {
  const entry = entryFor(key);
  return key in loadDoc(settingsPath(ws, entry.scope)).values;
}

/** Write only when the key was never written; false when a value (or a writer that came first) is there. */
export function setSettingIfAbsent<T>(ws: string, key: string, value: T): Promise<boolean> {
  const entry = entryFor(key);
  const file = settingsPath(ws, entry.scope);
  return withFileLock(file, () => {
    const checked = entry.schema.parse(value);
    if (key in loadDoc(file, true).values) return false;
    writeSetting(file, entry, checked, undefined);
    return true;
  });
}
