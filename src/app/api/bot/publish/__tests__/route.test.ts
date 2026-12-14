import { protectionOn } from '@/lib/publish-throttle/__tests__/protection';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';

const m = vi.hoisted(() => ({
  user: null as { id: string; role: string; workspace: string } | null,
  jobs: new Map<string, Record<string, unknown>>(),
  startJob: vi.fn((command: string, _ws: string, _uid: string, _by?: string, _vis?: boolean, options?: { files?: string[]; log?: string[]; ignoreQuota?: boolean }) => ({ job_id: 'j1', command, status: 'queued', ...options })),
  build: vi.fn(),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: m.startJob, jobs: m.jobs, withUserLabel: (j: unknown) => j }));
// One account: the throttle reads the other accounts' queues from the users file, which the test must not see.
vi.mock('@/lib/yaml/users', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), loadUsers: () => null }));
// Counts scans of the ad files; the real builder still runs.
vi.mock('@/lib/ads/ad-list', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ads/ad-list')>();
  m.build.mockImplementation(actual.buildAdList);
  return { ...actual, buildAdList: m.build };
});
import { POST } from '../route';
import { carLeaf, goodsLeaf, requiredAttributesOf } from '@/lib/publish-throttle/__tests__/leaf-categories';

const CAR = carLeaf();
const GOODS = goodsLeaf().category;

let ws: string;

const writeAd = (name: string, fields: Record<string, unknown> = {}): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  // Required attributes are filled in: the catalog calls an incomplete ad broken and it is never queued.
  const category = typeof fields.category === 'string' ? fields.category : GOODS;
  fs.writeFileSync(path.join(ws, rel), yaml.dump({ title: name, special_attributes: requiredAttributesOf(category), ...fields, category }));
  return rel;
};

/** The publish queue of the test workspace. */
const queueState = (): { entries: { file: string; feesConfirmed: boolean }[]; reserved: string[] } => {
  const file = path.join(ws, '.temp', 'publish-queue.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { entries: [], reserved: [] };
};

const setQuota = (newAds: number): void => {
  const quota = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds, liveAds: newAds }], fetched_at: new Date().toISOString() };
  fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({ last_updated: quota.fetched_at, ads: {}, quota }));
};

const publish = (body: unknown) => POST(new NextRequest('http://localhost/api/bot/publish', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-route-'));
  process.env.BOT_DIR = ws;
  protectionOn(ws);
  m.user = { id: 'u1', role: 'owner', workspace: ws };
  m.startJob.mockClear();
  m.jobs.clear();
  m.build.mockClear();
});
afterEach(() => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('POST /api/bot/publish: auth and plain runs', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await publish({})).status).toBe(401);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('starts the job on exactly the ad files when the quota has room', async () => {
    writeAd('a');
    setQuota(10);
    const res = await publish({ ads: 'new', verbose: true });
    expect(res.status).toBe(200);
    expect(m.startJob).toHaveBeenCalledWith('publish --ads=new --verbose', ws, 'u1', undefined, false, { files: ['ads/ad_a.yaml'], log: undefined, exemptFromCap: true });
  });

  it('starts without any stats (no limit known)', async () => {
    writeAd('a');
    expect((await publish({ ads: 'new' })).status).toBe(200);
  });
});

