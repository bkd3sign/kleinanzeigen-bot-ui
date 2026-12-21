// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLegacyStats } from '../ad-stats-dataset';
import { readLegacyText } from '../legacy-read';
import { shippingReviewLegacy } from '../legacy-settings';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-legacy-read-'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const journalLines = (ws: string) =>
  fs.readFileSync(path.join(ws, '.data', 'journal.jsonl'), 'utf-8').trim().split('\n').map((l) => JSON.parse(l) as { event: string; kind: string });

describe.each([
  ['single user', (r: string) => r],
  ['multi user', (r: string) => path.join(r, 'users', 'anna')],
])('legacy files, %s', (_layout, workspaceOf) => {
  let ws: string;
  let foreign: string;
  beforeEach(() => {
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
    foreign = path.join(root, 'users', 'ben', 'secret.json');
    fs.mkdirSync(path.dirname(foreign), { recursive: true });
    fs.writeFileSync(foreign, JSON.stringify({ ids: [1, 2, 3], ads: {} }));
  });

  it('reads a regular file and answers null for a missing one', () => {
    fs.writeFileSync(path.join(ws, '.a.json'), '{"x":1}');
    expect(readLegacyText(ws, '.a.json')).toBe('{"x":1}');
    expect(readLegacyText(ws, '.missing.json')).toBeNull();
    expect(readLegacyText(ws, '.temp/missing.json')).toBeNull();
  });

  it('a symlink to a file of another workspace is not read and is journaled once', () => {
    fs.symlinkSync(foreign, path.join(ws, '.a.json'));
    expect(readLegacyText(ws, '.a.json')).toBeNull();
    expect(readLegacyText(ws, '.a.json')).toBeNull();
    const events = journalLines(ws).filter((l) => l.event === 'legacy-skipped-symlink');
    expect(events).toEqual([expect.objectContaining({ kind: 'symlink' })]);
  });

  it('a dangling symlink and a folder are skipped as well', () => {
    fs.symlinkSync(path.join(root, 'nowhere'), path.join(ws, '.a.json'));
    fs.mkdirSync(path.join(ws, '.b.json'));
    expect(readLegacyText(ws, '.a.json')).toBeNull();
    expect(readLegacyText(ws, '.b.json')).toBeNull();
    expect(journalLines(ws).map((l) => l.kind).sort()).toEqual(['not-a-file', 'symlink']);
  });

  it('the settings and stats readers do not follow a symlink', () => {
    fs.symlinkSync(foreign, path.join(ws, '.shipping-review.json'));
    fs.symlinkSync(foreign, path.join(ws, '.ad-stats.json'));
    expect(shippingReviewLegacy.read?.(ws)).toBeNull();
    expect(readLegacyStats(ws)).toBeNull();
  });
});
