import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  queueBusy: false,
  jobRunning: false,
  loadPriceComparison: vi.fn(),
}));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => h.queueBusy }));
vi.mock('@/lib/bot/jobs', () => ({ isWorkspaceJobRunning: () => h.jobRunning }));
vi.mock('@/lib/bot/archive', () => ({ resolveArchiveDir: (ws: string) => path.join(ws, 'archive') }));
vi.mock('@/lib/ads/normalize-attributes', () => ({ loadCatAttrsData: () => ({ categories: {} }) }));
vi.mock('@/lib/ka/price', () => ({
  loadPriceComparison: h.loadPriceComparison,
  priceAttributes: (_catalog: unknown, _category: string, values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])),
}));

import {
  MAX_PER_RUN, SUGGESTION_MAX_AGE_MS, dueAds, priceInputKey, resetPriceSuggestionState, runPriceSuggestions,
} from '../price-suggestions';
import { loadStats } from '../stats-fetcher';
import { seedAdStats } from '@/lib/store/__tests__/seed';
import { checkKaAccount } from '@/lib/store/ka-account';

const CATALOG = { categories: {} } as never;
const DAY = 24 * 60 * 60_000;
const ok = (recommended: number) => ({
  status: 'ok',
  comparison: { recommendedPrice: recommended, minTypicalRange: recommended - 20, maxTypicalRange: recommended + 30, buckets: [], offers: [{}, {}, {}] },
});

let ws: string;

let seeded: { last_updated: string; ads: Record<string, unknown> };

function addAd(id: number, extra: Record<string, unknown> = {}, record: Record<string, unknown> = {}) {
  const ad = { id, type: 'OFFER', active: true, title: `Anzeige ${id}`, category: '161/173', price: 100, price_type: 'FIXED', ...extra };
  fs.writeFileSync(path.join(ws, `ad_${id}.yaml`), Object.entries(ad).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n'));
  seeded.ads[id] = { current: { views: 1, watchlist: 0, replies: 0, state: 'active', activated_at: null, expires_at: null }, history: {}, ...record };
  seedAdStats(ws, seeded);
}

const stored = (id: number) => loadStats(ws).ads[String(id)].price_suggestion;
const run = () => runPriceSuggestions(ws, { pauseMs: 0 });

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'price-sugg-'));
  seeded = { last_updated: 'x', ads: {} };
  h.queueBusy = false;
  h.jobRunning = false;
  h.loadPriceComparison.mockReset().mockResolvedValue(ok(120));
  resetPriceSuggestionState();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('priceInputKey', () => {
  const ad = { title: ' Rad ', category: '1/2', special_attributes: { a: 'x' } };
  it('depends on title, category and attributes, not on whitespace around the title', () => {
    expect(priceInputKey(CATALOG, ad)).toBe(priceInputKey(CATALOG, { ...ad, title: 'Rad' }));
    expect(priceInputKey(CATALOG, ad)).not.toBe(priceInputKey(CATALOG, { ...ad, title: 'Rad 2' }));
    expect(priceInputKey(CATALOG, ad)).not.toBe(priceInputKey(CATALOG, { ...ad, category: '1/3' }));
    expect(priceInputKey(CATALOG, ad)).not.toBe(priceInputKey(CATALOG, { ...ad, special_attributes: { a: 'y' } }));
  });
});

