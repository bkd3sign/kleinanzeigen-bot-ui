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
const recordSkippedJob = vi.fn((_command: string, _ws: string, _uid: string, _by: string, _message: string, _reason: unknown) => ({ job_id: 'skipped-1' }));
const syncLiveStatus = vi.fn(async (_ws: string): Promise<{ status: string; reason?: string; ads?: number }> => ({ status: 'skipped', reason: 'fresh' }));
let botDir: string;
const jobsMap = new Map<string, Record<string, unknown>>();

const CARS = carLeaf().category;
const GOODS = goodsLeaf().category;

async function loadScheduler({ noCatalog = false } = {}) {
  vi.resetModules();
  process.env.BOT_DIR = botDir;
  if (!fs.existsSync(path.join(botDir, 'config.yaml'))) protectionOn(botDir);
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
  // Required attributes are filled in, otherwise the catalog calls the ad incomplete and it is never queued.
  const category = typeof fields.category === 'string' ? fields.category : GOODS;
  fs.writeFileSync(path.join(botDir, 'ads', `ad_${name}.yaml`), yaml.dump({ title: name, special_attributes: requiredAttributesOf(category), ...fields, category }));
  return `ads/ad_${name}.yaml`;
}

function setQuota(newAds: number, fetchedAt: string = new Date().toISOString()): void {
  const quota = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds, liveAds: newAds }], fetched_at: fetchedAt };
  seedAdStats(botDir, { last_updated: fetchedAt, ads: {}, quota });
}

beforeEach(async () => {
  botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-quota-'));
  startJob.mockClear();
  recordSkippedJob.mockClear();
  syncLiveStatus.mockClear();
  jobsMap.clear();
});

afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(botDir, { recursive: true, force: true });
});

const FULL_LINE = '[Kontingent] Übersprungen – 100 von 100, weiter sobald ein Platz frei ist';

/** Files waiting in the publish queue of the test workspace. */
const queuedFiles = (): string[] => readQueue(botDir).entries.map((e) => e.file);

/** The files of the first started job. */
const startedFiles = (): string[] => {
  const options = startJob.mock.calls[0]?.[5];
  if (typeof options !== 'object' || options === null || !('files' in options) || !Array.isArray(options.files)) return [];
  return options.files.filter((f): f is string => typeof f === 'string');
};

