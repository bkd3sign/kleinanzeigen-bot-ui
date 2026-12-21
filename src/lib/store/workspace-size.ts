import fs from 'fs';
import path from 'path';
import { setImmediate as nextTick } from 'timers/promises';
import type { CategoryStat, DatasetStat, SharedSize, WorkspaceSize } from '@/types/storage';
import { ALLOWED_IMAGE_EXTENSIONS } from '@/lib/images/formats';
import { dataset } from './dataset';
import { REGISTRY } from './registry';
import { CATEGORIES, type Category } from './storage-labels';

// Size of a workspace by category, for the storage overview. Sizes and file counts only, never names or
// content. The walk is asynchronous, runs in the background and its result is cached; requests never wait for it.

/** Category prefixes in match order; the first matching prefix wins, everything else is `other`. */
const PREFIXES: [string, Category][] = [
  ['downloaded-ads/drafts', 'drafts'],
  ['.offline-drafts', 'drafts'],
  ['ads', 'ads'],
  ['downloaded-ads', 'downloaded'],
  ['archive', 'archive'],
  ['.data', 'history'],
  ['.cache/thumbs', 'thumbs'],
  ['.temp/browser-profile', 'browser'],
  ['.temp/ka-login-profile', 'browser'],
  ['.temp/diagnostics', 'diagnostics'],
  ['logs', 'logs'],
];

const within = (rel: string, prefix: string): boolean => rel === prefix || rel.startsWith(`${prefix}/`);

/** The category a workspace file belongs to; `rel` is relative to the workspace with `/` separators. */
export function categoryOf(rel: string): Category {
  for (const [prefix, category] of PREFIXES) if (within(rel, prefix)) return category;
  if (!rel.includes('/') && rel.endsWith('.log')) return 'logs';
  return 'other';
}

/** The matched prefix of a file that belongs to a listed folder, for the folder hint; null for loose files. */
function folderOf(rel: string): string | null {
  for (const [prefix] of PREFIXES) if (within(rel, prefix)) return prefix;
  return null;
}

/** Categories whose folders hold ads as YAML files next to their photos. */
const WITH_PARTS: readonly Category[] = ['ads', 'downloaded'];

/** Adds a file to the ad and image counts of a category; other files count as neither. */
export function countPart(parts: { ads: number; images: number }, rel: string): void {
  const ext = path.extname(rel).toLowerCase();
  if (ext === '.yaml' || ext === '.yml') parts.ads += 1;
  else if (ALLOWED_IMAGE_EXTENSIONS.has(ext)) parts.images += 1;
}

/** Files whose size is looked up at once; the event loop gets a turn between batches. */
const BATCH = 64;

/** Visit every file under `root` without following links; yields to the event loop between batches. */
async function walk(root: string, onFile: (rel: string, size: number, mtimeMs: number) => void, skip: (rel: string) => boolean = () => false): Promise<void> {
  const stack: string[] = [''];
  while (stack.length > 0) {
    const relDir = stack.pop() as string;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(path.join(root, relDir), { withFileTypes: true });
    } catch {
      continue;
    }
    const found: string[] = [];
    for (const entry of entries) {
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      if (skip(rel)) continue;
      if (entry.isDirectory()) stack.push(rel);
      else found.push(rel);
    }
    for (let i = 0; i < found.length; i += BATCH) {
      const stats = await Promise.all(found.slice(i, i + BATCH).map(rel => fs.promises.lstat(path.join(root, rel)).then(stat => ({ rel, stat }), () => null)));
      for (const item of stats) if (item) onFile(item.rel, item.stat.size, item.stat.mtimeMs);
      await nextTick();
    }
  }
}

/** Dataset a `.data` file belongs to: its folder, or the file name without `.bak`/`.tmp`/`.json`. */
function datasetNameOf(relInData: string): string {
  const [first, ...rest] = relInData.split('/');
  if (rest.length > 0) return first;
  return first.replace(/\.(bak|tmp)$/, '').replace(/\.json$/, '');
}

function oldestEntry(name: string, ws: string): string | null {
  const entry = REGISTRY.find(e => e.name === name);
  if (!entry || entry.partition !== 'month' || entry.scope !== 'user') return null;
  try {
    const ds = dataset(name, ws);
    for (const month of ds.months()) {
      const first = ds.entriesOf(month)[0];
      if (first) return first.at;
    }
  } catch {
    // unreadable month: the size still counts, the date stays unknown
  }
  return null;
}

