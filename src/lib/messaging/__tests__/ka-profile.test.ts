import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedDataset } from '@/lib/store/__tests__/seed';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { kaSessionFetch, gatewayFetch } = vi.hoisted(() => ({
  kaSessionFetch: vi.fn(),
  gatewayFetch: vi.fn(),
}));
vi.mock('@/lib/messaging/gateway', () => ({ kaSessionFetch, gatewayFetch }));

import { kaProfileSummary, type KaProfileSummary } from '../ka-profile';

/** The answer when the account is the stored one (the account-change answer has its own tests). */
const summaryOf = async (ws: string) => (await kaProfileSummary(ws)) as KaProfileSummary | null;

const jsonResponse = (body: unknown) => ({ ok: true, json: async () => body }) as Response;
const rawProfile = (over: Record<string, unknown> = {}) => ({
  userId: '1234567',
  userSince: '20.02.2011',
  postedAds: 49,
  historicalPostedAds: 1729,
  followersCounter: 13,
  replySpeedShort: '1h',
  averageRatingBadge: 'TOP',
  userBadges: [{ name: 'rating', level: 2 }, { name: 'friendliness', level: 1 }],
  ...over,
});
const rating = (averageRating: number, ratingReviewCount: number) =>
  jsonResponse({ total: { averageRating, ratingReviewCount } });

let workspace: string;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-profile-test-'));
});

afterEach(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
  kaSessionFetch.mockReset();
  gatewayFetch.mockReset();
});

describe('kaProfileSummary', () => {
  it('fetches the profile and the rating and caches them on disk', async () => {
    kaSessionFetch.mockResolvedValueOnce(jsonResponse(rawProfile()));
    gatewayFetch.mockResolvedValueOnce(rating(4.9, 212));

    const summary = await summaryOf(workspace);
    expect(summary).toMatchObject({
      totalAds: 1729, onlineAds: 49, memberSince: '20.02.2011',
      followers: 13, replySpeed: '1h', ratingBadge: 'TOP',
      averageRating: 4.9, ratingCount: 212,
      badges: [{ name: 'rating', level: 2 }, { name: 'friendliness', level: 1 }],
    });
    const cached = JSON.parse(fs.readFileSync(path.join(workspace, '.data', 'ka-profile.json'), 'utf-8')).value;
    expect(cached.totalAds).toBe(1729);
    expect(cached.averageRating).toBe(4.9);

    // The cache answers the second call without another fetch.
    await kaProfileSummary(workspace);
    expect(kaSessionFetch).toHaveBeenCalledTimes(1);
    expect(gatewayFetch).toHaveBeenCalledTimes(1);
  });

  it('serves a fresh cache without fetching', async () => {
    seedDataset(workspace, 'ka-profile', {
      totalAds: 5, badges: [], fetchedAt: new Date().toISOString(),
    });

    const summary = await summaryOf(workspace);
    expect(kaSessionFetch).not.toHaveBeenCalled();
    expect(summary?.totalAds).toBe(5);
  });

  it('keeps the last summary when the session does not answer after the cache expired', async () => {
    kaSessionFetch.mockResolvedValueOnce(jsonResponse(rawProfile()));
    gatewayFetch.mockResolvedValueOnce(rating(4.9, 212));
    await kaProfileSummary(workspace);

    const cachePath = path.join(workspace, '.data', 'ka-profile.json');
    const cached = JSON.parse(fs.readFileSync(cachePath, 'utf-8')).value;
    cached.fetchedAt = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    seedDataset(workspace, 'ka-profile', cached);
    kaSessionFetch.mockReset();
    kaSessionFetch.mockResolvedValue(null);

    const stale = await summaryOf(workspace);
    expect(kaSessionFetch).toHaveBeenCalledTimes(1); // the expiry really triggered a refetch
    expect(stale?.totalAds).toBe(1729); // the expired summary still answers
  });

  it('serves a tampered but fresh cache with its badges filtered, without fetching', async () => {
    // level as a string would crash the widget's star rows; the read guard must drop it.
    seedDataset(workspace, 'ka-profile', {
      totalAds: 5,
      fetchedAt: new Date().toISOString(),
      badges: [{ name: 'rating', level: 'many' }, { name: 'ok', level: 1 }, 'garbage'],
    });

    const summary = await summaryOf(workspace);
    expect(summary?.badges).toEqual([{ name: 'ok', level: 1 }]);
    expect(kaSessionFetch).not.toHaveBeenCalled();
  });

  it('refetches when the cache file is unusable', async () => {
    fs.mkdirSync(path.join(workspace, '.data'), { recursive: true });
    fs.writeFileSync(path.join(workspace, '.data', 'ka-profile.json'), 'not json at all');

    kaSessionFetch.mockResolvedValueOnce(jsonResponse(rawProfile()));
    gatewayFetch.mockResolvedValueOnce(rating(4.9, 212));

    const summary = await summaryOf(workspace);
    expect(summary?.badges).toEqual([{ name: 'rating', level: 2 }, { name: 'friendliness', level: 1 }]);
  });

  it('returns null when nothing answers and no cache exists', async () => {
    kaSessionFetch.mockResolvedValue(null);
    const summary = await summaryOf(workspace);
    expect(summary).toBeNull();
  });

  it('keeps the profile when the reputation service fails', async () => {
    kaSessionFetch.mockResolvedValueOnce(jsonResponse(rawProfile()));
    gatewayFetch.mockRejectedValue(new Error('gateway down'));

    const summary = await summaryOf(workspace);
    expect(summary?.totalAds).toBe(1729);
    expect(summary?.averageRating).toBeUndefined();
    expect(summary?.ratingCount).toBeUndefined();
  });

  it('delivers the summary even when the cache write fails', async () => {
    kaSessionFetch.mockResolvedValueOnce(jsonResponse(rawProfile()));
    gatewayFetch.mockResolvedValueOnce(rating(4.9, 212));
    // A workspace whose .temp is a file makes mkdirSync throw inside writeCache.
    fs.writeFileSync(path.join(workspace, '.temp'), 'not a directory');

    const summary = await summaryOf(workspace);
    expect(summary?.totalAds).toBe(1729);
    expect(summary?.averageRating).toBe(4.9);
  });
});
