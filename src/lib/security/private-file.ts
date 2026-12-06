import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

interface AtomicWriteOptions {
  /** Mode for the written file. Without it an existing target keeps its mode and a new file gets the default (0o666 masked by the umask). */
  mode?: number;
  /** Throw EACCES instead of replacing an existing file the process cannot write (default false). */
  refuseReadOnly?: boolean;
}

function applyMode(filePath: string, mode: number): void {
  try {
    fs.chmodSync(filePath, mode);
  } catch (err: unknown) {
    // Writable but not owned (e.g. files created under another UID): the write succeeded already
    if ((err as NodeJS.ErrnoException).code !== 'EPERM') throw err;
  }
}

function writeInPlace(filePath: string, content: string, mode: number | undefined): void {
  fs.writeFileSync(filePath, content, { encoding: 'utf-8', mode });
  if (mode !== undefined) applyMode(filePath, mode);
}

function writeDurable(filePath: string, content: string, mode: number | undefined): void {
  fs.writeFileSync(filePath, content, { encoding: 'utf-8', flag: 'wx', mode });
}

function syncFile(filePath: string): void {
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Keep the owner of the replaced file; where only the group can be kept (unprivileged), keep that. Errors are ignored. */
function keepOwner(tmpPath: string, existing: fs.Stats): void {
  try {
    fs.chownSync(tmpPath, existing.uid, existing.gid);
  } catch {
    try {
      fs.chownSync(tmpPath, -1, existing.gid);
    } catch {
      // Ownership can only be kept by a privileged process; the content swap still works
    }
  }
}

/** A symlinked target stays a link: the file it points to (also a not yet existing one) gets the new content. */
function resolveTarget(filePath: string): string {
  try {
    if (!fs.lstatSync(filePath).isSymbolicLink()) return filePath;
  } catch {
    return filePath;
  }
  try {
    return fs.realpathSync(filePath);
  } catch {
    return path.resolve(path.dirname(filePath), fs.readlinkSync(filePath));
  }
}

/**
 * Write a file atomically: the content goes to a temp file in the same directory (dot-prefixed, `.tmp` suffix, so no glob for data files
 * matches it) and replaces the target by rename, so a crash or a concurrent reader never sees a truncated file. An existing target keeps
 * its owner and, unless `options.mode` is given, its mode; a symlink target is followed. Where the directory does not allow new files,
 * the file is written in place.
 */
export function writeFileAtomicSync(filePath: string, content: string, options: AtomicWriteOptions = {}): void {
  const target = resolveTarget(filePath);
  const suffix = `${process.pid}.${Date.now().toString(36)}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = path.join(path.dirname(target), `.${path.basename(target)}.${suffix}.tmp`);
  let existing: fs.Stats | undefined;
  try {
    existing = fs.statSync(target);
  } catch {
    existing = undefined;
  }
  // Ad files must not be replaced behind a read-only mode (the replacement would bypass it): EACCES propagates before any temp file exists
  if (existing && options.refuseReadOnly) fs.accessSync(target, fs.constants.W_OK);
  const mode = options.mode ?? (existing ? existing.mode & 0o777 : undefined);
  // A temp this call did not create (EEXIST from the exclusive open) is never removed
  let created = true;
  try {
    try {
      writeDurable(tmpPath, content, mode);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') created = false;
      throw err;
    }
    syncFile(tmpPath);
    if (mode !== undefined) applyMode(tmpPath, mode);
    if (existing) keepOwner(tmpPath, existing);
    fs.renameSync(tmpPath, target);
  } catch (err: unknown) {
    if (created) fs.rmSync(tmpPath, { force: true });
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EACCES' || code === 'EPERM') {
      writeInPlace(target, content, mode);
      return;
    }
    throw err;
  }
}

/** Write a file readable by the owner only, atomically (see writeFileAtomicSync). */
export function writePrivateFileSync(filePath: string, content: string): void {
  writeFileAtomicSync(filePath, content, { mode: 0o600 });
}
