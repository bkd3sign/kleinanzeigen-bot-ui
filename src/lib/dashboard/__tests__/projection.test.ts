import { describe, it, expect } from 'vitest';
import { salesValueProjection } from '../projection';
import { ad } from './fixtures';

const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
const reducing = (price: number, min: number, file: string) =>
  ad({
    file,
    id: 1,
    price,
    created_on: recent,
    updated_on: recent,
    republication_interval: 7,
    auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: min, delay_reposts: 0, delay_days: 0 },
  });

describe('salesValueProjection', () => {
  it('is null without an ad that has an automatic price reduction', () => {
    expect(salesValueProjection([], 30)).toBeNull();
    expect(salesValueProjection([ad({ price: 50 })], 30)).toBeNull();
  });

  it('has one point per day, starts at the sum of the current prices and never rises', () => {
    const result = salesValueProjection([reducing(100, 20, 'a'), reducing(50, 10, 'b')], 30)!;
    expect(result.adCount).toBe(2);
    expect(result.points).toHaveLength(31);
    expect(result.points[0]).toMatchObject({ day: 0, total: 150, changes: [] });
    expect(result.points[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (let i = 1; i < result.points.length; i++) expect(result.points[i].total).toBeLessThanOrEqual(result.points[i - 1].total);
    expect(result.points[30].total).toBeLessThan(150);
  });

  it('keeps the price until the repost date (weekly interval: no drop on day 1)', () => {
    const result = salesValueProjection([reducing(100, 20, 'a')], 21)!;
    expect(result.points[1].total).toBe(100);
  });

  it('lists the ads whose price drops on a day, with the old and new price, and the drop matches the total', () => {
    const result = salesValueProjection([reducing(100, 20, 'a'), reducing(50, 10, 'b')], 21)!;
    const stepDays = result.points.filter((p) => p.changes.length > 0);
    expect(stepDays.length).toBeGreaterThan(0);
    for (const p of stepDays) {
      const prev = result.points[p.day - 1].total;
      expect(prev - p.total).toBe(p.changes.reduce((sum, c) => sum + (c.from - c.to), 0));
      for (const c of p.changes) expect(c.to).toBeLessThan(c.from);
    }
    expect(result.points.filter((p) => p.changes.length === 0 && p.day > 0).every((p) => p.total === result.points[p.day - 1].total)).toBe(true);
  });

  it('sums the minimum prices as the floor and never falls below it', () => {
    const result = salesValueProjection([reducing(100, 20, 'a'), reducing(50, 10, 'b')], 60)!;
    expect(result.floor).toBe(30);
    for (const p of result.points) expect(p.total).toBeGreaterThanOrEqual(30);
  });

  it('leaves ads without a rule out of the sum', () => {
    const result = salesValueProjection([reducing(100, 20, 'a'), ad({ price: 999 })], 21)!;
    expect(result.adCount).toBe(1);
    expect(result.points[0].total).toBe(100);
  });
});