describe('scheduled publish at a full quota', () => {
  it('queues publish --ads=new when nothing else is left and records why', async () => {
    const a = writeAd('a');
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    expect(await triggerSchedule('publish-new')).toBe('skipped-1');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', FULL_LINE, { kind: 'quota', used: 100, limit: 100 });
    expect(queuedFiles()).toEqual([a]);
  });

  it('queues publish --ads=due (due republications count as new listings)', async () => {
    writeAd('old', { id: 3, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-due');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
    expect(queuedFiles()).toHaveLength(1);
  });

  it('treats `publish --force` as --ads=all', async () => {
    writeAd('live', { id: 4, updated_on: new Date().toISOString(), republication_interval: 7 });
    setQuota(100);
    fs.writeFileSync(path.join(botDir, 'schedules.yaml'), yaml.dump({ schedules: [
      { id: 'p-force', name: 'f', command: 'publish --force', cron: '0 6 * * *', enabled: true, created_by: 'system' },
    ] }));
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('p-force');
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
    expect(startJob).not.toHaveBeenCalled();
  });

  it('asks for fresh numbers when it skips, so the next run does not act on old ones', async () => {
    writeAd('a');
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(syncLiveStatus).toHaveBeenCalledWith(botDir);
  });

  it('lifts the quota stop the skipped run left when its sync brings free slots, and starts the ad', async () => {
    const a = writeAd('a');
    setQuota(100);
    syncLiveStatus.mockImplementationOnce(async () => { setQuota(50); return { status: 'ok', ads: 1 }; });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    await vi.waitFor(() => expect(startJob).toHaveBeenCalledTimes(1));
    expect(startedFiles()).toEqual([a]);
    expect(queuedFiles()).toEqual([]);
  });

  it('survives a failing refresh', async () => {
    writeAd('a');
    setQuota(100);
    syncLiveStatus.mockRejectedValueOnce(new Error('offline'));
    const { triggerSchedule } = await loadScheduler();
    await expect(triggerSchedule('publish-new')).resolves.not.toThrow();
  });

  it('does not hold on numbers older than 24 h: the ad starts (the job syncs itself, no extra sync)', async () => {
    const a = writeAd('a');
    setQuota(100, new Date(Date.now() - 25 * 3_600_000).toISOString());
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(recordSkippedJob).not.toHaveBeenCalled();
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { files: [a], exemptFromCap: true, log: ['[Kontingent] Daten älter als 24 h – nicht geprüft'] });
    expect(syncLiveStatus).not.toHaveBeenCalled(); // the job syncs itself after login
  });

  it('still holds on numbers from 23 h ago', async () => {
    writeAd('a');
    setQuota(100, new Date(Date.now() - 23 * 3_600_000).toISOString());
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
  });
});

describe('scheduled publish at a full quota with other ads left', () => {
  it('starts only the ads outside the general limit and keeps the goods queued', async () => {
    const g1 = writeAd('g1'); const g2 = writeAd('g2');
    const car = writeAd('car', { category: CARS });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    expect(await triggerSchedule('publish-new')).toBe('job-1');
    expect(recordSkippedJob).not.toHaveBeenCalled();
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { files: [car], exemptFromCap: true, log: ['[Limit] 1 Anzeige gestartet – 2 warten'] });
    expect(queuedFiles().sort()).toEqual([g1, g2]);
  });

  it('does not start a sync beside the job when it publishes the other ads', async () => {
    writeAd('g1');
    writeAd('car', { category: CARS });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(syncLiveStatus).not.toHaveBeenCalled();
  });

  it('keeps due ads of other categories (the batch runs as --ads=all on exactly its files)', async () => {
    writeAd('g', { id: 1, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    const car = writeAd('car', { id: 2, category: CARS, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-due');
    expect(startJob.mock.calls[0][0]).toBe('publish --ads=all');
    expect(startedFiles()).toEqual([car]);
  });

  it('does not post goods a queued job already covers while the quota is full', async () => {
    const covered = writeAd('covered');
    writeAd('g2');
    const car = writeAd('car', { category: CARS });
    setQuota(100);
    jobsMap.set('q1', { job_id: 'q1', workspace: botDir, status: 'queued', command: 'publish --ads=new', files: [covered] });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startedFiles()).toEqual([car]);
  });
});

describe('scheduled publish of ads that cost money', () => {
  it('leaves out a car from 30.000 € and says so in the job log', async () => {
    const g = writeAd('g1');
    writeAd('porsche', { category: CARS, price: 35_000 });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { exemptFromCap: true,
      files: [g],
      log: ['[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: porsche (9,99 €)'],
    });
  });

  it('records a skipped run when only paid ads are due', async () => {
    writeAd('porsche', { category: CARS, price: 35_000 });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob.mock.calls[0][4]).toBe('[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: porsche (9,99 €)');
    expect(recordSkippedJob.mock.calls[0][5]).toEqual({ kind: 'fees' });
    expect(syncLiveStatus).not.toHaveBeenCalled();
  });

  it('reports fees (not the quota) as the reason when both stop the run', async () => {
    writeAd('porsche', { category: CARS, price: 35_000 });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(recordSkippedJob).toHaveBeenCalledTimes(1);
    expect(recordSkippedJob.mock.calls[0][5]).toEqual({ kind: 'fees' });
  });

  it('also leaves out an estimate (real estate beyond the free count): nobody can confirm it unattended', async () => {
    const g = writeAd('g1');
    writeAd('garage-online', { id: 7, category: '195/197/mieten', created_on: new Date().toISOString() });
    writeAd('garage-new', { category: '195/197/kaufen' });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { exemptFromCap: true,
      files: [g],
      log: ['[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: garage-new (19,99 €, geschätzt)'],
    });
  });

  it('does not stop a free second ad of a group with room', async () => {
    const garage = writeAd('garage-new', { category: '195/197/kaufen' });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { files: [garage], exemptFromCap: true });
  });

  it('counts the run\'s own free ads: of two new garages (one free slot, none online) the second is skipped', async () => {
    const first = writeAd('garage-a', { category: '195/197/kaufen' });
    writeAd('garage-b', { category: '195/197/kaufen' });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { exemptFromCap: true,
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
    seedAdStats(botDir, { last_updated: new Date().toISOString(), ads: { 7: { current: entry, history: {} } } });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { exemptFromCap: true,
      files: [first],
      log: ['[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: car-b (9,99 €, geschätzt)'],
    });
  });

  it('combines a paid ad and a full goods quota in one run: the paid one is left out with a log line, the goods wait in the queue', async () => {
    const g1 = writeAd('g1');
    writeAd('porsche', { category: CARS, price: 35_000 });
    const free = writeAd('car-free', { category: CARS, price: 5_000 });
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { exemptFromCap: true,
      files: [free],
      log: ['[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld: porsche (9,99 €)', '[Limit] 1 Anzeige gestartet – 1 wartet'],
    });
    expect(queuedFiles()).toEqual([g1]);
  });

  it('says in the job log that the fees were not checked when the category catalog is missing', async () => {
    const g = writeAd('g1');
    const { triggerSchedule } = await loadScheduler({ noCatalog: true });
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledWith('publish --ads=new', botDir, 'system', 'publish-new', false, { files: [g], exemptFromCap: true, log: ['[Gebühren] nicht geprüft – Kategoriekatalog fehlt'] });
  });
});

