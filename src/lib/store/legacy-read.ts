import fs from 'fs';
import path from 'path';
import { journal } from './file';

const reported = new Set<string>();

/**
 * Bytes of a legacy file below `root`, or null when it is missing or must not be imported: a symlink or anything
 * but a regular file could point at another workspace or a host file. Skipped ones are journaled once per process.
 */
export function readLegacyBytes(root: string, rel: string): Buffer | null {
  const file = path.join(root, rel);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return null;
    throw err;
  }
  if (!stat.isFile()) {
    if (!reported.has(file)) {
      reported.add(file);
      journal(path.join(root, '.data', rel), 'legacy-skipped-symlink', { kind: stat.isSymbolicLink() ? 'symlink' : 'not-a-file' });
    }
    return null;
  }
  return fs.readFileSync(file);
}

/** Text of a legacy file; see `readLegacyBytes` for what is skipped. */
export function readLegacyText(root: string, rel: string): string | null {
  return readLegacyBytes(root, rel)?.toString('utf-8') ?? null;
}
