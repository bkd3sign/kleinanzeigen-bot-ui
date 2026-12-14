import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { statusBuckets } from '../status-buckets';
import { ad } from './fixtures';
import type { StatsResponse } from '@/types/stats';

const entry = (state: string, expires_at: string | null = null) => ({ views: 0, watchlist: 0, replies: 0, state, expires_at, activated_at: null });
const stats = (ads: StatsResponse['ads']): StatsResponse => ({ last_updated: '2026-12-02T08:00:00.000Z', ads, syncing: false, sync_status: 'ok' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 2, 12));
});
afterEach(() => vi.useRealTimers());

describe('statusBuckets', () => {
  it('is empty without ads', () => {
    expect(statusBuckets([])).toEqual([]);
  });

  it('puts every ad into exactly one bucket (the sum is the ad count) in status order', () => {
    const ads = [
      ad({ file: '1' }), // draft: no id
      ad({ file: '2', id: 2, is_orphaned: true, active: false }), // orphaned beats inactive
      ad({ file: '3', id: 3, active: false }),
      ad({ file: '4', id: 4 }),
      ad({ file: '5', id: 5 }),
      ad({ file: '6', id: 6, is_changed: true }),
    ];
    const out = statusBuckets(ads, stats({ 4: entry('active', '30.12.2026'), 5: entry('active', '30.12.2026'), 6: entry('active', '30.12.2026') }));
    expect(out.reduce((s, b) => s + b.count, 0)).toBe(ads.length);
    expect(out.map((b) => [b.label, b.count])).toEqual([
      ['Entwurf', 1],
      ['Verwaist', 1],
      ['Inaktiv', 1],
      ['Geändert', 1],
      ['Aktiv', 2],
    ]);
  });

  it('carries the badge variant of the status', () => {
    const [bucket] = statusBuckets([ad({ file: '1', id: 1, active: false })]);
    expect(bucket).toMatchObject({ label: 'Inaktiv', variant: 'danger' });
  });

  it('counts a queued ad as waiting, first in the order', () => {
    const out = statusBuckets([ad({ file: 'q', id: 9, queued: true }), ad({ file: 'p', id: 10 })], stats({ 10: entry('active', '30.12.2026') }));
    expect(out.map((b) => [b.label, b.variant, b.count])).toEqual([['Wartet', 'info', 1], ['Aktiv', 'success', 1]]);
  });

  it('counts a reserved ad as reserved, not online', () => {
    const out = statusBuckets([ad({ id: 7 })], stats({ 7: entry('paused', '30.12.2026') }));
    expect(out).toEqual([{ label: 'Reserviert', variant: 'reserved', count: 1 }]);
  });

  it('marks an ad past its live end date as expired', () => {
    const out = statusBuckets([ad({ id: 8 })], stats({ 8: entry('expired', '1.11.2026') }));
    expect(out[0].label).toBe('Abgelaufen');
  });
});
