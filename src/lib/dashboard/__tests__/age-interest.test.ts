import { describe, it, expect } from 'vitest';
import { ageInterestPoints, isCold, isWarm } from '../age-interest';
import { ad } from './fixtures';

const now = new Date(2026, 11, 13).getTime();

const stats = (entries: Record<string, { replies?: number; activated_at?: string | null; views?: number; watchlist?: number; views_delta_1d?: number }>) => ({
  last_updated: '2026-12-13T10:00:00Z',
  syncing: false,
  sync_status: 'ok' as const,
  ads: Object.fromEntries(Object.entries(entries).map(([id, e]) => [id, { state: 'active', views: 0, watchlist: 0, expires_at: null, replies: 0, activated_at: null, ...e }])),
});
describe('ageInterestPoints', () => {
  it('counts online days from the activation date, at least one', () => {
    const points = ageInterestPoints(
      [ad({ id: 1, file: 'ads/1.yaml' }), ad({ id: 2, file: 'ads/2.yaml' })],
      stats({ 1: { replies: 3, activated_at: '3.12.2026' }, 2: { replies: 0, activated_at: '13.12.2026' } }),
      now,
    );
    expect(points.map((p) => p.daysOnline)).toEqual([10, 1]);
    expect(points.map((p) => p.replies)).toEqual([3, 0]);
  });

  it('leaves out ads without stats, activation date or replies-capable state', () => {
    const ads = [ad({ id: 1, file: 'ads/1.yaml' }), ad({ id: 2, file: 'ads/2.yaml' }), ad({ id: 3, file: 'ads/3.yaml' })];
    const data = stats({ 1: { replies: 2, activated_at: '1.12.2026' }, 2: { replies: 2, activated_at: null }, 3: { replies: 2, activated_at: '1.12.2026' } });
    expect(ageInterestPoints(ads, data, now).map((p) => p.file)).toEqual(['ads/1.yaml', 'ads/3.yaml']);
    expect(ageInterestPoints(ads, undefined, now)).toEqual([]);
  });
});

describe('isWarm / isCold', () => {
  const point = (over: Partial<Parameters<typeof isWarm>[0]>) => ({ file: 'ads/1.yaml', title: 'Ad', daysOnline: 20, replies: 0, views: 5, watchlist: 0, ...over });

  it('marks an ad warm only on growth within the last recorded week', () => {
    expect(isWarm(point({ activeLast7d: true }))).toBe(true);
  });

  it('counts stock values alone as cold and honours the age limit and unknown history', () => {
    expect(isWarm(point({ replies: 3 }))).toBe(false);
    expect(isWarm(point({ watchlist: 12 }))).toBe(false);
    expect(isWarm(point({ views: 100 }))).toBe(false);
    expect(isWarm(point({ activeLast7d: false }))).toBe(false);
    expect(isCold(point({ activeLast7d: false }), 14)).toBe(true);
    expect(isCold(point({ daysOnline: 13, activeLast7d: false }), 14)).toBe(false);
    expect(isCold(point({}), 14)).toBe(false); // unknown history is never cold
    expect(isCold(point({ activeLast7d: true }), 14)).toBe(false);
  });
});
