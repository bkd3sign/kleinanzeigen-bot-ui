import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import type { AdListItem } from '@/types/ad';
import type { Job } from '@/types/bot';
import type { StatsResponse } from '@/types/stats';
import { ApiError } from '@/lib/api/client';
import { getInsertionFee } from '../insertion-fee';
import { publishWithQuota, repeatWithQuota, quotaFullOf, feeRequiredOf, type QuotaPublishDeps, type QuotaChoice } from '../quota-publish';
import type { FeeChoice, FeeDialogPlan } from '../fee-dialog';
import type { FeeNotice } from '../fee-rules';
import type { QuotaDialogPlan } from '../quota-view';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const GENERAL = '161/173';
const CARS = Object.keys(catalog.categories).find((k) => getInsertionFee(catalog, k)?.clusterName === 'Autos')!;
const NOW = Date.parse('2026-11-26T10:10:00.000Z');
const minutesAgo = (min: number) => new Date(NOW - min * 60_000).toISOString();

const ad = (file: string, category: string, id?: number) => ({ file, category, id, active: true, title: file }) as unknown as AdListItem;
const stats = (used: number, ageMin = 1): StatsResponse => ({
  last_updated: minutesAgo(ageMin), ads: {}, syncing: false, sync_status: 'ok',
  quota: { fetched_at: minutesAgo(ageMin), buckets: [{ bucket: 'CONSUMER_GOODS', newAds: used, liveAds: null }] },
});
const job = { job_id: 'j1' } as Job;
// A job that is not a publish: the repeat goes straight to the route.
const noJob = async () => ({ command: 'update --ads=all' }) as unknown as Job;
const quotaFull = (over: Partial<{ used: number; limit: number; free: number; requested: number }> = {}) =>
  new ApiError(409, 'HTTP 409', { error: 'quota_full', bucket: 'CONSUMER_GOODS', used: 100, limit: 100, free: 0, requested: 1, ...over });

function deps(overrides: Partial<QuotaPublishDeps> & { used?: number; ageMin?: number; ads?: AdListItem[]; choice?: QuotaChoice; feeChoice?: FeeChoice } = {}) {
  const { used = 50, ageMin = 1, ads = [ad('ads/a/ad_a.yaml', GENERAL)], choice = 'cancel', feeChoice = 'cancel', ...rest } = overrides;
  const calls = { posts: [] as Record<string, unknown>[], plans: [] as QuotaDialogPlan[], feePlans: [] as FeeDialogPlan[], refreshes: 0, statsFresh: 0 };
  const d: QuotaPublishDeps = {
    getStats: vi.fn(async (fresh: boolean) => { if (fresh) calls.statsFresh++; return stats(used, calls.refreshes ? 0 : ageMin); }),
    refresh: vi.fn(async () => { calls.refreshes++; }),
    loadCatalog: vi.fn(async () => catalog),
    loadAds: vi.fn(async () => ({ ads })),
    post: vi.fn(async (body) => { calls.posts.push(body); return job; }),
    loadFees: vi.fn(async () => ({})),
    ask: vi.fn(async (plan) => { calls.plans.push(plan); return choice; }),
    askFees: vi.fn(async (plan) => { calls.feePlans.push(plan); return feeChoice; }),
    now: () => NOW,
    ...rest,
  };
  return { d, calls };
}

beforeEach(() => vi.clearAllMocks());

