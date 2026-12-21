import fs from 'fs';
import path from 'path';
import type { StoreHealth, StoreIssue } from '@/types/storage';
import { lockReliable } from './lock';
import { allWorkspaces } from '@/lib/push/workspaces';
import { botDir } from './file';
import { failedMigrations } from './migrate';

/** Journal lines older than this tail are not read; a file that grew that large has newer lines at its end anyway. */
const TAIL_BYTES = 256 * 1024;

const JOURNAL_KINDS: Record<string, StoreIssue['kind']> = {
  unreadable: 'unreadable',
  'write-failed': 'write-failed',
  'read-failed': 'read-failed',
};

function readTail(file: string): string[] {
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return [];
  }
  try {
    const { size } = fs.fstatSync(fd);
    const start = Math.max(0, size - TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf-8').split('\n');
    if (start > 0) lines.shift(); // starts mid-line
    return lines.filter(Boolean);
  } finally {
    fs.closeSync(fd);
  }
}

/** Whether the first byte of a file can be read now. */
function readsAgain(file: string): boolean {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      fs.readSync(fd, Buffer.alloc(1), 0, 1, 0);
    } finally {
      fs.closeSync(fd);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Journal events that still hold: a failed write or an unreadable file counts until the file was written again
 * (its modification time is newer than the event). Only the newest event per kind and dataset is kept.
 */
function journalIssues(root: string): StoreIssue[] {
  const data = path.join(root, '.data');
  const latest = new Map<string, StoreIssue>();
  for (const line of readTail(path.join(data, 'journal.jsonl'))) {
    let e: { at?: unknown; event?: unknown; path?: unknown; code?: unknown; hint?: unknown; dataset?: unknown };
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof e.at !== 'string' || typeof e.event !== 'string' || typeof e.path !== 'string') continue;
    const kind = JOURNAL_KINDS[e.event];
    if (!kind) continue;
    let mtime = 0;
    try {
      mtime = fs.statSync(path.join(data, e.path)).mtimeMs;
    } catch {
      // the file does not exist: nothing wrote it since
    }
    if (mtime > Date.parse(e.at)) continue;
    // A file that cannot be read keeps its time: the event holds until the file reads again.
    if (kind === 'read-failed') {
      if (readsAgain(path.join(data, e.path))) continue;
    }
    const detail = kind === 'unreadable' ? (typeof e.hint === 'string' ? e.hint : null) : typeof e.code === 'string' ? e.code : null;
    // `ad-stats/2026-12.json` and `ad-stats.json` both belong to the dataset `ad-stats`.
    const name = typeof e.dataset === 'string' ? e.dataset : e.path.split(/[\\/]/)[0].replace(/\.json$/, '');
    const issue: StoreIssue = { kind, name, at: e.at, detail };
    const key = `${kind}|${issue.name}`;
    const known = latest.get(key);
    if (!known || known.at < issue.at) latest.set(key, issue);
  }
  return [...latest.values()];
}

/**
 * Store problems of the given workspaces for the "Über" hint and the health route: datasets whose migration failed,
 * unreadable files, failed writes, and whether directory locks work on the installation's filesystem.
 * Names and codes only, never content or paths.
 */
export function storeHealth(workspaces: string[], botRoot: string): StoreHealth {
  const issues: StoreIssue[] = [];
  for (const ws of new Set(workspaces)) {
    for (const f of failedMigrations(ws)) issues.push({ kind: 'migration-failed', name: f.name, at: f.at, detail: f.reason });
    issues.push(...journalIssues(ws));
  }

  return { issues, lockUnreliable: !lockReliable(botRoot) };
}

/** What one signed-in user may see: an admin the whole installation, everyone else only their own workspace. */
export function storeHealthFor(user: { role: string; workspace: string }): StoreHealth {
  const root = botDir();
  return storeHealth(user.role === 'admin' ? allWorkspaces() : [user.workspace], root);
}
