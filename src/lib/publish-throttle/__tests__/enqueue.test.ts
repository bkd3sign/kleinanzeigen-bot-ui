import { protectionOn } from './protection';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { QueueEntry } from '@/types/publish-throttle';
import { carLeaf, goodsLeaf, requiredAttributesOf } from './leaf-categories';

const h = vi.hoisted(() => ({
  startJob: vi.fn((command: string, _ws: string, _uid: string, _by?: string, _vis?: boolean, options?: { files?: string[] }) => ({ job_id: 'j1', command, ...options })),
  /** Other accounts: user id → workspace. */
  users: {} as Record<string, string>,
  /** Simulates a Linux file system where the file is stored in NFD form. */
  nfdNames: false,
}));

vi.mock('@/lib/bot/jobs', () => ({ startJob: h.startJob, jobs: new Map(), withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/yaml/users', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadUsers: () => (Object.keys(h.users).length > 0 ? { users: Object.keys(h.users).map((id) => ({ id })) } : null),
  getUserWorkspace: (id: string) => h.users[id],
}));
vi.mock('@/lib/fs/resolve-path', () => ({
  resolveExistingPath: (p: string) => (h.nfdNames && p.endsWith('.yaml') ? p.normalize('NFD') : p),
}));

import { restartPublishAfterMfa, submitPublish, submitResponseBody } from '../enqueue';
import { startReleasedBatch } from '../runtime';
import { readPublishLog, readQueue, writeQueue } from '../store';
import { seedAdStats } from '@/lib/store/__tests__/seed';

const GOODS = goodsLeaf().category;
const CAR = carLeaf();
let ws: string;

const writeAd = (name: string, fields: Record<string, unknown> = {}): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), yaml.dump({ title: name, category: GOODS, special_attributes: requiredAttributesOf(GOODS), ...fields }));
  return rel;
};

const entry = (file: string, over: Partial<QueueEntry> = {}): QueueEntry => ({
  file, kind: 'new', enqueuedAt: '2026-12-13T10:00:00.000Z', feesConfirmed: false, source: 'manual', inGeneralQuota: true, keepOld: false, ...over,
});

const setLimit = (perWindow: number, scope: 'shared' | 'account' = 'shared') => {
  fs.writeFileSync(path.join(ws, 'config.yaml'), yaml.dump({ publish_limit: { enabled: true, per_window: perWindow, window_hours: 3, scope, resume_at_percent: 100 } }));
};

