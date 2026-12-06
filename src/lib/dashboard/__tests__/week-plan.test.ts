import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { weekPlan } from '../week-plan';
import { ad } from './fixtures';
import type { StatsResponse } from '@/types/stats';

const now = new Date(2026, 12 - 1, 2, 10); // Wed 2 Dec 2026, 10:00
const at = (daysFromNow: number) => new Date(2026, 11, 2 + daysFromNow, 9).toISOString();
const stats = (id: number, expires_at: string): StatsResponse => ({
  last_updated: '2026-12-02T08:00:00.000Z',
  ads: { [id]: { views: 0, watchlist: 0, replies: 0, state: 'active', expires_at, activated_at: null } },
  syncing: false,
  sync_status: 'ok',
});
const kinds = (day: { items: { kind: string }[] }) => day.items.map((i) => i.kind);

// projectReposts and the expiry checks read the clock themselves.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());

describe('weekPlan', () => {
  it('returns 7 consecutive days starting today', () => {
    const plan = weekPlan([], undefined, now);
    expect(plan).toHaveLength(7);
    expect(plan[0].date).toEqual(new Date(2026, 11, 2));
    expect(plan[6].date).toEqual(new Date(2026, 11, 8));
  });

  it('places the next repost on its day and repeats it by the interval', () => {
    // base 2 days ago + 5-day interval = in 3 days; the next one is 5 days later (outside the window)
    const plan = weekPlan([ad({ updated_on: at(-2), republication_interval: 5 })], undefined, now);
    expect(plan.map(kinds)).toEqual([[], [], [], ['repub'], [], [], []]);
  });

  it('puts a late repost on today with the date it was due', () => {
    const plan = weekPlan([ad({ updated_on: at(-10), republication_interval: 7 })], undefined, now);
    expect(plan[0].items).toHaveLength(1);
    expect(plan[0].items[0]).toMatchObject({ kind: 'repub', detail: expect.stringContaining('überfällig seit') });
  });

  it('skips inactive ads and ads without an interval', () => {
    const plan = weekPlan([ad({ updated_on: at(-2), republication_interval: 5, active: false }), ad({ updated_on: at(-2) })], undefined, now);
    expect(plan.flatMap(kinds)).toEqual([]);
  });

  it('adds the end date of an online ad on its day', () => {
    const plan = weekPlan([ad({ id: 9 })], stats(9, '5.12.2026'), now);
    expect(plan.map(kinds)).toEqual([[], [], [], ['expiry'], [], [], []]);
  });

  it('ignores end dates outside the window and drafts', () => {
    expect(weekPlan([ad({ id: 9 })], stats(9, '20.12.2026'), now).flatMap(kinds)).toEqual([]);
    expect(weekPlan([ad()], undefined, now).flatMap(kinds)).toEqual([]);
  });

  it('adds a price step next to the repost that carries it', () => {
    const reducing = ad({
      id: 3,
      price: 100,
      created_on: at(-30),
      updated_on: at(-2),
      republication_interval: 5,
      repost_count: 5,
      price_reduction_count: 0,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 10, delay_reposts: 0, delay_days: 0 },
    });
    const plan = weekPlan([reducing], undefined, now);
    expect(plan[3].items.map((i) => i.kind)).toEqual(['repub', 'price']);
    const step = plan[3].items[1].step!;
    expect(step.to).toBeLessThan(step.from);
  });
});