describe('scheduled commands that are not stopped', () => {
  it('runs other schedules at a full quota (update, download, verify are never checked)', async () => {
    writeAd('a');
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    for (const id of ['update-all', 'download-new', 'verify']) await triggerSchedule(id);
    expect(startJob).toHaveBeenCalledTimes(3);
    expect(recordSkippedJob).not.toHaveBeenCalled();
    expect(syncLiveStatus).not.toHaveBeenCalled();
  });

  it('starts the free slots and queues the rest while free slots do not cover every ad', async () => {
    writeAd('a'); writeAd('b'); writeAd('c');
    setQuota(98);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(startedFiles()).toHaveLength(2);
    expect(queuedFiles()).toHaveLength(1);
    expect(recordSkippedJob).not.toHaveBeenCalled();
  });

  it('records a limit line when there is nothing to publish at all', async () => {
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob.mock.calls[0][4]).toBe('[Plan] Nichts zu veröffentlichen');
    expect(recordSkippedJob.mock.calls[0][5]).toEqual({ kind: 'nothing' });
  });

  it('runs publish without stats', async () => {
    const a = writeAd('a');
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).toHaveBeenCalledTimes(1);
    expect(startJob.mock.calls[0][5]).toMatchObject({ files: [a] });
  });
});

describe('scheduled publish under the publish limit', () => {
  const setLimit = (perWindow: number) => fs.writeFileSync(path.join(botDir, 'config.yaml'), yaml.dump({ publish_limit: { enabled: true, per_window: perWindow, window_hours: 3, scope: 'shared', resume_at_percent: 100 } }));

  it('starts one window of ads, queues the rest, and a second run with everything queued starts nothing and says when the next start is', async () => {
    setLimit(5);
    for (let i = 0; i < 8; i++) writeAd(`ad${i}`);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startedFiles()).toHaveLength(5);
    expect(queuedFiles()).toHaveLength(3);

    startJob.mockClear();
    await triggerSchedule('publish-new');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob.mock.calls[0][4]).toMatch(/^\[Limit\] 0 neue Anzeigen eingereiht – nächster Start \d{2}:\d{2}$/);
    expect(recordSkippedJob.mock.calls[0][5]).toEqual({ kind: 'limit' });
  });
});

