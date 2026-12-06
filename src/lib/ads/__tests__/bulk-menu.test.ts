import { describe, it, expect } from 'vitest';
import { bulkEligibleIds } from '../bulk-menu';
import { formatKaDate } from '../status';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

const kaDate = (daysAhead: number) => formatKaDate(new Date(Date.now() + daysAhead * 86400000));

const ADS = [
  { file: 'expired.yaml', id: 1, active: true },
  { file: 'active.yaml', id: 2, active: true },
  { file: 'draft.yaml', active: true },
  { file: 'reserved.yaml', id: 3, active: true },
] as AdListItem[];

const STATS = {
  ads: {
    '1': { state: 'deleted', expires_at: kaDate(-3) },
    '2': { state: 'active', expires_at: kaDate(40) },
    '3': { state: 'paused', expires_at: kaDate(40) },
  },
} as unknown as StatsResponse;

describe('bulkEligibleIds', () => {
  it('extend: expired published ads; reserve: active ads; release: reserved ads (bot support given)', () => {
    expect(bulkEligibleIds(ADS, STATS, () => true)).toEqual({ extendIds: ['1'], reserveIds: ['2'], releaseIds: ['3'] });
  });

  it('no reserve without bot support', () => {
    expect(bulkEligibleIds(ADS, STATS, () => false)).toMatchObject({ reserveIds: [], releaseIds: [] });
  });
});
