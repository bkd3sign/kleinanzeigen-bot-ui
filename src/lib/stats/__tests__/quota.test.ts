import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import { getInsertionFee } from '@/lib/ads/insertion-fee';

const { jobs } = vi.hoisted(() => ({ jobs: new Map<string, Record<string, unknown>>() }));
vi.mock('@/lib/bot/jobs', () => ({ jobs }));

const adListReads = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/ads/ad-list', async (importOriginal) => {
  const original = await importOriginal<typeof AdListModule>();
  return { ...original, buildAdList: (...args: Parameters<typeof original.buildAdList>) => { adListReads.count++; return original.buildAdList(...args); } };
});

import { checkPublishQuota, generalQuotaSnapshot, quotaFullMessage, isQuotaStale } from '../quota';
import { adsSelectorOfCommand } from '@/lib/bot/ads-selector';
import type * as AdListModule from '@/lib/ads/ad-list';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const GENERAL = '161/173';
const CARS = Object.keys(catalog.categories).find((k) => getInsertionFee(catalog, k)?.clusterName === 'Autos')!;

let ws: string;

function writeAd(name: string, fields: Record<string, unknown>, dir = 'ads'): string {
  const file = path.join(ws, dir, `ad_${name}.yaml`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, yaml.dump({ title: name, category: GENERAL, active: true, ...fields }));
  return path.relative(ws, file);
}

function setQuota(buckets: Array<{ bucket: string; newAds: number; liveAds?: number | null }>): void {
  const quota = { buckets: buckets.map((b) => ({ liveAds: null, ...b })), fetched_at: new Date().toISOString() };
  fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({ last_updated: quota.fetched_at, ads: {}, quota }));
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

beforeEach(() => { ws = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-')); jobs.clear(); });
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('checkPublishQuota: what it needs', () => {
  it('lets everything through without any stats (no limit known is no stop)', () => {
    writeAd('a', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });

  it('lets everything through for an old stats file without quota', () => {
    writeAd('a', {});
    fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({ last_updated: '2026-11-01T00:00:00Z', ads: {} }));
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });

  it('lets a run through that creates no new listing in the bucket', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }]);
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true }); // no ads at all
    writeAd('inactive', { active: false });
    writeAd('online', { id: 7, updated_on: daysAgo(1), republication_interval: 7 });
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });
});

describe('checkPublishQuota: consumer goods bucket', () => {
  it('passes while the free slots cover the new ads', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 98 }]);
    writeAd('a', {}); writeAd('b', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });

  it('stops at 100 of 100 with the numbers the dialog needs', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }]);
    writeAd('a', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({
      ok: false, code: 'quota_full', bucket: 'GENERAL', label: 'Waren', used: 100, limit: 100, free: 0, requested: 1,
    });
  });

  it('stops a run that would cross 100 % and says how many are free', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 98 }]);
    for (const n of ['a', 'b', 'c', 'd', 'e']) writeAd(n, {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toMatchObject({ ok: false, used: 98, limit: 100, free: 2, requested: 5 });
  });

  it('counts at 99 and 101 used like Kleinanzeigen does (free never negative)', () => {
    writeAd('a', {});
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 99 }]);
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 101 }]);
    expect(checkPublishQuota(ws, { ads: 'new' })).toMatchObject({ ok: false, used: 101, free: 0 });
  });

  it('checks explicit ids and ads=all', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }]);
    writeAd('online', { id: 123, updated_on: daysAgo(1), republication_interval: 7 });
    expect(checkPublishQuota(ws, { ads: '123' })).toMatchObject({ ok: false, requested: 1 });
    expect(checkPublishQuota(ws, { ads: 'all' })).toMatchObject({ ok: false, requested: 1 });
    expect(checkPublishQuota(ws, { ads: '999' })).toEqual({ ok: true });
  });

  it('counts due republications as new listings (the bot deletes and re-creates them)', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }]);
    writeAd('fresh', { id: 1, updated_on: daysAgo(1), republication_interval: 7 });
    expect(checkPublishQuota(ws, { ads: 'due' })).toEqual({ ok: true });
    writeAd('old', { id: 2, updated_on: daysAgo(10), republication_interval: 7 });
    expect(checkPublishQuota(ws, { ads: 'due' })).toMatchObject({ ok: false, requested: 1 });
  });

  it('counts only the chosen files of a partial publish', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 98 }]);
    const a = writeAd('a', {}); const b = writeAd('b', {}); writeAd('c', {});
    expect(checkPublishQuota(ws, { ads: 'new', files: [a, b] })).toEqual({ ok: true });
    expect(checkPublishQuota(ws, { ads: 'new' })).toMatchObject({ ok: false, requested: 3, free: 2 });
  });
  it('adds up several keywords without counting an ad twice', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 98 }]);
    writeAd('new1', {});
    writeAd('due1', { id: 5, updated_on: daysAgo(30), republication_interval: 7 });
    expect(checkPublishQuota(ws, { ads: 'new,due' })).toEqual({ ok: true });
    expect(checkPublishQuota(ws, { ads: 'new,all' })).toEqual({ ok: true }); // new1 once, due1 once
    writeAd('new2', {});
    expect(checkPublishQuota(ws, { ads: 'new,due' })).toMatchObject({ ok: false, requested: 3, free: 2 });
  });

  // The bot refuses a selector that mixes keywords and ids: no run, nothing to stop.
  it('counts nothing for a mixed keyword/id selector', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }]);
    writeAd('new1', {});
    expect(checkPublishQuota(ws, { ads: 'new,5' })).toEqual({ ok: true });
  });

  it('does not count archived or inactive ads', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }]);
    writeAd('off', { active: false });
    writeAd('old', { active: false, id: 3 }, 'archive');
    expect(checkPublishQuota(ws, { ads: 'all' })).toEqual({ ok: true });
  });
});