describe('POST /api/bot/publish: quota_full', () => {
  it.each([
    ['new', () => { writeAd('a'); }],
    ['due', () => { writeAd('d', { id: 11, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 }); }],
    ['11', () => { writeAd('d', { id: 11, updated_on: new Date().toISOString(), republication_interval: 7 }); }],
  ])('answers 409 with the numbers for ads=%s and starts nothing', async (ads, seed) => {
    seed();
    setQuota(100);
    const res = await publish({ ads });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'quota_full', bucket: 'GENERAL', label: 'Waren', used: 100, limit: 100, free: 0, requested: 1 });
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('answers 409 when the run would cross the limit, with the free slots', async () => {
    writeAd('a'); writeAd('b'); writeAd('c');
    setQuota(98);
    const res = await publish({ ads: 'new' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ used: 98, free: 2, requested: 3 });
  });

  it('ignore_quota queues what does not fit: the free slots start, the rest waits and the log says so', async () => {
    writeAd('a'); writeAd('b'); writeAd('c');
    setQuota(98);
    const res = await publish({ ads: 'new', ignore_quota: true });
    expect(res.status).toBe(200);
    const options = m.startJob.mock.calls[0][5];
    expect(options?.files).toHaveLength(2);
    expect(options?.log).toEqual(['[Kontingent] 98 von 100 genutzt – 1 Anzeige wartet auf freie Plätze', '[Limit] 2 Anzeigen gestartet – 1 wartet']);
    const body = await res.json();
    expect(body).toMatchObject({ queued: 1, rejected: [], already_queued: 0 });
    expect(queueState().entries).toHaveLength(1);
  });

  it('ignore_quota at a full quota starts nothing and answers with the queue numbers only', async () => {
    writeAd('a');
    setQuota(100);
    const res = await publish({ ads: 'new', ignore_quota: true });
    expect(res.status).toBe(200);
    expect(m.startJob).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body).toMatchObject({ queued: 1, already_queued: 0, rejected: [] });
    expect(body.job_id).toBeUndefined();
    expect(queueState().entries).toHaveLength(1);
    // the same request again finds the ad already queued
    expect(await (await publish({ ads: 'new', ignore_quota: true })).json()).toMatchObject({ queued: 1, already_queued: 1 });
  });

  describe('with the protection switched off', () => {
    beforeEach(() => protectionOn(ws, { enabled: false }));

    it('still asks at a full quota, and „Trotzdem versuchen“ (ignore_quota) publishes everything anyway with the old log line', async () => {
      writeAd('a'); writeAd('b'); writeAd('c');
      setQuota(98);
      expect((await publish({ ads: 'new' })).status).toBe(409);
      expect(m.startJob).not.toHaveBeenCalled();

      const res = await publish({ ads: 'new', ignore_quota: true });
      expect(res.status).toBe(200);
      const options = m.startJob.mock.calls[0][5];
      expect(options?.files).toHaveLength(3);
      expect(options?.log).toEqual(['[Kontingent] übergangen – 98 von 100 genutzt, 3 neue Anzeigen angefragt']);
      expect(await res.json()).toMatchObject({ queued: 0 });
      expect(queueState().entries).toEqual([]);
    });

    it('ignore_quota at a full quota starts the job instead of queueing it', async () => {
      writeAd('a');
      setQuota(100);
      const res = await publish({ ads: 'new', ignore_quota: true });
      expect(res.status).toBe(200);
      expect(m.startJob).toHaveBeenCalledTimes(1);
      expect(queueState().entries).toEqual([]);
    });
  });

  it('ignore_quota leaves the log alone when the quota had room anyway', async () => {
    writeAd('a');
    setQuota(10);
    await publish({ ads: 'new', ignore_quota: true });
    expect(m.startJob.mock.calls[0][5]?.log).toBeUndefined();
  });
});

