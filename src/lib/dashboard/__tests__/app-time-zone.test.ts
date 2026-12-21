import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JobRun } from '@/lib/store/history-datasets';
import { runsPerDay } from '@/lib/store/views/jobs';
import { salesValueProjection } from '../projection';
import { ad } from './fixtures';

// A browser east of Berlin: its local day is already the 17th while Berlin (the app's zone) is still on the 16th.
const NOW = new Date('2026-12-16T20:00:00Z');

let previousTz: string | undefined;
beforeEach(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'Asia/Tokyo';
  // Guard: the zone really changed, otherwise the tests below prove nothing.
  expect(new Date(NOW).getDate()).toBe(17);
});
afterEach(() => {
  if (previousTz === undefined) delete process.env.TZ;
  else process.env.TZ = previousTz;
});

describe('day buckets follow the app time zone, not the browser', () => {
  it('runsPerDay ends on the Berlin day and counts a late-evening end on its Berlin day', () => {
    const entries = ['2026-12-16T10:00:00Z', '2026-12-15T23:30:00Z'].map((at) => ({ at, value: {} as JobRun }));
    expect(runsPerDay(entries, 3, NOW).counts).toEqual([0, 0, 2]);
  });

  it('salesValueProjection starts on the Berlin day', () => {
    const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
    const reducing = ad({
      file: 'a', id: 1, price: 100, created_on: recent, updated_on: recent, republication_interval: 7,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 20, delay_reposts: 0, delay_days: 0 },
    });
    const result = salesValueProjection([reducing], 2, NOW)!;
    expect(result.points.map((p) => p.date)).toEqual(['2026-12-16', '2026-12-17', '2026-12-18']);
  });
});