describe('publishWithQuota', () => {
  it('starts without a dialog below 80 %', async () => {
    const { d, calls } = deps({ used: 79 });
    const out = await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(out).toEqual({ status: 'started', job });
    expect(d.ask).not.toHaveBeenCalled();
    expect(calls.posts).toEqual([{ ads: 'new' }]);
  });

  it('shows the meter dialog from 80 % on and publishes on confirm', async () => {
    const { d, calls } = deps({ used: 83, choice: 'publish' });
    const out = await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(calls.plans).toEqual([expect.objectContaining({ used: 83, limit: 100, free: 17, requested: 1, price: '1,99 €', offerDraft: false })]);
    expect(out.status).toBe('started');
    expect(calls.posts).toEqual([{ ads: 'new' }]);
  });

  it('starts nothing when the dialog is cancelled', async () => {
    const { d, calls } = deps({ used: 83, choice: 'cancel' });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d)).toEqual({ status: 'cancelled' });
    expect(calls.posts).toEqual([]);
  });

  it('answers „draft“ for the form without publishing', async () => {
    const { d, calls } = deps({ used: 100, choice: 'draft' });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true }, d)).toEqual({ status: 'draft' });
    expect(calls.plans[0]).toMatchObject({ free: 0, offerDraft: true });
    expect(calls.posts).toEqual([]);
  });

  // Kleinanzeigen asked for payment at 96 goods + 4 vehicle parts: the pre-check uses the sum, not the goods alone.
  it('stops before the request at 96 goods + 4 vehicle parts, with the split in the plan', async () => {
    const { d, calls } = deps({ getStats: vi.fn(async () => ({ ...stats(96), quota: { fetched_at: minutesAgo(1), buckets: [
      { bucket: 'CONSUMER_GOODS', newAds: 96, liveAds: null }, { bucket: 'VEHICLE_PARTS', newAds: 4, liveAds: null },
    ] } })) });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d)).toEqual({ status: 'cancelled' });
    expect(calls.plans[0]).toMatchObject({ label: 'Waren & Fahrzeugzubehör', used: 100, free: 0, parts: 'Waren 96 + Fahrzeugzubehör 4' });
    expect(calls.posts).toEqual([]);
  });

  it('does not ask for ads of other buckets, even at 100 %', async () => {
    const { d, calls } = deps({ used: 100, ads: [ad('ads/c/ad_c.yaml', CARS)] });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(d.ask).not.toHaveBeenCalled();
    expect(calls.posts).toHaveLength(1);
  });

  it('does not ask without quota data (nothing is shown that does not work)', async () => {
    const { d, calls } = deps({ getStats: vi.fn(async () => ({ last_updated: null, ads: {}, syncing: false, sync_status: null })) });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(d.ask).not.toHaveBeenCalled();
    expect(calls.posts).toHaveLength(1);
  });

  it('offers the free number as a partial publish: files = first N in list order, uncounted ads kept', async () => {
    const ads = [ad('ads/1.yaml', GENERAL), ad('ads/2.yaml', CARS), ad('ads/3.yaml', GENERAL), ad('ads/4.yaml', GENERAL), ad('ads/5.yaml', GENERAL)];
    const { d, calls } = deps({ used: 97, ads, choice: 'partial' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new', verbose: true } }, d);
    expect(calls.plans[0]).toMatchObject({ free: 3, requested: 4, partialFiles: ['ads/1.yaml', 'ads/2.yaml', 'ads/3.yaml', 'ads/4.yaml'] });
    expect(calls.posts).toEqual([{ ads: 'new', verbose: true, files: ['ads/1.yaml', 'ads/2.yaml', 'ads/3.yaml', 'ads/4.yaml'] }]);
  });

  it('the choice to queue every ad beyond the free slots sends ignore_quota', async () => {
    const ads = Array.from({ length: 5 }, (_, i) => ad(`ads/${i}.yaml`, GENERAL));
    const { d, calls } = deps({ used: 97, ads, choice: 'all' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(calls.posts).toEqual([{ ads: 'new', ignore_quota: true }]);
  });

  describe('while the publish protection is off', () => {
    it('marks the plan before the request and after the 409, so the dialog says „Trotzdem versuchen“; the choice still sends ignore_quota', async () => {
      const ads = Array.from({ length: 5 }, (_, i) => ad(`ads/${i}.yaml`, GENERAL));
      const protectionOn = vi.fn(async () => false);
      const before = deps({ used: 97, ads, choice: 'all', protectionOn });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, before.d);
      expect(before.calls.plans[0]).toMatchObject({ queueRest: false });
      expect(before.calls.posts).toEqual([{ ads: 'new', ignore_quota: true }]);

      const post = vi.fn().mockRejectedValueOnce(quotaFull({ used: 100, free: 0, requested: 2 })).mockResolvedValueOnce(job);
      const after = deps({ used: 10, choice: 'all', post, protectionOn });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, after.d);
      expect(after.calls.plans[0]).toMatchObject({ queueRest: false });
    });

    it('leaves the plan unmarked when the switch is on or cannot be read', async () => {
      const ads = Array.from({ length: 5 }, (_, i) => ad(`ads/${i}.yaml`, GENERAL));
      for (const protectionOn of [vi.fn(async () => true), vi.fn(async () => { throw new Error('offline'); }), undefined]) {
        const { d, calls } = deps({ used: 97, ads, choice: 'cancel', protectionOn });
        await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
        expect(calls.plans[0].queueRest).toBeUndefined();
      }
    });
  });

  it('offers no partial publish for a republication by id', async () => {
    const { d, calls } = deps({ used: 97, ads: [ad('ads/x.yaml', GENERAL, 5200000001), ad('ads/y.yaml', GENERAL, 5200000002)], choice: 'cancel' });
    await publishWithQuota({ ads: '5200000001,5200000002', body: { ads: '5200000001,5200000002' } }, d);
    expect(calls.plans[0]).toMatchObject({ free: 3, requested: 2, partialFiles: null });
  });

  it('counts `force` as ads=all', async () => {
    const { d, calls } = deps({ used: 99, ads: [ad('ads/x.yaml', GENERAL, 1), ad('ads/y.yaml', GENERAL)], choice: 'cancel' });
    await publishWithQuota({ ads: 'all', body: { force: true } }, d);
    expect(calls.plans[0]).toMatchObject({ requested: 2, free: 1 });
  });

  describe('fresh numbers before the dialog', () => {
    it('syncs first at ≥ 80 % when the data is older than 2 minutes, then decides on the new count', async () => {
      const onRefreshing = vi.fn();
      const { d, calls } = deps({ used: 85, ageMin: 5, choice: 'cancel', onRefreshing });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
      expect(calls.refreshes).toBe(1);
      expect(calls.statsFresh).toBe(1);
      expect(onRefreshing).toHaveBeenCalledTimes(1);
      expect(calls.plans[0].fetchedAt).toBe(minutesAgo(0));
    });

    it('does not sync when the data is younger than 2 minutes', async () => {
      const { d, calls } = deps({ used: 85, ageMin: 1, choice: 'cancel' });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
      expect(calls.refreshes).toBe(0);
    });

    it('does not sync below 80 % however old the data is', async () => {
      const { d, calls } = deps({ used: 50, ageMin: 600 });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
      expect(calls.refreshes).toBe(0);
    });

    it('carries on with the old numbers when the sync fails', async () => {
      const { d, calls } = deps({ used: 85, ageMin: 5, choice: 'cancel', refresh: vi.fn(async () => { throw new Error('429'); }) });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
      expect(calls.plans[0]).toMatchObject({ used: 85 });
    });
  });

  describe('409 quota_full from the route', () => {
    it('opens the dialog with the numbers of the server and retries with ignore_quota on „Rest einreihen“', async () => {
      const post = vi.fn()
        .mockRejectedValueOnce(quotaFull({ used: 100, free: 0, requested: 2 }))
        .mockResolvedValueOnce(job);
      const { d, calls } = deps({ used: 10, choice: 'all', post });
      const out = await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true }, d);
      expect(calls.plans).toEqual([expect.objectContaining({ used: 100, limit: 100, free: 0, requested: 2, offerDraft: true, price: '1,99 €' })]);
      expect(post).toHaveBeenLastCalledWith({ ads: 'new', ignore_quota: true });
      expect(out).toEqual({ status: 'started', job });
    });

    it('is cancelled without a second request', async () => {
      const post = vi.fn().mockRejectedValue(quotaFull());
      const { d } = deps({ used: 10, choice: 'cancel', post });
      expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d)).toEqual({ status: 'cancelled' });
      expect(post).toHaveBeenCalledTimes(1);
    });

    it('offers the partial publish with the free number of the server', async () => {
      const ads = Array.from({ length: 4 }, (_, i) => ad(`ads/${i}.yaml`, GENERAL));
      const post = vi.fn().mockRejectedValueOnce(quotaFull({ used: 98, free: 2, requested: 4 })).mockResolvedValueOnce(job);
      const { d, calls } = deps({ used: 10, ads, choice: 'partial', post });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
      expect(calls.plans[0].partialFiles).toEqual(['ads/0.yaml', 'ads/1.yaml']);
      expect(post).toHaveBeenLastCalledWith({ ads: 'new', files: ['ads/0.yaml', 'ads/1.yaml'] });
    });

    it('rethrows every other error', async () => {
      const post = vi.fn().mockRejectedValue(new ApiError(500, 'boom'));
      const { d } = deps({ used: 10, post });
      await expect(publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d)).rejects.toThrow('boom');
    });

    it('does not treat another 409 as a full quota', async () => {
      const post = vi.fn().mockRejectedValue(new ApiError(409, 'Job läuft bereits', { detail: 'Job läuft bereits' }));
      const { d } = deps({ used: 10, post });
      await expect(publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d)).rejects.toThrow('Job läuft bereits');
      expect(d.ask).not.toHaveBeenCalled();
    });

    // The synced 66 + 4 stay below 80 % (no dialog before the request); the server then answers with a run that crosses the limit.
    const splitStats = vi.fn(async () => ({ ...stats(66), quota: { fetched_at: minutesAgo(1), buckets: [
      { bucket: 'CONSUMER_GOODS', newAds: 66, liveAds: null }, { bucket: 'VEHICLE_PARTS', newAds: 4, liveAds: null },
    ] } }));

    it('takes the name of the summed buckets from the server and adds the split when the synced parts add up', async () => {
      const post = vi.fn().mockRejectedValue(new ApiError(409, 'HTTP 409', {
        error: 'quota_full', bucket: 'GENERAL', label: 'Waren & Fahrzeugzubehör', used: 70, limit: 100, free: 30, requested: 31,
      }));
      const { d, calls } = deps({ post, getStats: splitStats });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
      expect(calls.plans[0]).toMatchObject({ label: 'Waren & Fahrzeugzubehör', used: 70, parts: 'Waren 66 + Fahrzeugzubehör 4' });
    });

    it('leaves the split out when the server also counts queued jobs', async () => {
      const post = vi.fn().mockRejectedValue(quotaFull({ used: 71, free: 29, requested: 31 }));
      const { d, calls } = deps({ post, getStats: splitStats });
      await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
      expect(calls.plans[0].parts).toBeNull();
    });
  });

  it('still posts when the friendly layer fails (the server stays the enforcement)', async () => {
    const { d, calls } = deps({ loadCatalog: vi.fn(async () => { throw new Error('offline'); }) });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(calls.posts).toEqual([{ ads: 'new' }]);
  });
});

