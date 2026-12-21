import { protectionOn } from '@/lib/publish-throttle/__tests__/protection';
import { readQueue } from '@/lib/publish-throttle/store';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { carLeaf, goodsLeaf, requiredAttributesOf } from '@/lib/publish-throttle/__tests__/leaf-categories';
import { seedAdStats } from '@/lib/store/__tests__/seed';

const startJob = vi.fn((..._args: unknown[]) => ({ job_id: 'job-1' }));
const recordSkippedJob = vi.fn((..._args: unknown[]) => ({ job_id: 'skipped-1' }));
const syncLiveStatus = vi.fn(async (_ws: string) => ({ status: 'skipped', reason: 'fresh' }));
let botDir: string;

const CARS = carLeaf().category;
const GOODS = goodsLeaf().category;

async function loadScheduler() {
  vi.resetModules();
  process.env.BOT_DIR = botDir;
  vi.doMock('@/lib/bot/runner', () => ({ BOT_DIR: botDir }));
  vi.doMock('@/lib/bot/jobs', () => ({ startJob, recordSkippedJob, jobs: new Map() }));
  vi.doMock('@/lib/stats/live-sync', () => ({ syncLiveStatus }));
  return import('../scheduler');
}

function writeAd(name: string, fields: Record<string, unknown> = {}): string {
  fs.mkdirSync(path.join(botDir, 'ads'), { recursive: true });
  const category = typeof fields.category === 'string' ? fields.category : GOODS;
  fs.writeFileSync(path.join(botDir, 'ads', `ad_${name}.yaml`), yaml.dump({ title: name, special_attributes: requiredAttributesOf(category), ...fields, category }));
  return `ads/ad_${name}.yaml`;
}

function writeSchedule(max_ads?: unknown, command = 'publish --ads=new'): void {
  fs.writeFileSync(path.join(botDir, 'schedules.yaml'), yaml.dump({ schedules: [
    { id: 'custom-cap', name: 'cap', command, cron: '0 6 * * *', enabled: true, created_by: 'system', ...(max_ads === undefined ? {} : { max_ads }) },
  ] }));
}

const startedOptions = (): { files?: string[]; log?: string[] } => (startJob.mock.calls[0]?.[5] ?? {}) as { files?: string[]; log?: string[] };
const queuedFiles = (): string[] => readQueue(botDir).entries.map((e) => e.file);

beforeEach(() => {
  botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-max-'));
  protectionOn(botDir, { enabled: false });
  startJob.mockClear();
  recordSkippedJob.mockClear();
});

afterEach(() => {
  delete process.env.BOT_DIR;
  fs.rmSync(botDir, { recursive: true, force: true });
});

