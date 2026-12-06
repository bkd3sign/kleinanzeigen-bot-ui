import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import { getInsertionFee } from '@/lib/ads/insertion-fee';

const startJob = vi.fn((..._args: unknown[]) => ({ job_id: 'job-1' }));
const recordSkippedJob = vi.fn((_command: string, _ws: string, _uid: string, _by: string, _message: string, _reason: unknown) => ({ job_id: 'skipped-1' }));
const syncLiveStatus = vi.fn(async (_ws: string) => ({ status: 'skipped', reason: 'fresh' }));
let botDir: string;
const jobsMap = new Map<string, Record<string, unknown>>();

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const CARS = Object.keys(catalog.categories).find((k) => getInsertionFee(catalog, k)?.clusterName === 'Autos')!;

async function loadScheduler({ noCatalog = false } = {}) {
  vi.resetModules();
  process.env.BOT_DIR = botDir;
  vi.doMock('@/lib/bot/runner', () => ({ BOT_DIR: botDir }));
  vi.doMock('@/lib/bot/jobs', () => ({ startJob, recordSkippedJob, jobs: jobsMap }));
  vi.doMock('@/lib/stats/live-sync', () => ({ syncLiveStatus }));
  // The mock outlives `vi.resetModules()`: every other load must see the real catalog again.
  if (noCatalog) {
    vi.doMock('@/lib/ads/normalize-attributes', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), loadCatAttrsData: () => null }));
  } else {
    vi.doUnmock('@/lib/ads/normalize-attributes');
  }
  return import('../scheduler');
}

function writeAd(name: string, fields: Record<string, unknown> = {}): string {
  fs.mkdirSync(path.join(botDir, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(botDir, 'ads', `ad_${name}.yaml`), yaml.dump({ title: name, category: '161/173', ...fields }));
  return `ads/ad_${name}.yaml`;
}

function setQuota(newAds: number, fetchedAt: string = new Date().toISOString()): void {
  const quota = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds, liveAds: newAds }], fetched_at: fetchedAt };
  fs.writeFileSync(path.join(botDir, '.ad-stats.json'), JSON.stringify({ last_updated: fetchedAt, ads: {}, quota }));
}

beforeEach(() => {
  botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-quota-'));
  startJob.mockClear();
  recordSkippedJob.mockClear();
  syncLiveStatus.mockClear();
  jobsMap.clear();
});

afterEach(() => {
  delete process.env.BOT_DIR;
  fs.rmSync(botDir, { recursive: true, force: true });
});

const FULL_LINE = '[Kontingent] Veröffentlichen übersprungen – 100 von 100 genutzt';

describe('scheduled publish at a full quota', () => {
  it('skips publish --ads=new when nothing else is left and records why', async () => {
    writeAd('a');
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    expect(triggerSchedule('publish-new')).toBe('skipped-1');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', FULL_LINE, { kind: 'quota', used: 100, limit: 100 });
  });

  it('skips publish --ads=due (due republications count as new listings)', async () => {
    writeAd('old', { id: 3, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-due');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
  });

  it('treats `publish --force` as --ads=all', async () => {
    writeAd('live', { id: 4, updated_on: new Date().toISOString(), republication_interval: 7 });
    setQuota(100);
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), yaml.dump({ schedules: [
      { id: 'p-force', name: 'f', command: 'publish --force', cron: '0 6 * * *', enabled: true, created_by: 'system' },
    ] }));
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('p-force');
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
    expect(startJob).not.toHaveBeenCalled();
  });

  it('asks for fresh numbers when it skips, so the next run does not act on old ones', async () => {
    writeAd('a');
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(syncLiveStatus).toHaveBeenCalledWith(botDir);
  });

  it('survives a failing refresh', async () => {
    writeAd('a');
    setQuota(100);
    syncLiveStatus.mockRejectedValueOnce(new Error('offline'));
    const { triggerSchedule } = await loadScheduler();
    expect(() => triggerSchedule('publish-new')).not.toThrow();
  });

  it('does not skip on numbers older than 24 h: starts the publish and says so (the job syncs itself, no extra sync)', async () => {
    writeAd('a');
    setQuota(100, new Date(Date.now() - 25 * 3_600_000).toISOString());
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(recordSkippedJob).not.toHaveBeenCalled();
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { log: ['[Kontingent] Daten älter als 24 h – nicht geprüft'] });
    expect(syncLiveStatus).not.toHaveBeenCalled(); // the job syncs itself after login
  });

  it('still skips on numbers from 23 h ago', async () => {
    writeAd('a');
    setQuota(100, new Date(Date.now() - 23 * 3_600_000).toISOString());
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
  });
});