describe('how many ads „Rest einreihen“ takes in (startsAll)', () => {
  const drafts = [ad('ads/1.yaml', GENERAL), ad('ads/2.yaml', GENERAL), ad('ads/3.yaml', CARS)];

  it('counts every new ad of an `ads=new` run, also those of other buckets (pre-check)', async () => {
    const { d, calls } = deps({ used: 100, ads: drafts, choice: 'cancel' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true }, d);
    expect(calls.plans[0]).toMatchObject({ free: 0, startsAll: 3 });
  });

  it('counts them on the 409 path as well, also when nothing is free', async () => {
    const post = vi.fn().mockRejectedValueOnce(quotaFull({ requested: 2 }));
    const { d, calls } = deps({ ads: drafts, choice: 'cancel', post });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(calls.plans[0]).toMatchObject({ free: 0, startsAll: 3 });
  });

  it('says nothing for a run of ids (it starts exactly those)', async () => {
    const { d, calls } = deps({ used: 100, ads: [ad('ads/x.yaml', GENERAL, 5200000001)], choice: 'cancel' });
    await publishWithQuota({ ads: '5200000001', body: { ads: '5200000001' } }, d);
    expect(calls.plans[0].startsAll).toBeNull();
  });
});

describe('repeatWithQuota', () => {
  it('returns the job of a repeat that passes', async () => {
    const postRepeat = vi.fn().mockResolvedValue(job);
    const { d } = deps();
    expect(await repeatWithQuota('old', { ...d, postRepeat, getJob: noJob })).toBe(job);
    expect(postRepeat).toHaveBeenCalledWith('old', {});
  });

  it('asks on 409 and repeats with ignore_quota on „Rest einreihen“; never offers partial or draft', async () => {
    const postRepeat = vi.fn().mockRejectedValueOnce(quotaFull({ requested: 3 })).mockResolvedValueOnce(job);
    const { d, calls } = deps({ choice: 'all' });
    expect(await repeatWithQuota('old', { ...d, postRepeat, getJob: noJob })).toBe(job);
    expect(calls.plans[0]).toMatchObject({ free: 0, requested: 3, partialFiles: null, offerDraft: false });
    expect(postRepeat).toHaveBeenLastCalledWith('old', { ignore_quota: true });
  });

  it('returns null when the dialog is cancelled (no silent success)', async () => {
    const postRepeat = vi.fn().mockRejectedValue(quotaFull());
    const { d } = deps({ choice: 'cancel' });
    expect(await repeatWithQuota('old', { ...d, postRepeat, getJob: noJob })).toBeNull();
    expect(postRepeat).toHaveBeenCalledTimes(1);
  });

  it('rethrows other errors', async () => {
    const postRepeat = vi.fn().mockRejectedValue(new ApiError(404, 'Job not found'));
    const { d } = deps();
    await expect(repeatWithQuota('old', { ...d, postRepeat, getJob: noJob })).rejects.toThrow('Job not found');
  });
});

