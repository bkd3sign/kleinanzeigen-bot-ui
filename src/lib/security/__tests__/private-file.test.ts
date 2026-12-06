import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { writeFileAtomicSync, writePrivateFileSync } from '../private-file';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-file-'));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('writePrivateFileSync', () => {
  it('creates the file with mode 0600 and the given content', () => {
    const file = path.join(tmpDir, 'a.yaml');
    writePrivateFileSync(file, 'secret: 1\n');
    expect(fs.readFileSync(file, 'utf-8')).toBe('secret: 1\n');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('tightens a file that already existed with 0644', () => {
    const file = path.join(tmpDir, 'b.yaml');
    fs.writeFileSync(file, 'old\n');
    fs.chmodSync(file, 0o644);
    writePrivateFileSync(file, 'new\n');
    expect(fs.readFileSync(file, 'utf-8')).toBe('new\n');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('tolerates EPERM on chmod (file written, not owned)', () => {
    const file = path.join(tmpDir, 'c.yaml');
    const spy = vi.spyOn(fs, 'chmodSync').mockImplementation(() => {
      throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    });
    try {
      expect(() => writePrivateFileSync(file, 'x: 1\n')).not.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(file, 'utf-8')).toBe('x: 1\n');
  });

  it('still throws other chmod errors', () => {
    const file = path.join(tmpDir, 'd.yaml');
    const spy = vi.spyOn(fs, 'chmodSync').mockImplementation(() => {
      throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
    });
    try {
      expect(() => writePrivateFileSync(file, 'x: 1\n')).toThrow('no such file');
    } finally {
      spy.mockRestore();
    }
  });
});

describe('writePrivateFileSync atomicity', () => {
  it('leaves no temp file next to the target', () => {
    const file = path.join(tmpDir, 'e.yaml');
    writePrivateFileSync(file, 'one\n');
    writePrivateFileSync(file, 'two\n');
    expect(fs.readdirSync(tmpDir)).toEqual(['e.yaml']);
  });

  it('keeps the old content and removes the temp file when the swap fails', () => {
    const file = path.join(tmpDir, 'f.yaml');
    fs.writeFileSync(file, 'old\n');
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('disk gone'), { code: 'EIO' });
    });
    try {
      expect(() => writePrivateFileSync(file, 'new\n')).toThrow('disk gone');
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(file, 'utf-8')).toBe('old\n');
    expect(fs.readdirSync(tmpDir)).toEqual(['f.yaml']);
  });

  it('falls back to an in-place write when the directory does not allow new files', () => {
    const file = path.join(tmpDir, 'g.yaml');
    fs.writeFileSync(file, 'old\n');
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' });
    });
    try {
      writePrivateFileSync(file, 'new\n');
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(file, 'utf-8')).toBe('new\n');
  });
});