/** Options of the n-th startJob call (`unknown` in the mock signature, narrowed here). */
const callOptions = (n: number): { files?: string[]; log?: string[]; exemptFromCap?: boolean } => {
  const options = h.startJob.mock.calls[n]?.[5];
  return options ?? {};
};

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'enqueue-'));
  process.env.BOT_DIR = ws;
  protectionOn(ws);
  h.startJob.mockReset().mockImplementation((command, _ws, _uid, _by, _vis, options) => ({ job_id: 'j1', command, ...options }));
  h.users = {};
  h.nfdNames = false;
});
afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('startReleasedBatch', () => {
  it('moves the files from the queue to reserved before the job starts and exempts the batch from the per-user cap', async () => {
    await writeQueue(ws, { entries: [entry('ads/ad_a.yaml'), entry('ads/ad_b.yaml')], reserved: [] });
    await startReleasedBatch(ws, 'u1', ['ads/ad_a.yaml'], { command: 'publish --ads=new' });
    expect(h.startJob).toHaveBeenCalledWith('publish --ads=new', ws, 'u1', undefined, false, { files: ['ads/ad_a.yaml'], log: undefined, ignoreQuota: undefined, exemptFromCap: true });
    expect(readQueue(ws)).toMatchObject({ reserved: ['ads/ad_a.yaml'], entries: [{ file: 'ads/ad_b.yaml' }] });
  });

  it('starts one job per keep-old value, each with its own flags', async () => {
    await writeQueue(ws, {
      entries: [entry('ads/ad_a.yaml', { keepOld: true }), entry('ads/ad_b.yaml'), entry('ads/ad_c.yaml', { kind: 'due', keepOld: true })],
      reserved: [],
    });
    const jobs = await startReleasedBatch(ws, 'u1', ['ads/ad_a.yaml', 'ads/ad_b.yaml', 'ads/ad_c.yaml'], { verbose: true });
    expect(jobs).toHaveLength(2);
    expect(h.startJob.mock.calls.map((c) => c[0])).toEqual(['publish --ads=all --keep-old --verbose', 'publish --ads=new --verbose']);
    expect(callOptions(0).files).toEqual(['ads/ad_a.yaml', 'ads/ad_c.yaml']);
    expect(callOptions(1).files).toEqual(['ads/ad_b.yaml']);
  });

  it('hands the bot the on-disk path of a file stored in NFD form, not the NFC queue path', async () => {
    const nfc = 'ads/ad_Müller.yaml'.normalize('NFC');
    await writeQueue(ws, { entries: [entry(nfc)], reserved: [] });
    h.nfdNames = true;
    await startReleasedBatch(ws, 'u1', [nfc], { verbose: false });
    expect(callOptions(0).files).toEqual([nfc.normalize('NFD')]);
    expect(readQueue(ws).reserved).toEqual([nfc]);
  });

  it('gives every file of a job that could not be created back to the queue front, reserved-before files included', async () => {
    const waiting = writeAd('waiting');
    const restarted = writeAd('restarted');
    const later = writeAd('later');
    await writeQueue(ws, { entries: [entry(waiting), entry(later, { enqueuedAt: '2026-12-13T11:00:00.000Z' })], reserved: [restarted] });
    h.startJob.mockImplementationOnce(() => { throw new Error('boom'); });
    await expect(startReleasedBatch(ws, 'u1', [waiting, restarted], { command: 'publish --ads=all' })).rejects.toThrow('boom');
    const state = readQueue(ws);
    expect(state.reserved).toEqual([]);
    expect(state.entries.map((e) => e.file).sort()).toEqual([later, restarted, waiting].sort());
    expect(state.entries.find((e) => e.file === restarted)?.enqueuedAt).toBe('1970-01-01T00:00:00.000Z');
  });

  it('keeps the first job running and requeues only the files of the job that failed', async () => {
    await writeQueue(ws, { entries: [entry('ads/ad_a.yaml', { keepOld: true }), entry('ads/ad_b.yaml')], reserved: [] });
    h.startJob.mockImplementationOnce((command, _ws, _uid, _by, _vis, options) => ({ job_id: 'first', command, ...options })).mockImplementationOnce(() => { throw new Error('cap'); });
    await expect(startReleasedBatch(ws, 'u1', ['ads/ad_a.yaml', 'ads/ad_b.yaml'], {})).rejects.toThrow('cap');
    const state = readQueue(ws);
    expect(state.reserved).toEqual(['ads/ad_a.yaml']);
    expect(state.entries.map((e) => e.file)).toEqual(['ads/ad_b.yaml']);
  });
});