describe('quotaFullOf', () => {
  it('reads the numbers from a 409 quota_full and from nothing else', () => {
    expect(quotaFullOf(quotaFull({ used: 98 }))).toMatchObject({ bucket: 'CONSUMER_GOODS', used: 98, limit: 100 });
    expect(quotaFullOf(new ApiError(409, 'x', { error: 'other' }))).toBeNull();
    expect(quotaFullOf(new ApiError(500, 'x', { error: 'quota_full' }))).toBeNull();
    expect(quotaFullOf(new Error('x'))).toBeNull();
    expect(quotaFullOf(new ApiError(409, 'x'))).toBeNull();
  });
});

describe('order of a partial publish: the first N in the order the user sees', () => {
  const ads = ['a', 'b', 'c', 'd', 'e'].map((n) => ad(`ads/${n}.yaml`, GENERAL));
  // The list shows e, c, a, d, b (a sort order); the loader returns the disk order a..e.
  const order = ['ads/e.yaml', 'ads/c.yaml', 'ads/a.yaml', 'ads/d.yaml', 'ads/b.yaml'];

  it('pre-check: files are the first free ones of the visible order, not of the disk order', async () => {
    const { d, calls } = deps({ used: 97, ads, choice: 'partial' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, order }, d);
    expect(calls.plans[0].partialFiles).toEqual(['ads/e.yaml', 'ads/c.yaml', 'ads/a.yaml']);
    expect(calls.posts).toEqual([{ ads: 'new', files: ['ads/e.yaml', 'ads/c.yaml', 'ads/a.yaml'] }]);
  });

  it('409 path: the same order', async () => {
    const post = vi.fn().mockRejectedValueOnce(quotaFull({ used: 98, free: 2, requested: 5 })).mockResolvedValueOnce(job);
    const { d, calls } = deps({ used: 10, ads, choice: 'partial', post });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, order }, d);
    expect(calls.plans[0].partialFiles).toEqual(['ads/e.yaml', 'ads/c.yaml']);
  });

  it('the just-saved ad comes first, the others keep their list order', async () => {
    const { d, calls } = deps({ used: 98, ads, choice: 'partial' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, order: ['ads/d.yaml'] }, d);
    expect(calls.plans[0].partialFiles).toEqual(['ads/d.yaml', 'ads/a.yaml']);
  });
});