describe('checkPublishQuota: buckets without a proven limit never stop', () => {
  it('ignores ads of other categories even when their bucket looks full', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }, { bucket: 'VEHICLE_PARTS', newAds: 500 }]);
    writeAd('car', { category: CARS });
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });

  it('is not stopped by an unknown bucket alone', () => {
    setQuota([{ bucket: 'SOMETHING_NEW', newAds: 9999 }]);
    writeAd('a', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });

  it('counts only the general ads of a mixed run', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 99 }]);
    writeAd('car1', { category: CARS }); writeAd('car2', { category: CARS }); writeAd('g', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });

  it('ignores an ad with an unknown or missing category', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }]);
    writeAd('x', { category: 'nope/1' }); writeAd('y', { category: null });
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });
});

// Kleinanzeigen asked for payment at CONSUMER_GOODS 96 + VEHICLE_PARTS 4: both buckets fill one limit.
describe('checkPublishQuota: goods and vehicle parts share one limit', () => {
  const PARTS = '210/223/reifen_felgen';

  it('stops a goods ad when goods and vehicle parts add up to the limit', () => {
    setQuota([{ bucket: 'VEHICLE_PARTS', newAds: 4 }, { bucket: 'CONSUMER_GOODS', newAds: 96 }]);
    writeAd('a', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({
      ok: false, code: 'quota_full', bucket: 'GENERAL', label: 'Waren & Fahrzeugzubehör', used: 100, limit: 100, free: 0, requested: 1,
    });
  });

  it('counts a vehicle-parts ad against the same limit', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 99 }, { bucket: 'VEHICLE_PARTS', newAds: 1 }]);
    writeAd('tyres', { category: PARTS });
    expect(checkPublishQuota(ws, { ads: 'new' })).toMatchObject({ ok: false, used: 100, free: 0, requested: 1 });
  });

  it('lets the free slots of the sum through and stops one more', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 95 }, { bucket: 'VEHICLE_PARTS', newAds: 3 }]);
    writeAd('a', {}); writeAd('tyres', { category: PARTS });
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
    writeAd('b', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toMatchObject({ ok: false, used: 98, free: 2, requested: 3 });
  });

  it('stops at a full limit that only vehicle parts used', () => {
    setQuota([{ bucket: 'VEHICLE_PARTS', newAds: 100 }]);
    writeAd('a', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toMatchObject({ ok: false, label: 'Fahrzeugzubehör', used: 100, free: 0 });
  });

  it('leaves cars outside the shared limit', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 96 }, { bucket: 'VEHICLE_PARTS', newAds: 4 }, { bucket: 'CARS', newAds: 1 }]);
    writeAd('car', { category: CARS });
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });
});

describe('quotaFullMessage', () => {
  it('names used and limit', () => {
    expect(quotaFullMessage({ ok: false, code: 'quota_full', bucket: 'GENERAL', label: 'Waren', used: 100, limit: 100, free: 0, requested: 2 })).toBe('100 von 100 genutzt');
  });
});

describe('adsSelectorOfCommand', () => {
  it('maps --force to all (it wins over --ads, like buildFlags), no flag to due', () => {
    expect(adsSelectorOfCommand('publish --force')).toBe('all');
    expect(adsSelectorOfCommand('publish --force --verbose')).toBe('all');
    expect(adsSelectorOfCommand('publish --ads=new --force')).toBe('all');
    expect(adsSelectorOfCommand('publish --ads=new --keep-old')).toBe('new');
    expect(adsSelectorOfCommand('publish --ads=1,2')).toBe('1,2');
    expect(adsSelectorOfCommand('publish')).toBe('due');
  });
});