describe('restartPublishAfterMfa', () => {
  it('restarts the reserved files as one batch when the queue is not stopped', async () => {
    await writeQueue(ws, { entries: [], reserved: ['ads/ad_a.yaml'] });
    const { started, requeued } = await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=new', files: ['ads/ad_a.yaml'], ignore_quota: true });
    expect(started).toBeDefined();
    expect(requeued).toBe(0);
    expect(h.startJob).toHaveBeenCalledWith('publish --ads=new', ws, 'u1', undefined, false, { files: ['ads/ad_a.yaml'], log: undefined, ignoreQuota: true, exemptFromCap: true });
    expect(readQueue(ws).reserved).toEqual(['ads/ad_a.yaml']);
  });

  it('moves the files back to the queue front and starts nothing while the queue is stopped', async () => {
    const a = writeAd('a');
    const later = writeAd('later');
    await writeQueue(ws, {
      entries: [entry(later, { enqueuedAt: '2026-12-13T11:00:00.000Z' })],
      reserved: [a],
      stop: { reason: 'captcha', since: '2026-12-13T10:30:00.000Z' },
    });
    const { started, requeued } = await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=new', files: [a], started_at: '2026-12-13T10:00:00.000Z' });
    expect(started).toBeUndefined();
    expect(requeued).toBe(1);
    expect(h.startJob).not.toHaveBeenCalled();
    const state = readQueue(ws);
    expect(state.reserved).toEqual([]);
    expect(state.entries.map((e) => e.file)).toEqual([a, later]);
    expect(state.stop?.reason).toBe('captcha');
  });

  it('holds the restart of an account that carries the shared captcha hold, but not in the account scope; another account\'s stop alone does not hold it', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'enqueue-other-'));
    try {
      h.users = { other };
      await writeQueue(other, { entries: [], reserved: [], stop: { reason: 'captcha', since: '2026-12-13T10:30:00.000Z' } });
      const a = writeAd('a');
      await writeQueue(ws, { entries: [], reserved: [a], captchaHold: { since: '2026-12-13T10:30:00.000Z', source: other } });
      setLimit(10, 'shared');
      expect(await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=new', files: [a] })).toMatchObject({ requeued: 1 });
      expect(h.startJob).not.toHaveBeenCalled();

      await writeQueue(ws, { entries: [], reserved: [a], captchaHold: { since: '2026-12-13T10:30:00.000Z', source: other } });
      setLimit(10, 'account');
      expect((await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=new', files: [a] })).started).toBeDefined();

      await writeQueue(ws, { entries: [], reserved: [a] });
      setLimit(10, 'shared');
      expect((await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=new', files: [a] })).started).toBeDefined();
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('does not post the ads again that the stopped run already published, and settles them', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    const open = writeAd('open', { id: 2, updated_on: '2020-01-01T00:00:00.000Z' });
    await writeQueue(ws, { entries: [], reserved: [done, open] });
    await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=all', files: [done, open], started_at: '2026-12-13T10:00:00.000Z' });
    expect(callOptions(0).files).toEqual([open]);
    expect(readQueue(ws).reserved).toEqual([open]);
    expect(readPublishLog()).toMatchObject([{ workspace: ws, count: 1 }]);
  });

  it('after a partial publish on a stopped queue: the published file leaves reserved (counted once), the other goes back to the front', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    const open = writeAd('open', { id: 2, updated_on: '2020-01-01T00:00:00.000Z' });
    const later = writeAd('later');
    await writeQueue(ws, {
      entries: [entry(later, { enqueuedAt: '2026-12-13T11:00:00.000Z' })],
      reserved: [done, open],
      stop: { reason: 'captcha', since: '2026-12-13T10:30:00.000Z' },
    });
    const result = await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=all', files: [done, open], started_at: '2026-12-13T10:00:00.000Z' });
    expect(result).toEqual({ requeued: 1 });
    expect(h.startJob).not.toHaveBeenCalled();
    const state = readQueue(ws);
    expect(state.reserved).toEqual([]);
    expect(state.entries.map((e) => e.file)).toEqual([open, later]);
    expect(readPublishLog()).toMatchObject([{ workspace: ws, count: 1 }]);
  });

  it('answers „all published“, logs it and starts nothing when the stopped run had published every ad', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    await writeQueue(ws, { entries: [], reserved: [done] });
    const job = { command: 'publish --ads=all', files: [done], started_at: '2026-12-13T10:00:00.000Z', output: '' };
    expect(await restartPublishAfterMfa(ws, 'u1', job)).toEqual({ requeued: 0, allPublished: true });
    expect(job.output).toContain('[Limit] alle Anzeigen bereits veröffentlicht – kein erneuter Lauf');
    expect(h.startJob).not.toHaveBeenCalled();
    expect(readQueue(ws).reserved).toEqual([]);
    expect(readPublishLog()).toMatchObject([{ workspace: ws, count: 1 }]);
  });
});

describe('a release that splits into several jobs', () => {
  it('writes each job its own started count, and the request lines only on the first', async () => {
    await writeQueue(ws, {
      entries: [entry('ads/ad_a.yaml', { keepOld: true }), entry('ads/ad_b.yaml'), entry('ads/ad_c.yaml')],
      reserved: [],
    });
    await startReleasedBatch(ws, 'u1', ['ads/ad_a.yaml', 'ads/ad_b.yaml', 'ads/ad_c.yaml'], {
      log: ['[Gebühren] x'], waiting: { count: 4, nextStartAt: '2026-12-13T12:00:00.000Z' },
    });
    expect(callOptions(0).log).toEqual(['[Gebühren] x', expect.stringMatching(/^\[Limit\] 1 Anzeige gestartet – 4 warten, nächster Start \d{2}:\d{2}$/)]);
    expect(callOptions(1).log).toEqual([expect.stringMatching(/^\[Limit\] 2 Anzeigen gestartet – 4 warten, nächster Start \d{2}:\d{2}$/)]);
  });

  it('lists every started job id in the route body', async () => {
    writeAd('a');
    writeAd('b');
    h.startJob.mockImplementation((command, _ws, _uid, _by, _vis, options) => ({ job_id: `j-${h.startJob.mock.calls.length}`, command, ...options }));
    await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'cancelled', since: '2026-12-13T10:30:00.000Z' } });
    // two requests with different keep-old values queue behind the stop, then the stop is lifted and one submit releases both
    await submitPublish(ws, 'u1', { ads: 'new', files: ['ads/ad_a.yaml'] }, { feesConfirmed: false, source: 'manual', keepOld: true });
    const state = readQueue(ws);
    await writeQueue(ws, { ...state, stop: undefined });
    const result = await submitPublish(ws, 'u1', { ads: 'new', files: ['ads/ad_b.yaml'] }, { feesConfirmed: false, source: 'manual' });
    expect(result.startedJobs).toHaveLength(2);
    expect(submitResponseBody(result).job_ids).toEqual(result.startedJobs.map((j) => j.job_id));
  });
});

