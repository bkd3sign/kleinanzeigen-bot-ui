import { describe, it, expect } from 'vitest';
import type { AdStatsEntry, StatsFile } from '@/types/stats';
import { currentStats } from '../current-stats';

const entry = (state: string): AdStatsEntry => ({ views: 1, watchlist: 0, replies: 0, state, expires_at: null, activated_at: null });
const file = (): StatsFile => ({
  last_updated: '2026-11-27T10:00:00Z',
  ads: {
    '1': { current: entry('active'), history: { '2026-11-26': { views: 0, watchlist: 0, replies: 0, state: 'active', expires_at: null } } },
    '2': { current: entry('expired'), history: {} },
  },
});

describe('currentStats', () => {
  it('keeps the current entry of each ad and drops the history (as GET /api/stats answers)', () => {
    const flat = currentStats(file());
    expect(flat.last_updated).toBe('2026-11-27T10:00:00Z');
    expect(Object.keys(flat.ads)).toEqual(['1', '2']);
    expect(flat.ads['1']).toEqual(entry('active'));
  });

  it('is the same object for the same loaded file, a new one for a new file', () => {
    const loaded = file();
    expect(currentStats(loaded)).toBe(currentStats(loaded));
    expect(currentStats(file())).not.toBe(currentStats(loaded));
  });

  it('copes with a file without ads', () => {
    expect(currentStats({ last_updated: 'x' } as unknown as StatsFile).ads).toEqual({});
  });
});