describe('writeFileAtomicSync', () => {
  it('writes the content', () => {
    const file = path.join(tmpDir, 'ad_1.yaml');
    writeFileAtomicSync(file, 'title: A\n');
    expect(fs.readFileSync(file, 'utf-8')).toBe('title: A\n');
    expect(fs.readdirSync(tmpDir)).toEqual(['ad_1.yaml']);
  });

  it('keeps the mode of an existing target', () => {
    const file = path.join(tmpDir, 'ad_2.yaml');
    fs.writeFileSync(file, 'old\n');
    fs.chmodSync(file, 0o640);
    writeFileAtomicSync(file, 'new\n');
    expect(fs.readFileSync(file, 'utf-8')).toBe('new\n');
    expect(fs.statSync(file).mode & 0o777).toBe(0o640);
  });

  it('writes through a symlink and keeps the link', () => {
    const real = path.join(tmpDir, 'real.yaml');
    const link = path.join(tmpDir, 'ad_link.yaml');
    fs.writeFileSync(real, 'old\n');
    fs.symlinkSync(real, link);
    writeFileAtomicSync(link, 'new\n');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(real, 'utf-8')).toBe('new\n');
    expect(fs.readdirSync(tmpDir).sort()).toEqual(['ad_link.yaml', 'real.yaml']);
  });

  it('creates the target of a dangling symlink and keeps the link', () => {
    const real = path.join(tmpDir, 'real.yaml');
    const link = path.join(tmpDir, 'ad_dangling.yaml');
    fs.symlinkSync('real.yaml', link);
    writeFileAtomicSync(link, 'new\n');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(real, 'utf-8')).toBe('new\n');
    expect(fs.readdirSync(tmpDir).sort()).toEqual(['ad_dangling.yaml', 'real.yaml']);
  });

  it.skipIf(process.getuid?.() === 0)('refuses to replace a read-only file when asked to and leaves no temp file', () => {
    const file = path.join(tmpDir, 'ad_ro.yaml');
    fs.writeFileSync(file, 'old\n');
    fs.chmodSync(file, 0o444);
    expect(() => writeFileAtomicSync(file, 'new\n', { refuseReadOnly: true })).toThrow(/EACCES/);
    expect(fs.readFileSync(file, 'utf-8')).toBe('old\n');
    expect(fs.readdirSync(tmpDir)).toEqual(['ad_ro.yaml']);
  });

  it.skipIf(process.getuid?.() === 0)('replaces a read-only file by default', () => {
    const file = path.join(tmpDir, 'ro_default.yaml');
    fs.writeFileSync(file, 'old\n');
    fs.chmodSync(file, 0o444);
    writeFileAtomicSync(file, 'new\n');
    expect(fs.readFileSync(file, 'utf-8')).toBe('new\n');
  });

  it.skipIf(process.getuid?.() === 0)('writePrivateFileSync replaces a read-only file and makes it 0600', () => {
    const file = path.join(tmpDir, 'ro_private.yaml');
    fs.writeFileSync(file, 'old\n');
    fs.chmodSync(file, 0o444);
    writePrivateFileSync(file, 'new\n');
    expect(fs.readFileSync(file, 'utf-8')).toBe('new\n');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('creates a new file with the default mode, not a private one', () => {
    const file = path.join(tmpDir, 'ad_3.yaml');
    writeFileAtomicSync(file, 'x\n');
    const mask = process.umask();
    expect(fs.statSync(file).mode & 0o777).toBe(0o666 & ~mask);
  });

  it('applies an explicit mode to a new file', () => {
    const file = path.join(tmpDir, 'ad_4.yaml');
    writeFileAtomicSync(file, 'x\n', { mode: 0o640 });
    expect(fs.statSync(file).mode & 0o777).toBe(0o640);
  });

  it('leaves the target unchanged and no temp file when the swap fails', () => {
    const file = path.join(tmpDir, 'ad_5.yaml');
    fs.writeFileSync(file, 'old\n');
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('disk gone'), { code: 'EIO' });
    });
    try {
      expect(() => writeFileAtomicSync(file, 'new\n')).toThrow('disk gone');
    } finally {
      spy.mockRestore();
    }
    expect(fs.readFileSync(file, 'utf-8')).toBe('old\n');
    expect(fs.readdirSync(tmpDir)).toEqual(['ad_5.yaml']);
  });

  it.skipIf(process.getuid?.() === 0)('falls back to an in-place write in a directory without write permission', () => {
    const file = path.join(tmpDir, 'ad_6.yaml');
    fs.writeFileSync(file, 'old\n');
    fs.chmodSync(file, 0o640);
    fs.chmodSync(tmpDir, 0o555);
    try {
      writeFileAtomicSync(file, 'new\n');
    } finally {
      fs.chmodSync(tmpDir, 0o755);
    }
    expect(fs.readFileSync(file, 'utf-8')).toBe('new\n');
    expect(fs.statSync(file).mode & 0o777).toBe(0o640);
    expect(fs.readdirSync(tmpDir)).toEqual(['ad_6.yaml']);
  });

  it('uses a temp name the bot ad glob never matches', () => {
    const names: string[] = [];
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from) => {
      names.push(path.basename(String(from)));
      throw Object.assign(new Error('stop'), { code: 'EIO' });
    });
    try {
      expect(() => writeFileAtomicSync(path.join(tmpDir, 'ad_7.yaml'), 'x\n')).toThrow('stop');
    } finally {
      spy.mockRestore();
    }
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^\..*\.tmp$/);
    expect(names[0]).not.toMatch(/^ad_.*\.(json|ya?ml)$/);
  });
});