describe('submitPublish', () => {
  it('queues nothing twice: a second submit of the same ads finds them reserved', async () => {
    const a = writeAd('a');
    const first = await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual' });
    expect(first.started?.job_id).toBe('j1');
    expect(first).toMatchObject({ queued: 0, added: 1, alreadyQueued: 0, rejected: [] });
    h.startJob.mockClear();
    const second = await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual' });
    expect(second.started).toBeUndefined();
    expect(second).toMatchObject({ queued: 0, added: 0, alreadyQueued: 1 });
    expect(h.startJob).not.toHaveBeenCalled();
    expect(readQueue(ws).reserved).toEqual([a]);
  });

  it('starts nothing while a captcha stop holds the queue and reports why', async () => {
    writeAd('a');
    await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'captcha', since: '2026-12-13T10:30:00.000Z' } });
    const result = await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'schedule' });
    expect(result.started).toBeUndefined();
    expect(result).toMatchObject({ queued: 1, waitReason: 'captcha' });
    expect(readQueue(ws).entries[0]).toMatchObject({ source: 'schedule', kind: 'new', inGeneralQuota: true, keepOld: false });
  });

  it('stores the keep-old choice on every queued entry', async () => {
    writeAd('a');
    await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'cancelled', since: '2026-12-13T10:30:00.000Z' } });
    await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual', keepOld: true });
    expect(readQueue(ws).entries[0].keepOld).toBe(true);
  });

  it('marks a republication as due and takes its end date from the own sync', async () => {
    writeAd('old', { id: 5, updated_on: '2020-01-01T00:00:00Z', republication_interval: 7 });
    const entryStats = { views: 0, watchlist: 0, replies: 0, state: 'active', activated_at: null, expires_at: '21.06.2026' };
    seedAdStats(ws, { last_updated: new Date().toISOString(), ads: { 5: { current: entryStats, history: {} } } });
    await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'cancelled', since: '2026-12-13T10:30:00.000Z' } });
    await submitPublish(ws, 'u1', { ads: 'due' }, { feesConfirmed: true, source: 'manual' });
    expect(readQueue(ws).entries[0]).toMatchObject({ kind: 'due', expiresOn: '2026-06-21', feesConfirmed: true });
  });

  it('writes the waiting count and the next start into the job log', async () => {
    setLimit(5);
    for (let i = 0; i < 8; i++) writeAd(`ad${i}`);
    const result = await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual', log: ['[Gebühren] x'] });
    expect(result.queued).toBe(3);
    const log = callOptions(0).log ?? [];
    expect(log[0]).toBe('[Gebühren] x');
    expect(log[1]).toMatch(/^\[Limit\] 5 Anzeigen gestartet – 3 warten, nächster Start \d{2}:\d{2}$/);
  });

  it('logs the rejected ads with their reasons and queues the rest', async () => {
    writeAd('ok');
    writeAd('old', { category: '161/173', special_attributes: {} });
    writeAd('half', { category: CAR.category, special_attributes: {} });
    const result = await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual' });
    expect(result.rejected).toHaveLength(2);
    expect(callOptions(0).log).toEqual(['[Prüfung] 2 Anzeigen nicht eingereiht – unvollständig/veraltet']);
  });

  it('keeps the stale-quota line in the job log of a started batch', async () => {
    writeAd('a');
    const old = new Date(Date.now() - 25 * 3_600_000).toISOString();
    seedAdStats(ws, { last_updated: old, ads: {}, quota: { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 100, liveAds: 100 }], fetched_at: old } });
    await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual' });
    expect(callOptions(0).log).toEqual(['[Kontingent] Daten älter als 24 h – nicht geprüft']);
  });
});