describe('repeatWithQuota pre-check', () => {
  const many = Array.from({ length: 8 }, (_, i) => ad(`ads/${i}.yaml`, GENERAL));
  const getJob = async () => ({ command: 'publish --ads=new', files: undefined, ignore_quota: undefined }) as unknown as Job;

  it('asks before the request at ≥ 80 % and repeats with ignore_quota only on „Rest einreihen“', async () => {
    const postRepeat = vi.fn().mockResolvedValue(job);
    const { d, calls } = deps({ used: 97, ads: many, choice: 'all' });
    expect(await repeatWithQuota('old', { ...d, postRepeat, getJob })).toBe(job);
    expect(calls.plans[0]).toMatchObject({ free: 3, requested: 8, partialFiles: null, offerDraft: false });
    expect(postRepeat).toHaveBeenCalledTimes(1);
    expect(postRepeat).toHaveBeenCalledWith('old', { ignore_quota: true });
  });

  it('does nothing when declined', async () => {
    const postRepeat = vi.fn();
    const { d } = deps({ used: 97, ads: many, choice: 'cancel' });
    expect(await repeatWithQuota('old', { ...d, postRepeat, getJob })).toBeNull();
    expect(postRepeat).not.toHaveBeenCalled();
  });

  it('syncs first when the data is older than 2 minutes', async () => {
    const postRepeat = vi.fn().mockResolvedValue(job);
    const { d, calls } = deps({ used: 85, ageMin: 5, ads: many, choice: 'publish' });
    await repeatWithQuota('old', { ...d, postRepeat, getJob });
    expect(calls.refreshes).toBe(1);
    expect(postRepeat).toHaveBeenCalledWith('old', {});
  });

  const jobOf = (over: Record<string, unknown>) => async () => ({ command: 'publish --ads=new', ...over }) as unknown as Job;

  it('counts only the files of a partial job', async () => {
    const postRepeat = vi.fn();
    const { d, calls } = deps({ used: 97, ads: many, choice: 'cancel' });
    await repeatWithQuota('old', { ...d, postRepeat, getJob: jobOf({ files: ['ads/0.yaml', 'ads/1.yaml'] }) });
    expect(calls.plans[0]).toMatchObject({ requested: 2, free: 3 });
  });

  it('does not ask for a job that is not a publish or that already carries the override', async () => {
    const postRepeat = vi.fn().mockResolvedValue(job);
    const { d, calls } = deps({ used: 97, ads: many, choice: 'cancel' });
    await repeatWithQuota('u', { ...d, postRepeat, getJob: jobOf({ command: 'update --ads=all' }) });
    await repeatWithQuota('o', { ...d, postRepeat, getJob: jobOf({ ignore_quota: true }) });
    expect(calls.plans).toHaveLength(0);
    expect(postRepeat).toHaveBeenCalledTimes(2);
  });
});