describe('isQuotaStale', () => {
  const stamp = (fetchedAt: string) => fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({ last_updated: fetchedAt, ads: {}, quota: { buckets: [], fetched_at: fetchedAt } }));

  it('is true after 24 h, false before, false without quota', () => {
    expect(isQuotaStale(ws)).toBe(false);
    stamp(new Date(Date.now() - 23 * 3_600_000).toISOString());
    expect(isQuotaStale(ws)).toBe(false);
    stamp(new Date(Date.now() - 25 * 3_600_000).toISOString());
    expect(isQuotaStale(ws)).toBe(true);
  });

  it('treats an unreadable timestamp as stale', () => {
    stamp('garbage');
    expect(isQuotaStale(ws)).toBe(true);
  });
});

describe('checkPublishQuota: queued and running publishes', () => {
  const job = (id: string, fields: Record<string, unknown>) => jobs.set(id, { job_id: id, workspace: ws, status: 'queued', command: 'publish --ads=new', ...fields });

  it('adds the new general ads of queued/running/paused publishes to the used slots', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 97 }]);
    writeAd('a', {}); writeAd('b', {});
    job('q1', { files: ['ads/ad_a.yaml'] });
    job('q2', { status: 'running', files: ['ads/ad_b.yaml'] });
    writeAd('c', {}); writeAd('d', {});
    // a and b are claimed by the jobs (99 used); the request itself creates c and d
    expect(checkPublishQuota(ws, { ads: 'new' })).toMatchObject({ ok: false, used: 99, free: 1, requested: 2 });
  });

  // The same ad file is counted once, however many queued jobs cover it and whether or not the request names it too.
  it('counts an ad once across several pending jobs and the request itself', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 95 }]);
    const files = [writeAd('a', {}), writeAd('b', {})];
    job('q1', { files });
    job('q2', { status: 'running', files });
    job('q3', { status: 'waiting_for_user', files });
    // q1-q3 all cover a and b: 97 used, nothing of the request is left to create
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
    writeAd('c', {}); writeAd('d', {}); writeAd('e', {}); writeAd('f', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toMatchObject({ ok: false, used: 97, free: 3, requested: 4 });
  });

  it('leaves a numeric category in a YAML file alone instead of throwing', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 100 }]);
    writeAd('num', { category: 161 });
    expect(checkPublishQuota(ws, { ads: 'all' })).toEqual({ ok: true });
    job('q1', {});
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });

  it('counts a queued partial publish by its files only', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 98 }]);
    const a = writeAd('a', {}); const b = writeAd('b', {}); const c = writeAd('c', {});
    job('q1', { files: [a] });
    expect(checkPublishQuota(ws, { ads: 'new', files: [b] })).toEqual({ ok: true });
    expect(checkPublishQuota(ws, { ads: 'new', files: [b, c] })).toMatchObject({ ok: false, used: 99, free: 1, requested: 2 });
  });

  it('ignores other workspaces, finished jobs and other commands', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 99 }]);
    writeAd('a', {});
    job('x1', { workspace: '/elsewhere' });
    job('x2', { status: 'completed' });
    job('x3', { status: 'failed' });
    job('x4', { command: 'update --ads=all' });
    expect(checkPublishQuota(ws, { ads: 'new' })).toEqual({ ok: true });
  });
});

describe('generalQuotaSnapshot: ads are read only for pending publishes', () => {
  const job = (fields: Record<string, unknown>) => jobs.set('j', { job_id: 'j', workspace: ws, status: 'queued', command: 'publish --ads=new', ...fields });

  it('counts nothing and parses no ad while no publish job is pending', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 97 }]);
    writeAd('a', {});
    adListReads.count = 0;
    expect(generalQuotaSnapshot(ws)).toMatchObject({ used: 97, limit: 100, free: 3 });
    expect(adListReads.count).toBe(0);
    job({ status: 'completed' });
    expect(generalQuotaSnapshot(ws)).toMatchObject({ used: 97 });
    expect(adListReads.count).toBe(0);
  });

  it('adds the ads of a pending publish, reading the list once', () => {
    setQuota([{ bucket: 'CONSUMER_GOODS', newAds: 97 }]);
    writeAd('a', {}); writeAd('b', {});
    job({});
    adListReads.count = 0;
    expect(generalQuotaSnapshot(ws)).toMatchObject({ used: 99, free: 1 });
    expect(adListReads.count).toBe(1);
  });
});