/** Walk a workspace once and sum it up. Every file falls into exactly one category. */
export async function measureWorkspaceNow(ws: string, now: Date = new Date()): Promise<WorkspaceSize> {
  const categories = Object.fromEntries(CATEGORIES.map(c => [c, {
    bytes: 0, files: 0, folders: [] as string[], ...(WITH_PARTS.includes(c) ? { parts: { ads: 0, images: 0 } } : {}),
  }])) as Record<Category, CategoryStat>;
  const data = new Map<string, { bytes: number; files: number; mtimeMs: number }>();
  let bytes = 0;
  let files = 0;
  await walk(ws, (rel, size, mtimeMs) => {
    const category = categoryOf(rel);
    const stat = categories[category];
    stat.bytes += size;
    stat.files += 1;
    if (stat.parts) countPart(stat.parts, rel);
    const folder = folderOf(rel);
    if (folder && !stat.folders.includes(folder)) stat.folders.push(folder);
    bytes += size;
    files += 1;
    if (category === 'history') {
      const name = datasetNameOf(rel.slice('.data/'.length));
      const cur = data.get(name) ?? { bytes: 0, files: 0, mtimeMs: 0 };
      data.set(name, { bytes: cur.bytes + size, files: cur.files + 1, mtimeMs: Math.max(cur.mtimeMs, mtimeMs) });
    }
  });
  const datasets: DatasetStat[] = [];
  for (const [name, stat] of [...data].sort(([a], [b]) => (a < b ? -1 : 1))) {
    await nextTick();
    datasets.push({
      name,
      bytes: stat.bytes,
      files: stat.files,
      oldest: oldestEntry(name, ws),
      lastWrite: new Date(stat.mtimeMs).toISOString(),
      version: REGISTRY.find(e => e.name === name)?.version ?? null,
    });
  }
  const oldest = datasets.map(d => d.oldest).filter((d): d is string => d !== null).sort()[0] ?? null;
  return { measuredAt: now.toISOString(), bytes, files, categories, datasets, oldest };
}

/** Free and total bytes of the disk `dir` lives on; null where the platform cannot tell. */
export async function diskSpace(dir: string): Promise<{ freeBytes: number | null; totalBytes: number | null }> {
  try {
    const s = await fs.promises.statfs(dir);
    return { freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) };
  } catch {
    return { freeBytes: null, totalBytes: null };
  }
}

/** Shared data of the installation: the files next to the user workspaces, free disk space, the bot binary. */
export async function measureSharedNow(botDir: string, now: Date = new Date()): Promise<SharedSize> {
  const sum = () => ({ bytes: 0, files: 0 });
  const out = { config: sum(), botLog: sum(), data: sum(), other: sum() };
  await walk(botDir, (rel, size) => {
    const target = !rel.includes('/') && rel.endsWith('.log') ? out.botLog
      : !rel.includes('/') ? out.config
      : within(rel, '.data') ? out.data
      : out.other;
    target.bytes += size;
    target.files += 1;
  }, rel => rel === 'users' || rel === 'bot');
  const { freeBytes, totalBytes } = await diskSpace(botDir);
  let botBinaryBytes: number | null = null;
  try {
    const stat = await fs.promises.stat(process.env.BOT_CMD || path.join(botDir, 'bot', 'kleinanzeigen-bot'));
    if (stat.isFile()) botBinaryBytes = stat.size;
  } catch {
    // no bot binary (or not a path)
  }
  return { measuredAt: now.toISOString(), ...out, freeBytes, totalBytes, botBinaryBytes };
}

const sizes = new Map<string, WorkspaceSize>();
const shared = new Map<string, SharedSize>();
const running = new Map<string, Promise<unknown>>();
const failed = new Set<string>();

/** Start (or join) a background run for `key`; a failed run leaves the old cache entry in place and is remembered. */
function background<T>(key: string, run: () => Promise<T>, store: (value: T) => void): Promise<void> {
  const active = running.get(key);
  if (active) return active.then(() => undefined, () => undefined);
  const task = run().then(value => { store(value); failed.delete(key); }).finally(() => running.delete(key));
  running.set(key, task);
  return task.then(() => undefined, err => {
    failed.add(key);
    console.warn(`[storage] size measurement failed: ${(err as Error).message}`);
  });
}

/** Last measurement of a workspace, or null while there is none. */
export function cachedSize(ws: string): WorkspaceSize | null {
  return sizes.get(path.resolve(ws)) ?? null;
}

/** Measure a workspace in the background; resolves when the cache is fresh. Joins a run already underway. */
export function refreshSize(ws: string): Promise<void> {
  const key = path.resolve(ws);
  return background(key, () => measureWorkspaceNow(key), value => { sizes.set(key, value); });
}

/** Whether a measurement of this workspace is underway. */
export function isMeasuring(ws: string): boolean {
  return running.has(path.resolve(ws));
}

export function cachedShared(botDir: string): SharedSize | null {
  return shared.get(path.resolve(botDir)) ?? null;
}

export function refreshShared(botDir: string): Promise<void> {
  const key = path.resolve(botDir);
  return background(`shared:${key}`, () => measureSharedNow(key), value => { shared.set(key, value); });
}

export function isMeasuringShared(botDir: string): boolean {
  return running.has(`shared:${path.resolve(botDir)}`);
}

/** Whether the last measurement of this workspace failed (no new one has succeeded since). */
export function measurementFailed(ws: string): boolean {
  return failed.has(path.resolve(ws));
}

export function sharedMeasurementFailed(botDir: string): boolean {
  return failed.has(`shared:${path.resolve(botDir)}`);
}

/** Forget cached measurements (tests; a removed workspace). */
export function forgetSizes(): void {
  sizes.clear();
  shared.clear();
  failed.clear();
}