const feeNotice = (over: Partial<FeeNotice> = {}): FeeNotice => ({ reason: 'price', price: '9,99 €', text: 'Autos ab 30.000 € sind nie kostenlos.', source: 'help', approximate: false, ...over });
const feeRequired = (files: string[]) => new ApiError(409, 'HTTP 409', {
  error: 'fee_required',
  fees: files.map((file) => ({ file, title: file, price: '9,99 €', text: 'kostet Geld' })),
});
const free1 = ad('ads/a/ad_a.yaml', GENERAL);
const free2 = ad('ads/b/ad_b.yaml', GENERAL);
const car = ad('ads/c/ad_c.yaml', CARS);
const run = [free1, car, free2];
const withCar = { ads: run, loadFees: vi.fn(async () => ({ [car.file]: feeNotice() })) };

describe('fee dialog before the request', () => {
  it('asks before the quota check and lists the paid ads', async () => {
    const { d, calls } = deps({ ...withCar, used: 99, feeChoice: 'all', choice: 'cancel' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(calls.feePlans).toEqual([{
      kind: 'publish', offerDraft: false, otherDraft: false, partialFiles: [free1.file, free2.file],
      rows: [{ file: car.file, title: car.file, price: '9,99 €', text: 'Autos ab 30.000 € sind nie kostenlos.' }],
    }]);
    expect(d.ask).toHaveBeenCalledTimes(1);
    expect(calls.posts).toEqual([]);
  });

  it('„Trotzdem versuchen“ sends ignore_fees only and still asks the quota question', async () => {
    const { d, calls } = deps({ ...withCar, used: 100, feeChoice: 'all', choice: 'cancel' });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d)).toEqual({ status: 'cancelled' });
    expect(d.ask).toHaveBeenCalledTimes(1);
    expect(calls.posts).toEqual([]);

    const both = deps({ ...withCar, used: 100, feeChoice: 'all', choice: 'all' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, both.d);
    expect(both.calls.posts).toEqual([{ ads: 'new', ignore_fees: true, ignore_quota: true }]);
  });

  it('„Ohne kostenpflichtige“ posts the free ads in list order', async () => {
    const { d, calls } = deps({ ...withCar, feeChoice: 'partial' });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new', verbose: true } }, d)).toEqual({ status: 'started', job });
    expect(calls.posts).toEqual([{ ads: 'new', verbose: true, files: [free1.file, free2.file], force: undefined }]);
  });

  it('resolves `queued` when the route started no job but queued the ads', async () => {
    const { d } = deps({ ...withCar, feeChoice: 'partial' });
    const queue = { queued: 3, next_start_at: '2026-12-13T12:00:00.000Z', rejected: [], already_queued: 0 };
    d.post = vi.fn().mockResolvedValue(queue);
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d)).toEqual({ status: 'queued', queue });
  });

  it('runs the quota check on the free rest only', async () => {
    const { d, calls } = deps({ ...withCar, used: 99, feeChoice: 'partial', choice: 'publish' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(calls.plans[0]).toMatchObject({ requested: 2, free: 1 });
    expect(calls.posts).toEqual([{ ads: 'new', files: [free1.file, free2.file], force: undefined }]);
  });

  it('offers no partial run when nothing else remains or the run is not „new“', async () => {
    const only = deps({ ads: [car], loadFees: withCar.loadFees, feeChoice: 'cancel' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, only.d);
    expect(only.calls.feePlans[0].partialFiles).toBeNull();

    const published = { ...car, id: 7 } as AdListItem;
    const ids = deps({ ads: [free1, published], loadFees: vi.fn(async () => ({ [car.file]: feeNotice() })), feeChoice: 'cancel' });
    await publishWithQuota({ ads: '7', body: { ads: '7' } }, ids.d);
    expect(ids.calls.feePlans[0].partialFiles).toBeNull();
  });

  it('offers no partial run from the form when its own ad is the paid one: the rest would be other drafts', async () => {
    const form = deps({ ...withCar, feeChoice: 'cancel' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true, order: [car.file] }, form.d);
    expect(form.calls.feePlans[0]).toMatchObject({ partialFiles: null, otherDraft: false });

    const post = vi.fn().mockRejectedValueOnce(feeRequired([car.file]));
    const server = deps({ ads: run, post, feeChoice: 'cancel' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true, order: [car.file] }, server.d);
    expect(server.calls.feePlans[0]).toMatchObject({ partialFiles: null, otherDraft: false });
  });

  it('from the form with a free ad and a paid other draft: offers the free ads and says „other draft“', async () => {
    const form = deps({ ...withCar, feeChoice: 'partial' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true, order: [free1.file] }, form.d);
    expect(form.calls.feePlans[0]).toMatchObject({ otherDraft: true, offerDraft: true, partialFiles: [free1.file, free2.file] });
    expect(form.calls.posts).toEqual([{ ads: 'new', files: [free1.file, free2.file], force: undefined }]);
  });

  it('asks nothing for an estimate from the local list (hint only, never a stop)', async () => {
    const estimate = deps({ ads: run, loadFees: async () => ({ [car.file]: feeNotice({ reason: 'live-limit', approximate: true }) }) });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, estimate.d);
    expect(estimate.d.askFees).not.toHaveBeenCalled();
  });

  it('„Abbrechen“ starts nothing, „Als Entwurf speichern“ ends as a draft', async () => {
    const cancel = deps({ ...withCar, feeChoice: 'cancel' });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, cancel.d)).toEqual({ status: 'cancelled' });
    expect(cancel.calls.posts).toEqual([]);
    const draft = deps({ ...withCar, feeChoice: 'draft' });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true }, draft.d)).toEqual({ status: 'draft' });
    expect(draft.calls.feePlans[0].offerDraft).toBe(true);
  });

  it('shows nothing for free ads, a „quota-full“ notice or a failed fee lookup', async () => {
    const quotaOnly = deps({ ads: run, loadFees: async () => ({ [free1.file]: feeNotice({ reason: 'quota-full' }) }) });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, quotaOnly.d);
    const failed = deps({ ads: run, loadFees: async () => { throw new Error('offline'); } });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, failed.d);
    expect(quotaOnly.d.askFees).not.toHaveBeenCalled();
    expect(failed.d.askFees).not.toHaveBeenCalled();
    expect(failed.calls.posts).toEqual([{ ads: 'new' }]);
  });
});