describe('scheduled publish with max_ads', () => {
  it('takes the first N ads by file path and says what stays for the next run', async () => {
    writeAd('z'); const m = writeAd('m'); const a = writeAd('a'); writeAd('k');
    writeSchedule(2);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    expect(startedOptions().files).toEqual([a, 'ads/ad_k.yaml']);
    expect(startedOptions().log).toContain('[Plan] Höchstens 2 je Lauf – 2 weitere bleiben für den nächsten Lauf liegen');
    expect(m).toBe('ads/ad_m.yaml');
  });

  it('takes the first N of the path-sorted list across nested folders, like the bot\'s sorted(ad_files.items()) over path strings', async () => {
    // Created in a different order than the sort; „a-b/“ sorts before „a/“ as strings („-“ 0x2d < „/“ 0x2f), unlike a per-folder order.
    const nested = ['ads/sub/ad_b.yaml', 'ads/ad_c.yaml', 'ads/a/ad_x.yaml', 'ads/a-b/ad_y.yaml'];
    for (const file of nested) {
      fs.mkdirSync(path.dirname(path.join(botDir, file)), { recursive: true });
      fs.writeFileSync(path.join(botDir, file), yaml.dump({ title: file, special_attributes: requiredAttributesOf(GOODS), category: GOODS }));
    }
    writeSchedule(3);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    expect(startedOptions().files).toEqual(['ads/a-b/ad_y.yaml', 'ads/a/ad_x.yaml', 'ads/ad_c.yaml']);
  });

  it('uses the singular for one ad left over', async () => {
    writeAd('a'); writeAd('b');
    writeSchedule(1);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    expect(startedOptions().log).toContain('[Plan] Höchstens 1 je Lauf – 1 weitere bleibt für den nächsten Lauf liegen');
  });

  it.each([undefined, 5])('does not cut or log when nothing exceeds the cap (%s)', async (cap) => {
    writeAd('a'); writeAd('b');
    writeSchedule(cap);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(startedOptions().log ?? []).toEqual([]);
    expect(startedOptions().files).toEqual(['ads/ad_a.yaml', 'ads/ad_b.yaml']);
  });

  it('ignores a stored cap that is not a whole number >= 1', async () => {
    writeAd('a'); writeAd('b');
    writeSchedule(0);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    expect(startedOptions().files).toEqual(['ads/ad_a.yaml', 'ads/ad_b.yaml']);
    expect(startedOptions().log ?? []).toEqual([]);
  });

  it('skips paid ads first, so N publishable ads are taken', async () => {
    writeAd('a-porsche', { category: CARS, price: 35_000 });
    const b = writeAd('b'); const c = writeAd('c'); writeAd('d');
    writeSchedule(2);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    expect(startedOptions().files).toEqual([b, c]);
    expect(startedOptions().log).toEqual([
      expect.stringMatching(/^\[Gebühren\] 1 Anzeige übersprungen/),
      '[Plan] Höchstens 2 je Lauf – 1 weitere bleibt für den nächsten Lauf liegen',
    ]);
  });

  it('skips full-quota goods first, so the cap counts the ads that can run', async () => {
    writeAd('a');
    const car1 = writeAd('b-car', { category: CARS }); const car2 = writeAd('c-car', { category: CARS }); writeAd('d-car', { category: CARS });
    const quota = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 100, liveAds: 100 }], fetched_at: new Date().toISOString() };
    seedAdStats(botDir, { last_updated: quota.fetched_at, ads: {}, quota });
    writeSchedule(2);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    expect(startedOptions().files).toEqual([car1, car2]);
  });

  it('counts ads already waiting in the queue toward N and never queues the ones beyond N', async () => {
    protectionOn(botDir);
    writeAd('a'); writeAd('b'); writeAd('c');
    writeSchedule(2);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    await triggerSchedule('custom-cap');
    const handled = [...queuedFiles(), ...((startJob.mock.calls.map((c) => (c[5] as { files?: string[] }).files ?? [])).flat())];
    expect(new Set(handled)).toEqual(new Set(['ads/ad_a.yaml', 'ads/ad_b.yaml']));
    expect(queuedFiles()).not.toContain('ads/ad_c.yaml');
  });

  it('with the protection on, broken ads take no slot but stay in the run so the log names them', async () => {
    protectionOn(botDir);
    const broken = writeAd('a-broken', { category: '9999999', special_attributes: {} });
    const b = writeAd('b'); writeAd('c');
    writeSchedule(1);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    const handled = [...queuedFiles(), ...startJob.mock.calls.map((c) => (c[5] as { files?: string[] }).files ?? []).flat()];
    expect(handled).toContain(b);
    expect(handled).not.toContain(broken);
    expect(handled).not.toContain('ads/ad_c.yaml');
    expect(JSON.stringify([startJob.mock.calls, recordSkippedJob.mock.calls])).toMatch(/nicht eingereiht/);
  });

  it('never caps a schedule that is not a publish', async () => {
    writeAd('a'); writeAd('b');
    writeSchedule(1, 'update --ads=all');
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('custom-cap');
    expect(startJob).toHaveBeenCalledWith('update --ads=all', botDir, 'system', 'custom-cap');
  });
});

