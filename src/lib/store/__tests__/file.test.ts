// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readJson, removeLeftoverTmp, writeAtomic } from '../file';
import { withFileLock } from '../lock';

const schema = z.object({ n: z.number() });
let dir: string;
let dataDir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-file-'));
  dataDir = path.join(dir, '.data');
  file = path.join(dataDir, 'x.json');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('writeAtomic', () => {
  it('leaves the old file intact when killed before rename', () => {
    writeAtomic(file, '{"n":1}');
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('killed');
    });
    expect(() => writeAtomic(file, '{"n":2}')).toThrow('killed');
    vi.restoreAllMocks();
    expect(readJson(file, schema)).toEqual({ n: 1 });
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('a crash right after the rename leaves the new file in place, the old one as .bak and no temp file', () => {
    writeAtomic(file, '{"n":1}');
    const realRename = fs.renameSync.bind(fs);
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      realRename(from, to);
      throw new Error('killed');
    });
    expect(() => writeAtomic(file, '{"n":2}')).toThrow('killed');
    vi.restoreAllMocks();
    expect(readJson(file, schema)).toEqual({ n: 2 });
    expect(fs.readFileSync(`${file}.bak`, 'utf-8')).toBe('{"n":1}');
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
  });

  it('keeps the previous version as .bak and applies the mode', () => {
    writeAtomic(file, '{"n":1}', 0o600);
    writeAtomic(file, '{"n":2}', 0o600);
    expect(fs.readFileSync(`${file}.bak`, 'utf-8')).toBe('{"n":1}');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('without a mode, files are private and the data folder is owner-only', () => {
    writeAtomic(file, '{"n":1}');
    writeAtomic(file, '{"n":2}');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(`${file}.bak`).mode & 0o777).toBe(0o600);
    expect(fs.statSync(dataDir).mode & 0o777).toBe(0o700);
  });

  it('a file an older release left world-readable stays readable and writable', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, '{"n":1}', { mode: 0o644 });
    expect(readJson(file, schema)).toEqual({ n: 1 });
    writeAtomic(file, '{"n":2}');
    expect(readJson(file, schema)).toEqual({ n: 2 });
  });

  it('the journal is private and the lock directory is owner-only while held', async () => {
    const lockFile = path.join(dataDir, 'locked.json');
    await withFileLock(lockFile, () => {
      expect(fs.statSync(`${lockFile}.lock`).mode & 0o777).toBe(0o700);
      expect(fs.statSync(path.join(`${lockFile}.lock`, 'owner')).mode & 0o777).toBe(0o600);
    });
    fs.writeFileSync(file, 'nope');
    fs.writeFileSync(`${file}.bak`, 'nope');
    readJson(file, schema);
    expect(fs.statSync(path.join(dataDir, 'journal.jsonl')).mode & 0o777).toBe(0o600);
  });
});

describe('readJson', () => {
  it('restores from .bak and moves the broken file to .data/broken/', () => {
    writeAtomic(file, '{"n":1}');
    writeAtomic(file, '{"n":2}');
    fs.writeFileSync(file, '{broken');
    expect(readJson(file, schema)).toEqual({ n: 1 });
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual({ n: 1 });
    const broken = fs.readdirSync(path.join(dataDir, 'broken'));
    expect(broken).toHaveLength(1);
    expect(broken[0]).toMatch(/^x\.json\./);
  });

  it('both broken → null + journal hint', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, 'nope');
    fs.writeFileSync(`${file}.bak`, '{"n":"wrong type"}');
    expect(readJson(file, schema)).toBeNull();
    expect(fs.readdirSync(path.join(dataDir, 'broken'))).toHaveLength(2);
    const journal = fs.readFileSync(path.join(dataDir, 'journal.jsonl'), 'utf-8');
    expect(journal).toContain('"event":"unreadable"');
    expect(journal).toContain('x.json');
  });

  it('broken file without backup → distinct hint', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, 'nope');
    expect(readJson(file, schema)).toBeNull();
    expect(fs.readFileSync(path.join(dataDir, 'journal.jsonl'), 'utf-8')).toContain('file broken, no backup');
  });

  it('a failing quarantine rename leaves the file in place and journals it', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(file, 'nope');
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('EXDEV');
    });
    expect(readJson(file, schema)).toBeNull();
    vi.mocked(fs.renameSync).mockRestore();
    expect(fs.readFileSync(file, 'utf-8')).toBe('nope');
    expect(fs.readFileSync(path.join(dataDir, 'journal.jsonl'), 'utf-8')).toContain('quarantine-failed');
  });

  it('returns null for a missing file without a journal entry', () => {
    expect(readJson(file, schema)).toBeNull();
    expect(fs.existsSync(path.join(dataDir, 'journal.jsonl'))).toBe(false);
  });
});

describe('removeLeftoverTmp', () => {
  it('leftover .tmp removed at start', () => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, 'half');
    fs.writeFileSync(file, '{"n":1}');
    const old = new Date(Date.now() - 120_000);
    fs.utimesSync(`${file}.tmp`, old, old);
    fs.writeFileSync(path.join(dataDir, 'live.json.tmp'), 'in flight');
    removeLeftoverTmp(dataDir);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'live.json.tmp'))).toBe(true);
    expect(fs.existsSync(file)).toBe(true);
  });
});