describe('409 fee_required', () => {
  it('asks with the server\'s paid ads and retries with ignore_fees on „Trotzdem versuchen“', async () => {
    const post = vi.fn().mockRejectedValueOnce(feeRequired([car.file])).mockResolvedValueOnce(job);
    const { d, calls } = deps({ ads: run, post, feeChoice: 'all' });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d)).toEqual({ status: 'started', job });
    expect(calls.feePlans[0].rows).toEqual([{ file: car.file, title: car.file, price: '9,99 €', text: 'kostet Geld' }]);
    expect(post).toHaveBeenLastCalledWith({ ads: 'new', ignore_fees: true });
  });

  it('from the form with a free ad: the paid other draft is named as such and the partial run is offered', async () => {
    const post = vi.fn().mockRejectedValueOnce(feeRequired([car.file])).mockResolvedValueOnce(job);
    const { d, calls } = deps({ ads: run, post, feeChoice: 'partial' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true, order: [free1.file] }, d);
    expect(calls.feePlans[0]).toMatchObject({ otherDraft: true, offerDraft: true, partialFiles: [free1.file, free2.file] });
    expect(post).toHaveBeenLastCalledWith({ ads: 'new', files: [free1.file, free2.file], force: undefined });
  });

  it('„Ohne kostenpflichtige“ retries with the free files', async () => {
    const post = vi.fn().mockRejectedValueOnce(feeRequired([car.file])).mockResolvedValueOnce(job);
    const { d, calls } = deps({ ads: run, post, feeChoice: 'partial' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' }, order: [free2.file, car.file, free1.file] }, d);
    expect(calls.feePlans[0].partialFiles).toEqual([free2.file, free1.file]);
    expect(post).toHaveBeenLastCalledWith({ ads: 'new', files: [free2.file, free1.file], force: undefined });
  });

  it('„Abbrechen“ and „Als Entwurf speichern“ end the flow', async () => {
    const post = vi.fn().mockRejectedValue(feeRequired([car.file]));
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, deps({ ads: run, post, feeChoice: 'cancel' }).d)).toEqual({ status: 'cancelled' });
    expect(await publishWithQuota({ ads: 'new', body: { ads: 'new' }, offerDraft: true }, deps({ ads: run, post, feeChoice: 'draft' }).d)).toEqual({ status: 'draft' });
  });

  it('still shows the quota dialog after a partial choice when the server then answers quota_full', async () => {
    const post = vi.fn().mockRejectedValueOnce(feeRequired([car.file])).mockRejectedValueOnce(quotaFull({ used: 99, free: 1, requested: 2 })).mockResolvedValueOnce(job);
    const { d, calls } = deps({ ads: run, post, feeChoice: 'partial', choice: 'all' });
    await publishWithQuota({ ads: 'new', body: { ads: 'new' } }, d);
    expect(calls.plans[0]).toMatchObject({ startsAll: 2 });
    expect(post).toHaveBeenLastCalledWith({ ads: 'new', files: [free1.file, free2.file], force: undefined, ignore_quota: true });
  });

  it('feeRequiredOf reads only the fee answer', () => {
    expect(feeRequiredOf(feeRequired(['x']))?.[0].file).toBe('x');
    expect(feeRequiredOf(quotaFull())).toBeNull();
    expect(feeRequiredOf(new ApiError(500, 'x', { error: 'fee_required', fees: [{}] }))).toBeNull();
    expect(feeRequiredOf(new Error('x'))).toBeNull();
  });
});