/** An ad file inside one workspace root (single-user: BOT_DIR, multi-user: users/<id>). */
function writeAdIn(root: string, name: string, fields: Record<string, unknown> = {}): string {
  fs.mkdirSync(path.join(root, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(root, 'ads', `ad_${name}.yaml`), yaml.dump({ title: name, special_attributes: requiredAttributesOf(GOODS), ...fields, category: GOODS }));
  return `ads/ad_${name}.yaml`;
}

describe('max_ads in single-user mode', () => {
  it('caps a system schedule (publish-due) in BOT_DIR and logs the cut', async () => {
    const old = { id: 1, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 };
    const a = writeAdIn(botDir, 'a', { ...old, id: 1 }); const b = writeAdIn(botDir, 'b', { ...old, id: 2 }); writeAdIn(botDir, 'c', { ...old, id: 3 });
    fs.writeFileSync(path.join(botDir, 'users.yaml'), 'users:\n  - id: u1\n    email: u1@x.de\n    role: owner\ninvites: []\n');
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), yaml.dump({ schedules: [
      { id: 'publish-due', name: 'd', command: 'publish --ads=due', cron: '0 6 * * *', enabled: true, created_by: 'system', max_ads: 2 },
    ] }));
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-due', 'u1');
    expect(startJob.mock.calls[0][1]).toBe(botDir);
    expect(startedOptions().files).toEqual([a, b]);
    expect(startedOptions().log).toContain('[Plan] Höchstens 2 je Lauf – 1 weitere bleibt für den nächsten Lauf liegen');
  });
});

describe('max_ads in multi-user mode', () => {
  it('caps each user\'s schedule inside that user\'s own workspace only', async () => {
    fs.writeFileSync(path.join(botDir, 'users.yaml'), 'users:\n  - id: u1\n    email: u1@x.de\n    role: owner\n  - id: u2\n    email: u2@x.de\n    role: user\ninvites: []\n');
    const ws1 = path.join(botDir, 'users', 'u1');
    const ws2 = path.join(botDir, 'users', 'u2');
    const a1 = writeAdIn(ws1, 'a'); writeAdIn(ws1, 'b'); writeAdIn(ws1, 'c');
    const a2 = writeAdIn(ws2, 'a'); const b2 = writeAdIn(ws2, 'b');
    // The root workspace holds an ad too; neither user's run may touch it.
    writeAdIn(botDir, 'root-ad');
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), yaml.dump({ schedules: [
      { id: 'custom-1', name: 'u1', command: 'publish --ads=new', cron: '0 6 * * *', enabled: true, created_by: 'u1', max_ads: 1 },
      { id: 'demo-2', name: 'u2', command: 'publish --ads=new', cron: '0 6 * * *', enabled: true, created_by: 'u2', max_ads: 2 },
    ] }));
    const { triggerSchedule } = await loadScheduler();

    await triggerSchedule('custom-1');
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(startJob.mock.calls[0][1]).toBe(ws1);
    expect(startJob.mock.calls[0][2]).toBe('u1');
    expect(startedOptions().files).toEqual([a1]);
    expect(startedOptions().log).toContain('[Plan] Höchstens 1 je Lauf – 2 weitere bleiben für den nächsten Lauf liegen');

    startJob.mockClear();
    await triggerSchedule('demo-2');
    expect(startJob.mock.calls[0][1]).toBe(ws2);
    expect(startJob.mock.calls[0][2]).toBe('u2');
    expect(startedOptions().files).toEqual([a2, b2]);
    // Two ads, cap two: nothing is cut, so no log line for this user.
    expect(startedOptions().log ?? []).toEqual([]);

    // Nothing was queued anywhere: the cut ads stay local, the other workspaces are untouched.
    for (const ws of [botDir, ws1, ws2]) expect(readQueue(ws).entries).toEqual([]);
  });
});

describe('updateSchedule and max_ads', () => {
  it('stores a cap, clears it with null and drops it when the command is no publish', async () => {
    writeSchedule();
    const { updateSchedule, loadSchedules } = await loadScheduler();
    expect(updateSchedule('custom-cap', { max_ads: 3 })?.max_ads).toBe(3);
    expect(loadSchedules().find((s) => s.id === 'custom-cap')?.max_ads).toBe(3);
    expect(updateSchedule('custom-cap', { name: 'x' })?.max_ads).toBe(3);
    expect(updateSchedule('custom-cap', { max_ads: null })).not.toHaveProperty('max_ads');
    updateSchedule('custom-cap', { max_ads: 4 });
    expect(updateSchedule('custom-cap', { command: 'verify --verbose' })).not.toHaveProperty('max_ads');
    expect(loadSchedules().find((s) => s.id === 'custom-cap')).not.toHaveProperty('max_ads');
  });
});