describe('dueAds', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  const ad = (id: number) => ({ id, title: `T${id}`, category: '1/2', special_attributes: {}, price: 10 });
  const record = (state: string, suggestion?: object) => ({ current: { state }, history: {}, ...(suggestion ? { price_suggestion: suggestion } : {}) });
  const suggestion = (id: number, fetchedAt: string, key = priceInputKey(CATALOG, ad(id))) => ({ recommended: 1, min: 1, max: 1, offers: 1, for_input: key, fetched_at: fetchedAt });

  it('takes ads without a section, older than a week or with changed inputs; skips fresh ones and offline ads', () => {
    const stats = {
      last_updated: '',
      ads: {
        1: record('active'),
        2: record('active', suggestion(2, '2026-12-11T00:00:00Z')),
        3: record('active', suggestion(3, '2026-12-01T00:00:00Z')),
        4: record('active', suggestion(4, '2026-12-11T00:00:00Z', 'other')),
        5: record('paused'),
      },
    } as never;
    expect(dueAds(stats, [1, 2, 3, 4, 5, 6].map(ad), CATALOG, now, 10).map((a) => a.id)).toEqual([1, 3, 4]);
  });

  it('orders oldest first and honours the limit', () => {
    const stats = {
      last_updated: '',
      ads: { 1: record('active', suggestion(1, '2026-11-20T00:00:00Z')), 2: record('active'), 3: record('active', suggestion(3, '2026-11-01T00:00:00Z')) },
    } as never;
    expect(dueAds(stats, [1, 2, 3].map(ad), CATALOG, now, 2).map((a) => a.id)).toEqual([2, 3]);
  });

  it('treats exactly one week as fresh', () => {
    const stats = { last_updated: '', ads: { 1: record('active', suggestion(1, new Date(now - SUGGESTION_MAX_AGE_MS).toISOString())) } } as never;
    expect(dueAds(stats, [ad(1)], CATALOG, now, 5)).toEqual([]);
  });
});

describe('runPriceSuggestions', () => {
  it('stores the recommendation of an online ad (idle, answer ok)', async () => {
    addAd(1);
    await expect(run()).resolves.toBe('done');
    expect(stored(1)).toMatchObject({ recommended: 120, min: 100, max: 150, offers: 3, for_input: expect.any(String) });
    expect(Date.parse(stored(1)!.fetched_at)).not.toBeNaN();
  });

  it('ignores ads that are not online, not active, wanted, or without a price', async () => {
    addAd(1, { active: false });
    addAd(2, { type: 'WANTED' });
    addAd(3, { price_type: 'GIVE_AWAY' });
    addAd(4, { price: 0 });
    addAd(5, {}, { current: { state: 'paused' } });
    fs.writeFileSync(path.join(ws, 'ad_6.yaml'), 'title: draft\ncategory: 1/2\nprice: 5\n');
    await run();
    expect(h.loadPriceComparison).not.toHaveBeenCalled();
  });

  it('asks at most five ads per run, oldest first, and the rest follow next run', async () => {
    for (let id = 1; id <= 7; id++) addAd(id);
    await run();
    expect(h.loadPriceComparison).toHaveBeenCalledTimes(MAX_PER_RUN);
    await run();
    expect(h.loadPriceComparison).toHaveBeenCalledTimes(MAX_PER_RUN + 2);
    for (let id = 1; id <= 7; id++) expect(stored(id)).toBeDefined();
  });

  it('asks again for a stale section and when the ad inputs changed, not for a fresh one', async () => {
    const old = new Date(Date.now() - 8 * DAY).toISOString();
    addAd(1, {}, { price_suggestion: { recommended: 1, min: 1, max: 1, offers: 1, for_input: 'x', fetched_at: old } });
    await run();
    expect(h.loadPriceComparison).toHaveBeenCalledTimes(1);
    await run();
    expect(h.loadPriceComparison).toHaveBeenCalledTimes(1);
    addAd(1, { title: 'Neu' }, { price_suggestion: stored(1) });
    await run();
    expect(h.loadPriceComparison).toHaveBeenCalledTimes(2);
  });

  describe('contention', () => {
    it('does not ask while a bot job holds the queue (incl. the post-job sync) and retries once it is free', async () => {
      addAd(1);
      h.queueBusy = true;
      await expect(run()).resolves.toBe('busy');
      expect(h.loadPriceComparison).not.toHaveBeenCalled();
      h.queueBusy = false;
      await expect(run()).resolves.toBe('done');
      expect(stored(1)).toBeDefined();
    });

    it('does not ask while a job of the workspace runs', async () => {
      addAd(1);
      h.jobRunning = true;
      await expect(run()).resolves.toBe('busy');
      expect(h.loadPriceComparison).not.toHaveBeenCalled();
    });

    it('stops when the browser becomes busy mid-run and keeps what was stored', async () => {
      addAd(1);
      addAd(2);
      h.loadPriceComparison.mockImplementationOnce(async () => { h.queueBusy = true; return ok(110); });
      await expect(run()).resolves.toBe('busy');
      expect(h.loadPriceComparison).toHaveBeenCalledTimes(1);
      expect(stored(1)?.recommended).toBe(110);
      expect(stored(2)).toBeUndefined();
    });

    it('stops on busy/unreachable without storing anything, then the next run recovers (error clears)', async () => {
      addAd(1);
      addAd(2);
      h.loadPriceComparison.mockResolvedValueOnce({ status: 'unreachable' });
      await expect(run()).resolves.toBe('stopped');
      expect(h.loadPriceComparison).toHaveBeenCalledTimes(1);
      expect(stored(1)).toBeUndefined();
      await expect(run()).resolves.toBe('done');
      expect(stored(1)).toBeDefined();
      expect(stored(2)).toBeDefined();
    });

    it.each(['blocked', 'no-session', 'expired'] as const)('%s ends the run without storing', async (status) => {
      addAd(1);
      addAd(2);
      h.loadPriceComparison.mockResolvedValue({ status });
      await expect(run()).resolves.toBe('stopped');
      expect(h.loadPriceComparison).toHaveBeenCalledTimes(1);
      expect(stored(1)).toBeUndefined();
    });

    it('stores nothing for no-data, goes on with the next ad and does not ask that ad again for the same inputs', async () => {
      addAd(1);
      addAd(2);
      h.loadPriceComparison.mockResolvedValueOnce({ status: 'no-data' });
      await expect(run()).resolves.toBe('done');
      expect(stored(1)).toBeUndefined();
      expect(stored(2)).toBeDefined();
      await run();
      expect(h.loadPriceComparison).toHaveBeenCalledTimes(2);
    });

    it('does not count a category without comparison (not-asked) against the limit', async () => {
      for (let id = 1; id <= 6; id++) addAd(id);
      h.loadPriceComparison.mockResolvedValueOnce({ status: 'not-asked' });
      await run();
      expect(h.loadPriceComparison).toHaveBeenCalledTimes(MAX_PER_RUN + 1);
    });

    it('logs a changed answer format once and stops', async () => {
      addAd(1);
      h.loadPriceComparison.mockResolvedValue({ status: 'format-changed' });
      await expect(run()).resolves.toBe('stopped');
      await expect(run()).resolves.toBe('stopped');
      expect(vi.mocked(console.warn).mock.calls.filter(([line]) => String(line).includes('unknown format'))).toHaveLength(1);
      expect(stored(1)).toBeUndefined();
    });

    it('does not run twice at once for a workspace', async () => {
      addAd(1);
      const pending = Promise.withResolvers<unknown>();
      h.loadPriceComparison.mockReturnValue(pending.promise);
      const first = run();
      await expect(run()).resolves.toBe('running');
      pending.resolve(ok(100));
      await first;
    });

    it('does not store a section for an ad the sync removed meanwhile', async () => {
      addAd(1);
      h.loadPriceComparison.mockImplementationOnce(async () => {
        seedAdStats(ws, { last_updated: 'x', ads: {} });
        return ok(100);
      });
      await run();
      expect(loadStats(ws).ads['1']).toBeUndefined();
    });
  });
});

