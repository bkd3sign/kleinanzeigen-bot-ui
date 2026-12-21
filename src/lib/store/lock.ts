import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { ensureDir } from './file';

/** A lock whose heartbeat is older than this is taken over. */
export const LOCK_STALE_MS = 10_000;
const HEARTBEAT_MS = 2_000;
const POLL_MS = 15;
const ACQUIRE_TIMEOUT_MS = 30_000;

// Shared through globalThis: route bundles and the instrumentation bundle load this module separately,
// and one per-file queue must serialize all of them.
const g = globalThis as unknown as { __storeLockQueues?: Map<string, Promise<unknown>>; __storeLockChecks?: Map<string, boolean> };
const queues = (g.__storeLockQueues ??= new Map<string, Promise<unknown>>());
const checks = (g.__storeLockChecks ??= new Map<string, boolean>());

/**
 * Whether exclusive directory creation works on the filesystem holding `<root>/.data`: a second `mkdir` of the same
 * path must fail. Checked once per process and root; a filesystem that cannot be probed counts as reliable
 * (its write errors show up on their own). False means two processes could both hold a lock.
 */
export function lockReliable(root: string): boolean {
  const known = checks.get(root);
  if (known !== undefined) return known;
  const dir = path.join(root, '.data');
  const probe = path.join(dir, `.lock-probe-${process.pid}`);
  let reliable = true;
  try {
    ensureDir(probe);
    fs.rmSync(probe, { recursive: true, force: true });
    fs.mkdirSync(probe);
    try {
      fs.mkdirSync(probe);
      reliable = false;
    } catch (err) {
      reliable = (err as NodeJS.ErrnoException).code === 'EEXIST';
    }
  } catch {
    // not probeable: judged by the write errors
  } finally {
    fs.rmSync(probe, { recursive: true, force: true });
  }
  checks.set(root, reliable);
  return reliable;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * The lock is a directory `<file>.lock/` (created exclusively) holding an `owner` file: its content is the
 * holder's token, its mtime the heartbeat. Only the holder touches or removes it, except a stale takeover.
 */
function ownerFile(lockDir: string): string {
  return path.join(lockDir, 'owner');
}

function readOwner(lockDir: string): string | null {
  try {
    return fs.readFileSync(ownerFile(lockDir), 'utf-8');
  } catch {
    return null;
  }
}

/** Heartbeat age in ms; falls back to the directory while its owner file is not written yet. Null: gone. */
function lockAgeMs(lockDir: string): number | null {
  try {
    return Date.now() - fs.statSync(ownerFile(lockDir)).mtimeMs;
  } catch {
    try {
      return Date.now() - fs.statSync(lockDir).mtimeMs;
    } catch {
      return null;
    }
  }
}

/**
 * Remove a stale lock. Takeovers are serialized through an exclusive `<file>.lock.takeover` file (itself stale
 * after the same time); under it the owner token and age are read again, so a lock that was released and
 * re-acquired in between is never removed.
 */
function removeIfStale(lockDir: string, seenToken: string | null): void {
  const gate = `${lockDir}.takeover`;
  try {
    fs.writeFileSync(gate, String(process.pid), { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    try {
      if (Date.now() - fs.statSync(gate).mtimeMs > LOCK_STALE_MS) fs.rmSync(gate, { force: true });
    } catch {
      // released meanwhile
    }
    return;
  }
  try {
    const age = lockAgeMs(lockDir);
    if (age !== null && age > LOCK_STALE_MS && readOwner(lockDir) === seenToken) {
      fs.rmSync(lockDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(gate, { force: true });
  }
}

async function acquire(lockDir: string, token: string): Promise<void> {
  ensureDir(lockDir);
  const deadline = Date.now() + ACQUIRE_TIMEOUT_MS;
  for (;;) {
    try {
      fs.mkdirSync(lockDir, { mode: 0o700 });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const age = lockAgeMs(lockDir);
      if (age !== null && age > LOCK_STALE_MS) {
        removeIfStale(lockDir, readOwner(lockDir));
      } else if (Date.now() > deadline) {
        throw new Error(`Could not lock ${path.basename(lockDir)} within ${ACQUIRE_TIMEOUT_MS / 1000} s`);
      }
      await sleep(POLL_MS);
      continue;
    }
    try {
      fs.writeFileSync(ownerFile(lockDir), token, { mode: 0o600 });
      return;
    } catch (err) {
      fs.rmSync(lockDir, { recursive: true, force: true });
      throw err;
    }
  }
}

async function withProcessLock<R>(file: string, fn: () => R | Promise<R>): Promise<R> {
  const lockDir = `${file}.lock`;
  const token = `${process.pid}:${crypto.randomUUID()}`;
  await acquire(lockDir, token);
  const beat = setInterval(() => {
    if (readOwner(lockDir) !== token) return; // taken over: never touch another holder's lock
    try {
      const now = new Date();
      fs.utimesSync(ownerFile(lockDir), now, now);
    } catch {
      // released meanwhile
    }
  }, HEARTBEAT_MS);
  beat.unref();
  try {
    return await fn();
  } finally {
    clearInterval(beat);
    if (readOwner(lockDir) === token) fs.rmSync(lockDir, { recursive: true, force: true });
  }
}

/**
 * Run `fn` as the only writer of `file`: first in this process (queue per file, other files run in parallel),
 * then across processes (lock directory `<file>.lock/` with a heartbeat).
 */
export function withFileLock<R>(file: string, fn: () => R | Promise<R>): Promise<R> {
  const previous = queues.get(file) ?? Promise.resolve();
  const run = previous.then(() => withProcessLock(file, fn));
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  queues.set(file, tail);
  void tail.then(() => {
    if (queues.get(file) === tail) queues.delete(file);
  });
  return run;
}