describe('repeatWithQuota on fee_required', () => {
  it('„Trotzdem versuchen“ repeats with ignore_fees only, no partial button', async () => {
    const postRepeat = vi.fn().mockRejectedValueOnce(feeRequired([car.file])).mockResolvedValueOnce(job);
    const { d, calls } = deps({ feeChoice: 'all' });
    expect(await repeatWithQuota('old', { ...d, postRepeat, getJob: noJob })).toBe(job);
    expect(calls.feePlans[0].partialFiles).toBeNull();
    expect(postRepeat).toHaveBeenLastCalledWith('old', { ignore_fees: true });
  });

  it('a quota 409 after the fee override is asked about on its own and adds only ignore_quota', async () => {
    const postRepeat = vi.fn().mockRejectedValueOnce(feeRequired([car.file])).mockRejectedValueOnce(quotaFull()).mockResolvedValueOnce(job);
    const { d, calls } = deps({ feeChoice: 'all', choice: 'all' });
    expect(await repeatWithQuota('old', { ...d, postRepeat, getJob: noJob })).toBe(job);
    expect(calls.plans).toHaveLength(1);
    expect(postRepeat).toHaveBeenLastCalledWith('old', { ignore_fees: true, ignore_quota: true });
  });

  it('the quota dialog alone never sends ignore_fees', async () => {
    const postRepeat = vi.fn().mockRejectedValueOnce(quotaFull()).mockResolvedValueOnce(job);
    const { d } = deps({ choice: 'all' });
    await repeatWithQuota('old', { ...d, postRepeat, getJob: noJob });
    expect(postRepeat).toHaveBeenLastCalledWith('old', { ignore_quota: true });
  });

  it('cancel and draft repeat nothing', async () => {
    const postRepeat = vi.fn().mockRejectedValue(feeRequired([car.file]));
    expect(await repeatWithQuota('old', { ...deps({ feeChoice: 'cancel' }).d, postRepeat, getJob: noJob })).toBeNull();
    expect(postRepeat).toHaveBeenCalledTimes(1);
  });
});