describe('runPriceSuggestions with another Kleinanzeigen account', () => {
  const session = (userId: number) => {
    fs.mkdirSync(path.join(ws, '.temp'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.temp', 'login-session.json'), JSON.stringify({ cookies: 'a=b', userId }));
  };

  it('asks nothing and stores nothing while the stored account differs from the session', async () => {
    await checkKaAccount(ws, 1);
    session(2);
    addAd(1);
    await expect(run()).resolves.toBe('stopped');
    expect(h.loadPriceComparison).not.toHaveBeenCalled();
    expect(stored(1)).toBeUndefined();
  });

  it('stops before storing an answer when the account changed during the run', async () => {
    await checkKaAccount(ws, 1);
    session(1);
    addAd(1);
    addAd(2);
    h.loadPriceComparison.mockImplementation(async () => {
      session(2);
      return ok(120);
    });
    await expect(run()).resolves.toBe('stopped');
    expect(h.loadPriceComparison).toHaveBeenCalledTimes(1);
    expect(stored(1)).toBeUndefined();
    expect(stored(2)).toBeUndefined();
  });

  it('runs as usual for the stored account', async () => {
    await checkKaAccount(ws, 1);
    session(1);
    addAd(1);
    await expect(run()).resolves.toBe('done');
    expect(stored(1)).toBeDefined();
  });
});