describe('POST /api/bot/publish: partial publish (files)', () => {
  it('starts `publish --ads=new` and stores the validated files with the job', async () => {
    const a = writeAd('a'); writeAd('b');
    const res = await publish({ ads: 'new', files: [a] });
    expect(res.status).toBe(200);
    expect(m.startJob).toHaveBeenCalledWith('publish --ads=new', ws, 'u1', undefined, false, { files: [a], log: undefined, exemptFromCap: true });
    expect((await res.json()).files).toEqual([a]);
  });

  it('checks the quota for the chosen files only', async () => {
    const a = writeAd('a'); writeAd('b'); writeAd('c');
    setQuota(99);
    expect((await publish({ ads: 'new', files: [a] })).status).toBe(200);
    const two = await publish({ ads: 'new', files: [a, 'ads/ad_b.yaml'] });
    expect(two.status).toBe(409);
    expect(await two.json()).toMatchObject({ free: 1, requested: 2 });
  });

  it.each([
    ['due', 'Einzelne Anzeigen'],
    ['all', 'Einzelne Anzeigen'],
    ['5', 'Einzelne Anzeigen'],
  ])('refuses files together with ads=%s', async (ads, message) => {
    const a = writeAd('a');
    const res = await publish({ ads, files: [a] });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toContain(message);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('refuses an empty list, traversal, unknown, published and inactive files', async () => {
    writeAd('live', { id: 5 }); writeAd('off', { active: false });
    for (const files of [[], ['../ad_x.yaml'], ['ads/ad_missing.yaml'], ['ads/ad_live.yaml'], ['ads/ad_off.yaml']]) {
      const res = await publish({ ads: 'new', files });
      expect(res.status).toBe(400);
    }
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('never takes files from an unvalidated source: a non-array is a 400', async () => {
    expect((await publish({ ads: 'new', files: 'ads/ad_a.yaml' })).status).toBe(400);
  });
});

describe('POST /api/bot/publish: „Erzwingen“ is --ads=all', () => {
  // buildFlags sends only --force and drops --ads, and the bot treats --force as --ads=all.
  it('checks every ad when force is set, whatever `ads` says (a published, not-yet-due ad is only in `all`)', async () => {
    writeAd('live', { id: 4, updated_on: new Date().toISOString(), republication_interval: 7 });
    setQuota(100);
    expect((await publish({ ads: 'due' })).status).toBe(200); // not due: nothing to publish
    m.startJob.mockClear();
    const res = await publish({ ads: 'due', force: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ requested: 1, used: 100 });
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('starts the batch as `--ads=all` on its files when there is room (the due ad is a republication)', async () => {
    const live = writeAd('live', { id: 4, updated_on: new Date().toISOString(), republication_interval: 7 });
    setQuota(10);
    expect((await publish({ ads: 'due', force: true })).status).toBe(200);
    expect(m.startJob).toHaveBeenCalledWith('publish --ads=all', ws, 'u1', undefined, false, { files: [live], log: undefined, exemptFromCap: true });
  });
});

describe('POST /api/bot/publish: ads are scanned once per request', () => {
  it('scans once without quota data (fees need the list), once with quota data and once with files', async () => {
    const a = writeAd('a');
    expect((await publish({ ads: 'new' })).status).toBe(200);
    expect(m.build).toHaveBeenCalledTimes(1);
    m.build.mockClear();
    setQuota(10);
    await publish({ ads: 'new' });
    expect(m.build).toHaveBeenCalledTimes(1);
    m.build.mockClear();
    await publish({ ads: 'new', files: [a] });
    expect(m.build).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/bot/publish: fee_required', () => {
  // No session in the temp workspace: the car's live question answers `no-session`, the help rule decides.
  it('answers 409 with the paid ads and starts nothing', async () => {
    const car = writeAd('porsche', { category: CAR.category, special_attributes: CAR.special_attributes, price: 35_000 });
    writeAd('a');
    const res = await publish({ ads: 'new' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'fee_required',
      fees: [{ file: car, title: 'porsche', price: '9,99 €', text: expect.stringContaining('30.000 €') }],
    });
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('„Trotzdem versuchen“ (ignore_fees) starts the job with a „[Gebühren] übergangen“ line', async () => {
    writeAd('porsche', { category: CAR.category, special_attributes: CAR.special_attributes, price: 35_000 });
    expect((await publish({ ads: 'new', ignore_fees: true })).status).toBe(200);
    expect(m.startJob.mock.calls[0][5]).toMatchObject({ log: ['[Gebühren] übergangen – kostet bei Kleinanzeigen Geld: porsche (9,99 €)'] });
    expect(m.startJob.mock.calls[0][5]?.ignoreQuota).toBeUndefined();
  });

  it('ignore_quota alone does not pass a paid ad: the quota dialog never consents to fees', async () => {
    writeAd('porsche', { category: CAR.category, special_attributes: CAR.special_attributes, price: 35_000 });
    setQuota(100);
    const res = await publish({ ads: 'new', ignore_quota: true });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('fee_required');
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('ignore_fees alone does not pass a full goods quota: the quota stop still answers 409', async () => {
    writeAd('porsche', { category: CAR.category, special_attributes: CAR.special_attributes, price: 35_000 });
    writeAd('a');
    setQuota(100);
    const res = await publish({ ads: 'new', ignore_fees: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'quota_full', requested: 1 });
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('both consents queue what does not fit: the job gets both log lines, the paid ad keeps its fee consent in the queue', async () => {
    writeAd('porsche', { category: CAR.category, special_attributes: CAR.special_attributes, price: 35_000 });
    writeAd('a'); writeAd('b');
    setQuota(99);
    expect((await publish({ ads: 'new', ignore_fees: true, ignore_quota: true })).status).toBe(200);
    const options = m.startJob.mock.calls[0][5];
    expect(options?.log).toHaveLength(3);
    expect(options).toMatchObject({ ignoreQuota: true });
    expect(queueState().entries).toHaveLength(1);
    expect(queueState().entries[0].feesConfirmed).toBe(true);
  });

  it('lets a partial publish without the paid ad through', async () => {
    writeAd('porsche', { category: CAR.category, special_attributes: CAR.special_attributes, price: 35_000 });
    const a = writeAd('a');
    expect((await publish({ ads: 'new', files: [a] })).status).toBe(200);
  });
});

describe('POST /api/bot/publish: the override is stored on the job', () => {
  it('stores ignore_quota so a repeat keeps it', async () => {
    writeAd('a'); writeAd('b'); writeAd('c');
    setQuota(98);
    await publish({ ads: 'new', ignore_quota: true });
    expect(m.startJob.mock.calls[0][5]).toMatchObject({ ignoreQuota: true });
  });

  it('stores nothing for an ordinary publish', async () => {
    writeAd('a');
    await publish({ ads: 'new' });
    expect(m.startJob.mock.calls[0][5]?.ignoreQuota).toBeUndefined();
  });

  it('stores nothing when the override was moot (the quota had room)', async () => {
    writeAd('a');
    setQuota(10);
    await publish({ ads: 'new', ignore_quota: true });
    expect(m.startJob.mock.calls[0][5]?.ignoreQuota).toBeUndefined();
  });

  it('never stores the fee override on the job (it lives in the request only)', async () => {
    writeAd('porsche', { category: CAR.category, special_attributes: CAR.special_attributes, price: 35_000 });
    await publish({ ads: 'new', ignore_fees: true });
    expect(m.startJob.mock.calls[0][5]).not.toHaveProperty('ignoreFees');
    expect(m.startJob.mock.calls[0][5]?.ignoreQuota).toBeUndefined();
  });
});

describe('POST /api/bot/publish: queued and running publishes count', () => {
  it('subtracts the new ads of a queued publish from the free slots, each ad once', async () => {
    const [a, b, c] = [writeAd('a'), writeAd('b'), writeAd('c')];
    setQuota(97);
    m.jobs.set('q1', { job_id: 'q1', workspace: ws, status: 'queued', command: 'publish --ads=new', files: [a, b, c] });
    // the queued job covers a, b, c (100 used); the request names them again: nothing left to create
    expect((await publish({ ads: 'new' })).status).toBe(200);
    writeAd('d');
    const res = await publish({ ads: 'new' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ used: 100, free: 0, requested: 1 });
  });

  it('ignores publish jobs of other workspaces, finished jobs and other commands', async () => {
    writeAd('a');
    setQuota(99);
    m.jobs.set('x1', { job_id: 'x1', workspace: '/elsewhere', status: 'running', command: 'publish --ads=new' });
    m.jobs.set('x2', { job_id: 'x2', workspace: ws, status: 'completed', command: 'publish --ads=new' });
    m.jobs.set('x3', { job_id: 'x3', workspace: ws, status: 'running', command: 'update --ads=all' });
    expect((await publish({ ads: 'new' })).status).toBe(200);
  });
});

describe('POST /api/bot/publish: input bounds', () => {
  it('refuses a file path over 300 characters without echoing it', async () => {
    const long = `ads/ad_${'x'.repeat(400)}.yaml`;
    const res = await publish({ ads: 'new', files: [long] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).not.toContain('xxxxxxxxxx');
  });

  it('refuses more than 500 files', async () => {
    const files = Array.from({ length: 501 }, (_, i) => `ads/ad_${i}.yaml`);
    expect((await publish({ ads: 'new', files })).status).toBe(400);
  });

  it('does not echo an unknown file path in the 400', async () => {
    const res = await publish({ ads: 'new', files: ['ads/ad_Geheimname.yaml'] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).not.toContain('Geheimname');
  });
});

describe('POST /api/bot/publish: the publish queue', () => {
  const setLimit = (perWindow: number) => fs.writeFileSync(path.join(ws, 'config.yaml'), yaml.dump({ publish_limit: { enabled: true, per_window: perWindow, window_hours: 3, scope: 'shared', resume_at_percent: 100 } }));

  it('starts one window of a big run and queues the rest with the time of the next start', async () => {
    setLimit(20);
    for (let i = 0; i < 50; i++) writeAd(`ad${String(i).padStart(2, '0')}`);
    const res = await publish({ ads: 'new' });
    expect(res.status).toBe(200);
    expect(m.startJob.mock.calls[0][5]?.files).toHaveLength(20);
    const body = await res.json();
    expect(body).toMatchObject({ queued: 30, already_queued: 0, rejected: [] });
    expect(Date.parse(body.next_start_at)).toBeGreaterThan(Date.now());
    expect(queueState().entries).toHaveLength(30);
    expect(queueState().reserved).toHaveLength(20);
  });

  it('rejects broken ads instead of queueing them, and queues the good one', async () => {
    const ok = writeAd('ok');
    const outdated = writeAd('old', { category: '161/173', special_attributes: {} });
    const incomplete = writeAd('half', { category: CAR.category, special_attributes: {} });
    const orphaned = writeAd('gone', { id: 9 });
    fs.writeFileSync(path.join(ws, '.last_download_all.json'), JSON.stringify({ ids: [1] }));
    const res = await publish({ ads: 'all' });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.rejected).toEqual(expect.arrayContaining([
      { file: outdated, reason: 'outdated' },
      { file: incomplete, reason: 'incomplete' },
      { file: orphaned, reason: 'orphaned' },
    ]));
    expect(body.rejected).toHaveLength(3);
    expect(m.startJob.mock.calls[0][5]?.files).toEqual([ok]);
  });

  it('keeps the fee consent on the queued entries', async () => {
    setLimit(5);
    writeAd('porsche', { category: CAR.category, special_attributes: CAR.special_attributes, price: 35_000 });
    for (let i = 0; i < 5; i++) writeAd(`g${i}`);
    expect((await publish({ ads: 'new', ignore_fees: true })).status).toBe(200);
    expect(queueState().entries.every((e) => e.feesConfirmed)).toBe(true);
    expect(queueState().entries).toHaveLength(1);
  });
});
