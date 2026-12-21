// @vitest-environment node
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataset } from '../dataset';
import type { ReputationCurrent, ReputationValues } from '../history-datasets';
import { migrateAll } from '../migrate';
import { REGISTRY } from '../registry';

let root: string;
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const journalOf = (ws: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', 'migration.json'), 'utf-8')).datasets as Record<string, { status: string; count: number; reason?: string }>;
const run = (ws: string) => migrateAll({ botDir: root, workspaces: [ws], entries: REGISTRY.filter(e => e.name === 'reputation'), settings: [] });
const entriesOf = (ws: string) => {
  const ds = dataset<ReputationCurrent, ReputationValues>('reputation', ws);
  return ds.months().flatMap(m => ds.entriesOf(m));
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'history-migrate-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('migration of the reputation history, %s', (_layout, workspaceOf) => {
  let ws: string;
  const legacyFile = () => path.join(ws, '.reputation-history.json');
  const writeHistory = (doc: unknown) => fs.writeFileSync(legacyFile(), typeof doc === 'string' ? doc : JSON.stringify(doc));
  const writeProfile = (profile: Record<string, unknown>) => {
    fs.mkdirSync(path.join(ws, '.temp'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.temp', 'ka-profile.json'), JSON.stringify(profile));
  };
  beforeEach(() => {
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
  });

  it('moves every day one to one, leaves the legacy file byte-identical, and a second run changes nothing', async () => {
    writeHistory([
      { date: '2026-12-14', ratingCount: 10, averageRating: 4.8, followers: 3 },
      { date: '2026-12-15', ratingCount: 11, followers: 3 },
      { date: '2026-12-16', ratingCount: 12, averageRating: 4.9, followers: 4 },
    ]);
    const before = sha(legacyFile());
    const report = await run(ws);
    expect(report.failed).toBe(0);
    expect(journalOf(ws).reputation).toMatchObject({ status: 'done', count: 3 });
    expect(entriesOf(ws)).toEqual([
      { at: '2026-12-14', value: { ratingCount: 10, averageRating: 4.8, followers: 3 } },
      { at: '2026-12-15', value: { ratingCount: 11, followers: 3 } },
      { at: '2026-12-16', value: { ratingCount: 12, averageRating: 4.9, followers: 4 } },
    ]);
    expect(dataset('reputation', ws).read()).toEqual({ at: '2026-12-16', ratingCount: 12, averageRating: 4.9, followers: 4 });
    expect(sha(legacyFile())).toBe(before);
    const stored = fs.readFileSync(path.join(ws, '.data', 'reputation', '2026-12.json'), 'utf-8');
    await run(ws);
    expect(fs.readFileSync(path.join(ws, '.data', 'reputation', '2026-12.json'), 'utf-8')).toBe(stored);
  });

  it('the cached profile adds the first entry for its day when the history lacks it, without identity fields', async () => {
    writeHistory([{ date: '2026-12-10', ratingCount: 5 }]);
    writeProfile({ fetchedAt: '2026-12-16T09:00:00.000Z', memberSince: '01.01.2014', ratingCount: 6, averageRating: 4.7, followers: 2, totalAds: 30, onlineAds: 4, replySpeed: '1h', badges: [{ name: 'rating', level: 2 }] });
    await run(ws);
    expect(journalOf(ws).reputation).toMatchObject({ status: 'done', count: 2 });
    const entries = entriesOf(ws);
    expect(entries.map(e => e.at)).toEqual(['2026-12-10', '2026-12-16']);
    expect(entries[1].value).toEqual({ ratingCount: 6, averageRating: 4.7, followers: 2, totalAds: 30, onlineAds: 4, replySpeed: '1h', badges: [{ name: 'rating', level: 2 }] });
    expect(JSON.stringify(fs.readdirSync(path.join(ws, '.data', 'reputation')).map(f => fs.readFileSync(path.join(ws, '.data', 'reputation', f), 'utf-8')))).not.toContain('2014');
  });

  it('the profile alone makes the first entry; the history of the day wins when both exist', async () => {
    writeProfile({ fetchedAt: '2026-12-16T09:00:00.000Z', ratingCount: 6, followers: 2 });
    await run(ws);
    expect(entriesOf(ws)).toEqual([{ at: '2026-12-16', value: { ratingCount: 6, followers: 2 } }]);
    fs.rmSync(path.join(ws, '.data'), { recursive: true, force: true });
    writeHistory([{ date: '2026-12-16', ratingCount: 7 }]);
    await run(ws);
    expect(entriesOf(ws)).toEqual([{ at: '2026-12-16', value: { ratingCount: 7 } }]);
  });

  it('drops days that are not dates and entries without a figure', async () => {
    writeHistory([{ date: 'gestern', ratingCount: 1 }, { date: '2026-12-15' }, { date: '2026-12-16', ratingCount: 3, followers: 'viele' }]);
    await run(ws);
    expect(entriesOf(ws)).toEqual([{ at: '2026-12-16', value: { ratingCount: 3 } }]);
    expect(journalOf(ws).reputation).toMatchObject({ status: 'done', count: 1 });
  });

  it('a broken file is copied to .data/broken, the history starts empty, the journal says failed', async () => {
    writeHistory('{ not json');
    await run(ws);
    expect(journalOf(ws).reputation).toMatchObject({ status: 'failed' });
    expect(fs.readdirSync(path.join(ws, '.data', 'broken')).some(f => f.startsWith('reputation-'))).toBe(true);
    expect(fs.readFileSync(legacyFile(), 'utf-8')).toBe('{ not json');
    expect(entriesOf(ws)).toEqual([]);
  });

  it('both exist: the dataset wins and the legacy file stays', async () => {
    writeHistory([{ date: '2026-12-10', ratingCount: 5 }]);
    await dataset('reputation', ws).write({ at: '2026-12-16T08:00:00.000Z', ratingCount: 99 });
    const before = sha(legacyFile());
    await run(ws);
    expect(journalOf(ws).reputation).toMatchObject({ status: 'skipped', reason: 'Ziel vorhanden' });
    expect(dataset('reputation', ws).read()).toMatchObject({ ratingCount: 99 });
    expect(sha(legacyFile())).toBe(before);
  });

  it('no legacy source: nothing is created', async () => {
    await run(ws);
    expect(journalOf(ws).reputation).toMatchObject({ status: 'skipped', reason: 'keine Quelldatei' });
    expect(fs.existsSync(path.join(ws, '.data', 'reputation'))).toBe(false);
  });
});