describe('scheduled publish at a full quota with other ads left', () => {
  it('publishes only the ads of other categories (partial publish) and says how many it left out', async () => {
    writeAd('g1'); writeAd('g2');
    const car = writeAd('car', { category: CARS });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    expect(triggerSchedule('publish-new')).toBe('job-1');
    expect(recordSkippedJob).not.toHaveBeenCalled();
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, {
      files: [car],
      log: ['[Kontingent] 2 Anzeigen in Waren übersprungen – 100 von 100 genutzt'],
    });
  });

  it('uses the singular for one skipped ad', async () => {
    writeAd('g1');
    writeAd('car', { category: CARS });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect((startJob.mock.calls[0][5] as { log: string[] }).log[0]).toBe('[Kontingent] 1 Anzeige in Waren übersprungen – 100 von 100 genutzt');
  });

  it('does not start a sync beside the job when it publishes the other ads', async () => {
    writeAd('g1');
    writeAd('car', { category: CARS });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(syncLiveStatus).not.toHaveBeenCalled();
  });

  it('keeps due ads of other categories (files carry ids here; the bot still applies its due filter)', async () => {
    writeAd('g', { id: 1, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    const car = writeAd('car', { id: 2, category: CARS, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-due');
    expect(startJob.mock.calls[0][5]).toMatchObject({ files: [car] });
  });

  it('does not post goods a queued job already covers while the quota is full', async () => {
    const covered = writeAd('covered');
    writeAd('g2');
    const car = writeAd('car', { category: CARS });
    setQuota(100);
    jobsMap.set('q1', { job_id: 'q1', workspace: botDir, status: 'queued', command: 'publish --ads=new', files: [covered] });
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, {
      files: [car],
      log: ['[Kontingent] 1 Anzeige in Waren übersprungen – 101 von 100 genutzt'],
    });
  });
});

describe('scheduled publish of ads that cost money', () => {
  it('leaves out a car from 30.000 € and says so in the job log', async () => {
    const g = writeAd('g1');
    writeAd('porsche', { category: CARS, price: 35_000 });
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, {
      files: [g],
      log: ['[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: porsche (9,99 €)'],
    });
  });

  it('records a skipped run when only paid ads are due', async () => {
    writeAd('porsche', { category: CARS, price: 35_000 });
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob.mock.calls[0][4]).toBe('[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: porsche (9,99 €)');
    expect(recordSkippedJob.mock.calls[0][5]).toEqual({ kind: 'fees' });
    expect(syncLiveStatus).not.toHaveBeenCalled();
  });

  it('reports fees (not the quota) as the reason when both stop the run', async () => {
    writeAd('porsche', { category: CARS, price: 35_000 });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
    expect(recordSkippedJob.mock.calls[0][5]).toEqual({ kind: 'fees' });
  });

  it('also leaves out an estimate (real estate beyond the free count): nobody can confirm it unattended', async () => {
    const g = writeAd('g1');
    writeAd('garage-online', { id: 7, category: '195/197/mieten', created_on: new Date().toISOString() });
    writeAd('garage-new', { category: '195/197/kaufen' });
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, {
      files: [g],
      log: ['[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: garage-new (19,99 €, geschätzt)'],
    });
  });

  it('does not stop a free second ad of a group with room', async () => {
    writeAd('garage-new', { category: '195/197/kaufen' });
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new');
  });

  it('counts the run\'s own free ads: of two new garages (one free slot, none online) the second is skipped', async () => {
    const first = writeAd('garage-a', { category: '195/197/kaufen' });
    writeAd('garage-b', { category: '195/197/kaufen' });
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, {
      files: [first],
      log: ['[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: garage-b (19,99 €, geschätzt)'],
    });
  });

  // Autos: 2 online at the same time. One older car is online (posted 40 days ago, so only `live` counts), the run posts two
  // new ones: the first is the 2nd online car (free), the second would be the 3rd.
  it('counts the run\'s own ads as online too: an older online car plus two new cars skip the second new one', async () => {
    writeAd('car-old', { id: 7, category: CARS, price: 20_000, created_on: new Date(Date.now() - 40 * 86_400_000).toISOString() });
    const first = writeAd('car-a', { category: CARS, price: 5_000 });
    writeAd('car-b', { category: CARS, price: 5_000 });
    const end = new Date(Date.now() + 20 * 86_400_000);
    const entry = { views: 0, watchlist: 0, replies: 0, state: 'active', activated_at: null, expires_at: `${end.getDate()}.${end.getMonth() + 1}.${end.getFullYear()}` };
    fs.writeFileSync(path.join(botDir, '.ad-stats.json'), JSON.stringify({ last_updated: new Date().toISOString(), ads: { 7: { current: entry, history: {} } } }));
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, {
      files: [first],
      log: ['[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: car-b (9,99 €, geschätzt)'],
    });
  });

  it('combines a paid ad and a full goods quota in one run: both are left out, both lines are logged', async () => {
    writeAd('g1');
    writeAd('porsche', { category: CARS, price: 35_000 });
    const free = writeAd('car-free', { category: CARS, price: 5_000 });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, {
      files: [free],
      log: [
        '[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: porsche (9,99 €)',
        '[Kontingent] 1 Anzeige in Waren übersprungen – 100 von 100 genutzt',
      ],
    });
  });

  it('says in the job log that the fees were not checked when the category catalog is missing', async () => {
    writeAd('g1');
    const { triggerSchedule } = await loadScheduler({ noCatalog: true });
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { log: ['[Gebühren] nicht geprüft – Kategoriekatalog fehlt'] });
  });
});

describe('scheduled commands that are not stopped', () => {
  it('runs other schedules at a full quota (update, download, verify are never checked)', async () => {
    writeAd('a');
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    for (const id of ['update-all', 'download-new', 'verify']) triggerSchedule(id);
    expect(startJob).toHaveBeenCalledTimes(3);
    expect(recordSkippedJob).not.toHaveBeenCalled();
    expect(syncLiveStatus).not.toHaveBeenCalled();
  });

  it('runs publish while free slots are left, also when they do not cover every ad', async () => {
    writeAd('a'); writeAd('b'); writeAd('c');
    setQuota(98);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new');
    expect(recordSkippedJob).not.toHaveBeenCalled();
  });

  it('runs publish when nothing new would be created in the full bucket', async () => {
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledTimes(1);
  });

  it('runs publish without stats', async () => {
    writeAd('a');
    const { triggerSchedule } = await loadScheduler();
    triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledTimes(1);
  });
});
