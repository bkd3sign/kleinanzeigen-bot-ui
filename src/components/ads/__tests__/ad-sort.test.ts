import { describe, expect, it } from 'vitest';
import { makeCompare, makeIsMissing, type AdSortKey, type StatsMap } from '../AdTable';
import { nextSortDir, sortItems, type SortDir } from '@/hooks/useSort';
import type { AdListItem } from '@/types/ad';
import type { AdStatsEntry } from '@/types/stats';

const apr = (min: number) => ({ enabled: true, strategy: 'FIXED' as const, amount: 10, min_price: min });

function makeAd(overrides: Partial<AdListItem>): AdListItem {
  return { file: `${overrides.title}.yaml`, active: true, price_reduction_count: 0, ...overrides } as AdListItem;
}

// "cheap" and "dear" have a value for every key; "bare" has none (no price, no statistics, no reduction, no date)
const ads = [
  makeAd({ title: 'bare', id: 3, price_type: 'FIXED' }),
  makeAd({ title: 'cheap', id: 1, price: 50, auto_price_reduction: apr(10), republication_interval: 7, updated_on: '2026-11-01T00:00:00Z' }),
  makeAd({ title: 'dear', id: 2, price: 200, auto_price_reduction: apr(100), republication_interval: 7, updated_on: '2026-11-20T00:00:00Z' }),
];
const stats: StatsMap = {
  last_updated: '2026-12-01T00:00:00Z',
  ads: {
    1: { views: 10, watchlist: 2 } as AdStatsEntry,
    2: { views: 3, watchlist: 0 } as AdStatsEntry,
  },
};

const order = (key: AdSortKey, dir: SortDir, list = ads) =>
  sortItems(list, key, dir, makeCompare(stats), makeIsMissing(stats)).map((ad) => ad.title);

describe('ad sort: ads without a value stay last', () => {
  it.each<[AdSortKey, string[]]>([
    ['price', ['cheap', 'dear']],
    ['apr_room', ['cheap', 'dear']],
    ['views', ['dear', 'cheap']],
    ['watchlist', ['dear', 'cheap']],
    ['next_repub', ['cheap', 'dear']],
  ])('%s: ascending and descending both end with the ad that has no value', (key, ascending) => {
    expect(order(key, 'asc')).toEqual([...ascending, 'bare']);
    expect(order(key, 'desc')).toEqual([...ascending].reverse().concat('bare'));
  });

  it('a give-away ad has a price (the lowest), not a missing one', () => {
    const list = [...ads, makeAd({ title: 'free', id: 4, price_type: 'GIVE_AWAY' })];
    expect(order('price', 'asc', list)).toEqual(['free', 'cheap', 'dear', 'bare']);
    expect(order('price', 'desc', list)).toEqual(['dear', 'cheap', 'free', 'bare']);
  });

  it('ka_order sorts by Kleinanzeigen listing position; ads without one stay last', () => {
    const list = [...ads, makeAd({ title: 'listed', id: 4 })];
    const kaStats: StatsMap = {
      last_updated: '2026-12-01T00:00:00Z',
      ads: {
        1: { views: 10, ka_order: 2 } as AdStatsEntry,
        2: { views: 3, ka_order: 0 } as AdStatsEntry,
        4: { views: 0, ka_order: 1 } as AdStatsEntry,
      },
    };
    const kaOrder = (dir: SortDir) =>
      sortItems(list, 'ka_order', dir, makeCompare(kaStats), makeIsMissing(kaStats)).map((ad) => ad.title);
    expect(kaOrder('asc')).toEqual(['dear', 'listed', 'cheap', 'bare']);
    expect(kaOrder('desc')).toEqual(['cheap', 'listed', 'dear', 'bare']);
  });
});

describe('nextSortDir', () => {
  it('starts another key in its first direction and flips the active one', () => {
    expect(nextSortDir('price', 'title', 'asc')).toBe('asc');
    expect(nextSortDir('price', 'title', 'asc', 'desc')).toBe('desc');
    expect(nextSortDir('price', 'price', 'desc', 'desc')).toBe('asc');
    expect(nextSortDir('price', 'price', 'asc', 'desc')).toBe('desc');
  });
});
