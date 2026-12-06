import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { isVncStackAvailable } from '../stack';

const origPath = process.env.PATH;
const dirs: string[] = [];

function pathWith(files: Record<string, number>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vnc-stack-'));
  dirs.push(dir);
  for (const [name, mode] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), '#!/bin/sh\n');
    fs.chmodSync(path.join(dir, name), mode);
  }
  return dir;
}

afterEach(() => {
  process.env.PATH = origPath;
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('isVncStackAvailable', () => {
  it('is true when an executable Xvnc is on PATH', () => {
    process.env.PATH = [pathWith({}), pathWith({ Xvnc: 0o755 })].join(path.delimiter);
    expect(isVncStackAvailable()).toBe(true);
  });

  // A desktop dev machine without the VNC stack: the forced-visible retry would crash with ENOENT.
  it('is false when Xvnc is missing', () => {
    process.env.PATH = pathWith({ chromium: 0o755 });
    expect(isVncStackAvailable()).toBe(false);
  });

  it('ignores a non-executable Xvnc file', () => {
    process.env.PATH = pathWith({ Xvnc: 0o644 });
    expect(isVncStackAvailable()).toBe(false);
  });
});
