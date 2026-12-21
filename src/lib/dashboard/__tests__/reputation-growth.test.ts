// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { series } from '@/lib/store/views/reputation';
import { REPUTATION_RANGES, reputationDays, reputationDelta, reputationPeriods, reputationRangeParam } from '../reputation-growth';

const NOW = new Date('2026-12-16T12:00:00Z');

describe('ranges', () => {
  it('maps 30T, 90T and 1J to the view\'s range values', () => {
    expect(REPUTATION_RANGES.map(reputationRangeParam)).toEqual(['30d', '90d', '1y']);
  });

  it.each(REPUTATION_RANGES)('covers %i days ending today', (days) => {
    const s = series([{ date: '2026-12-16', ratingCount: 5 }], days, NOW)!;
    const covered = reputationDays(s);
    expect(covered).toHaveLength(days);
    expect(covered[days - 1]).toBe('2026-12-16');
  });
});

describe('reputationDelta', () => {
  it('is the last seen value minus the first seen one, with sign', () => {
    expect(reputationDelta([3, 5, 9])).toBe(6);
    expect(reputationDelta([9, 5, 3])).toBe(-6);
    expect(reputationDelta([])).toBe(0);
  });

  it('starts at the first value, never at an invented one', () => {
    expect(reputationDelta([null, null, 4, 4, 7])).toBe(3);
    expect(reputationDelta([null, null])).toBe(0);
  });
});

describe('reputationPeriods', () => {
  const entries = [{ date: '2026-11-01', ratingCount: 0, followers: 0 }, { date: '2026-12-16', ratingCount: 14, followers: 7 }];

  it('groups 30 days into weeks ending today', () => {
    const periods = reputationPeriods(series(entries, 30, NOW)!, 30);
    expect(periods).toHaveLength(5);
    expect(periods[0].label.startsWith('ab ')).toBe(true);
    expect(periods.reduce((n, p) => n + p.ratingCount, 0)).toBe(14);
    expect(periods.reduce((n, p) => n + p.followers, 0)).toBe(7);
  });

  it('puts the growth over a gap on the first week with a value after it', () => {
    const periods = reputationPeriods(series(entries, 30, NOW)!, 30);
    expect(periods.map((p) => p.ratingCount)).toEqual([0, 0, 0, 0, 14]);
  });

  it('groups a year into months, the first one labelled without „ab“', () => {
    const periods = reputationPeriods(series(entries, 365, NOW)!, 365);
    expect(periods).toHaveLength(13);
    expect(periods[0].label.startsWith('ab ')).toBe(false);
    expect(periods[0].start).toBe('2025-12-17');
  });

  it('counts nothing before a figure\'s first value', () => {
    const s = series([{ date: '2026-12-10', ratingCount: 5 }, { date: '2026-12-14', ratingCount: 8, followers: 2 }], 7, NOW)!;
    const [period] = reputationPeriods(s, 30);
    expect(period.ratingCount).toBe(3);
    expect(period.followers).toBe(0);
  });
});
