import fs from 'fs';
import path from 'path';
import type { ZodType } from 'zod';

/** Root of the installation, as everywhere else in the app. */
export function botDir(): string {
  return process.env.BOT_DIR || process.cwd();
}

/** The nearest ancestor folder named `.data`, or null. */
function dataAncestor(filePath: string): string | null {
  for (let cur = path.dirname(filePath); cur !== path.dirname(cur); cur = path.dirname(cur)) {
    if (path.basename(cur) === '.data') return cur;
  }
  return null;
}

/** The `.data` folder a file belongs to: the nearest ancestor named `.data`, else its own directory. */
function dataRoot(filePath: string): string {
  return dataAncestor(filePath) ?? path.dirname(filePath);
}

/** Owner-only permissions for everything the store creates; a dataset's own `mode` overrides the file one. */
const PRIVATE_FILE = 0o600;
const PRIVATE_DIR = 0o700;

/**
 * Create the folder of a store file (private mode). The folder that holds `.data` (a workspace) must already exist:
 * the store never creates a workspace, so a late write after a user was deleted fails instead of bringing it back.
 */
export function ensureDir(filePath: string): void {
  const data = dataAncestor(filePath);
  if (data && !fs.existsSync(path.dirname(data))) {
    throw Object.assign(new Error(`Workspace does not exist: ${path.dirname(data)}`), { code: 'ENOENT' });
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: PRIVATE_DIR });
}

/** Append one line to `.data/journal.jsonl` and log it; a journal failure never breaks the caller. `path` is relative to `.data`. */
export function journal(filePath: string, event: string, detail: Record<string, unknown> = {}): void {
  const root = dataRoot(filePath);
  const entry = { at: new Date().toISOString(), event, file: path.basename(filePath), path: path.relative(root, filePath), ...detail };
  console.warn(`[Store] ${event}: ${path.basename(filePath)}`);
  try {
    ensureDir(path.join(root, 'journal.jsonl'));
    fs.appendFileSync(path.join(root, 'journal.jsonl'), `${JSON.stringify(entry)}\n`, { mode: PRIVATE_FILE });
  } catch {
    // best effort
  }
}

/**
 * Write a file crash-safely: content goes to `<file>.tmp`, is fsynced, the previous version is kept as
 * `<file>.bak`, then the temp file is renamed over the target. A failure is journaled, then rethrown.
 */
export function writeAtomic(filePath: string, data: string, mode?: number): void {
  try {
    writeAtomicUnjournaled(filePath, data, mode);
  } catch (err) {
    const { code, message } = err as NodeJS.ErrnoException;
    journal(filePath, 'write-failed', { code: code ?? null, error: message });
    throw err;
  }
}

function writeAtomicUnjournaled(filePath: string, data: string, mode?: number): void {
  ensureDir(filePath);
  const tmp = `${filePath}.tmp`;
  const fd = fs.openSync(tmp, 'w', mode ?? PRIVATE_FILE);
  try {
    fs.writeFileSync(fd, data, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    if (mode !== undefined) fs.chmodSync(tmp, mode);
    if (fs.existsSync(filePath)) {
      fs.copyFileSync(filePath, `${filePath}.bak`);
      if (mode !== undefined) fs.chmodSync(`${filePath}.bak`, mode);
    }
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

const cleaned = new Set<string>();

const STALE_TMP_MS = 60_000;

/** Remove temp files a crashed write left behind in `dir` (once per directory and process); younger ones may be a live write. */
export function removeLeftoverTmp(dir: string, force = false): void {
  if (!force && cleaned.has(dir)) return;
  cleaned.add(dir);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.endsWith('.tmp')) continue;
    const full = path.join(dir, name);
    try {
      if (Date.now() - fs.statSync(full).mtimeMs > STALE_TMP_MS) fs.rmSync(full, { force: true });
    } catch {
      // vanished meanwhile
    }
  }
}

type Read<T> = { ok: true; value: T } | { ok: false; missing: boolean; error?: NodeJS.ErrnoException };

/** `error` is set when the file could not be read at all (permissions, descriptors, I/O); it says nothing about the content. */
function tryRead<T>(filePath: string, schema: ZodType<T>): Read<T> {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf-8');
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { ok: false, missing: true };
    return { ok: false, missing: false, error: e };
  }
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, missing: false };
  } catch {
    return { ok: false, missing: false };
  }
}

/** Last journaled read error code per file: a read that keeps failing is journaled once, not on every request. */
const readFailures = new Map<string, string>();

/** A file that cannot be read stays where it is: the caller gets the error instead of defaults that would overwrite it. */
function failUnreadable(filePath: string, error: NodeJS.ErrnoException): never {
  const code = error.code ?? 'UNKNOWN';
  if (readFailures.get(filePath) !== code) {
    readFailures.set(filePath, code);
    journal(filePath, 'read-failed', { code, error: error.message });
  }
  throw error;
}

/** Move a broken file to `.data/broken/`; when that fails the file stays in place and the journal says so. */
function quarantine(filePath: string): void {
  const dest = path.join(dataRoot(filePath), 'broken');
  try {
    fs.mkdirSync(dest, { recursive: true, mode: PRIVATE_DIR });
    fs.renameSync(filePath, path.join(dest, `${path.basename(filePath)}.${Date.now()}`));
  } catch (err) {
    journal(filePath, 'quarantine-failed', { error: (err as Error).message });
  }
}

/**
 * Read and validate a JSON file. A broken file moves to `.data/broken/` and the `.bak` takes over; if that
 * fails too the result is null and the journal gets a hint. A file that does not exist is null without noise
 * (unless a `.bak` exists, which is restored). Only a parse or format error counts as broken: any other read
 * error (permissions, descriptors, I/O) is thrown and nothing is moved.
 */
export function readJson<T>(filePath: string, schema: ZodType<T>): T | null {
  const main = tryRead(filePath, schema);
  if (main.ok) {
    if (readFailures.size > 0) readFailures.delete(filePath);
    return main.value;
  }
  if (main.error) failUnreadable(filePath, main.error);
  const bakPath = `${filePath}.bak`;
  if (main.missing && !fs.existsSync(bakPath)) return null;

  const bak = tryRead(bakPath, schema);
  if (!bak.ok && bak.error) failUnreadable(bakPath, bak.error);
  if (!main.missing) quarantine(filePath);
  if (bak.ok) {
    fs.copyFileSync(bakPath, filePath);
    journal(filePath, 'restored-from-backup');
    return bak.value;
  }
  if (!bak.missing) quarantine(bakPath);
  if (!main.missing || !bak.missing) {
    const hint = bak.missing ? 'file broken, no backup' : 'file and backup broken, starting empty';
    journal(filePath, 'unreadable', { hint });
  }
  return null;
}