describe('scheduled publish: flags, rejected ads and the resume text', () => {
  const scheduleFile = (id: string, command: string) => fs.writeFileSync(path.join(botDir, 'schedules.yaml'), yaml.dump({ schedules: [
    { id, name: id, command, cron: '0 6 * * *', enabled: true, created_by: 'system' },
  ] }));

  it('passes --keep-old and --verbose of the schedule command on to the batch', async () => {
    writeAd('old', { id: 3, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    scheduleFile('p-keep', 'publish --ads=due --keep-old --verbose');
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('p-keep');
    expect(startJob.mock.calls[0][0]).toBe('publish --ads=all --keep-old --verbose');
  });

  it('writes the rejected ads into a skipped record and does not call that a limit', async () => {
    writeAd('stale', { category: '161/173', special_attributes: {} });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob.mock.calls[0][4]).toBe('[Prüfung] 1 Anzeige nicht eingereiht – veraltet\n[Plan] Keine Anzeige veröffentlichbar');
    expect(recordSkippedJob.mock.calls[0][5]).toEqual({ kind: 'nothing' });
  });

  it('names the resume threshold in the quota skip line', async () => {
    writeAd('a');
    setQuota(100);
    fs.writeFileSync(path.join(botDir, 'config.yaml'), yaml.dump({ publish_limit: { enabled: true, per_window: null, window_hours: 3, scope: 'shared', resume_at_percent: 80 } }));
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(recordSkippedJob.mock.calls[0][4]).toBe('[Kontingent] Übersprungen – 100 von 100, weiter ab ≤ 80 %');
  });

  it('lists the rejected ads in the job log of a started batch', async () => {
    const ok = writeAd('ok');
    writeAd('stale', { category: '161/173', special_attributes: {} });
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startedFiles()).toEqual([ok]);
    const options = startJob.mock.calls[0][5];
    expect(typeof options === 'object' && options !== null && 'log' in options ? options.log : null).toEqual(['[Prüfung] 1 Anzeige nicht eingereiht – veraltet']);
  });
});

describe('scheduled publish with the publish protection off', () => {
  it('skips the general-quota ads at a full quota with a grey quota record, nothing is queued and no job starts', async () => {
    protectionOn(botDir, { enabled: false });
    writeAd('a');
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startJob).not.toHaveBeenCalled();
    expect(recordSkippedJob.mock.calls[0][4]).toBe('[Kontingent] Veröffentlichen übersprungen – 100 von 100 genutzt');
    expect(recordSkippedJob.mock.calls[0][5]).toEqual({ kind: 'quota', used: 100, limit: 100 });
    expect(syncLiveStatus).toHaveBeenCalledTimes(1);
    expect(queuedFiles()).toEqual([]);
  });

  it('still runs the ads outside the general quota, with the skip line in the log', async () => {
    protectionOn(botDir, { enabled: false });
    const car = writeAd('car', { category: CARS });
    writeAd('goods');
    setQuota(100);
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startedFiles()).toEqual([car]);
    expect(startJob.mock.calls[0][5]).toMatchObject({ log: [expect.stringMatching(/^\[Kontingent\] 1 Anzeige in .+ übersprungen – 100 von 100 genutzt$/)] });
  });

  it('says the numbers are too old (older than 24 h) and publishes everything', async () => {
    protectionOn(botDir, { enabled: false });
    const a = writeAd('a');
    setQuota(100, new Date(Date.now() - 25 * 3_600_000).toISOString());
    const { triggerSchedule } = await loadScheduler();
    await triggerSchedule('publish-new');
    expect(startedFiles()).toEqual([a]);
    expect(startJob.mock.calls[0][5]).toMatchObject({ log: ['[Kontingent] Daten älter als 24 h – nicht geprüft'] });
    expect(recordSkippedJob).not.toHaveBeenCalled();
  });
});
