import { describe, it, expect } from 'vitest';
import { activeCriteriaCount, countStatuses, filterAds, parseListFilter, EMPTY_LIST_FILTER } from '../list-filter';
import type { AdListFilter } from '../list-filter';
import { formatKaDate } from '../status';
import { priceDropDays } from '@/lib/dashboard/projection';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

const DAY = 86400000;
const kaDate = (daysAhead: number) => formatKaDate(new Date(Date.now() + daysAhead * DAY));

function ad(title: string, overrides: Partial<AdListItem> = {}): AdListItem {
  return { file: `${title}.yaml`, title, active: true, price_reduction_count: 0, ...overrides } as AdListItem;
}

// One ad per status the list filter knows.
const ADS: AdListItem[] = [
  ad('active', { id: 1, category: 'c1', price: 10, shipping_type: 'PICKUP', republication_interval: 7 }),
  ad('draft', { category: 'c2', price: 50, shipping_type: 'SHIPPING' }),
  ad('reserved', { id: 3, price: 9 }),
  ad('inactive', { id: 4, active: false, price: 51 }),
  ad('expired', { id: 5 }),
  ad('expiring', { id: 6 }),
  ad('orphaned', { id: 7, is_orphaned: true }),
  ad('outdated', { id: 8, catalog_issues: [{ kind: 'category-missing' }] } as Partial<AdListItem>),
  ad('incomplete', { id: 9, catalog_issues: [{ kind: 'required-missing' }] } as Partial<AdListItem>),
  ad('shipping', { id: 11, catalog_issues: [{ kind: 'shipping-not-offered', message: 'x' }] } as Partial<AdListItem>),
  ad('changed', { id: 10, is_changed: true, republication_interval: 14 }),
  ad('archived', { is_archived: true, active: false }),
];

const STATS = {
  ads: {
    '1': { state: 'active', expires_at: kaDate(40) },
    '3': { state: 'paused', expires_at: kaDate(40) },
    '5': { state: 'deleted', expires_at: kaDate(-2) },
    '6': { state: 'active', expires_at: kaDate(3) },
  },
} as unknown as StatsResponse;

const titles = (list: AdListItem[]) => list.map((a) => a.title).sort();
const withFilter = (patch: Partial<AdListFilter>) => ({ ...EMPTY_LIST_FILTER, ...patch });

describe('filterAds — status filters keep today\'s behaviour', () => {
  const cases: Array<[string | null, string[]]> = [
    [null, ['active', 'changed', 'draft', 'expired', 'expiring', 'incomplete', 'orphaned', 'outdated', 'reserved', 'shipping']],
    ['all', titles(ADS)],
    ['online', ['active', 'expiring', 'reserved']],
    ['draft', ['draft']],
    ['expiring', ['expiring']],
    ['expired', ['expired']],
    ['changed', ['changed']],
    ['orphaned', ['orphaned']],
    ['outdated', ['outdated']],
    ['incomplete', ['incomplete', 'shipping']],
    ['reserved', ['reserved']],
    ['inactive', ['archived', 'inactive']],
  ];
  it.each(cases)('status %s', (status, expected) => {
    expect(titles(filterAds(ADS, withFilter({ status }), STATS))).toEqual(expected);
  });

  it('category narrows any status', () => {
    expect(titles(filterAds(ADS, withFilter({ status: 'all', category: 'c2' }), STATS))).toEqual(['draft']);
  });

  it('unknown status shows everything (as before)', () => {
    expect(filterAds(ADS, withFilter({ status: 'nope' }), STATS)).toHaveLength(ADS.length);
  });
});

describe('filterAds — exact status', () => {
  // Expires soon AND changed: the status badge names it "Läuft bald ab" only
  const both = ad('both', { id: 6, is_changed: true });
  const list = [...ADS.filter((a) => a.title !== 'changed'), both];
  const exact = (status: string) => titles(filterAds(list, withFilter({ status, exact: true }), STATS));

  it('the overlapping list filter still shows the ad under both statuses', () => {
    expect(titles(filterAds(list, withFilter({ status: 'changed' }), STATS))).toEqual(['both']);
    expect(titles(filterAds(list, withFilter({ status: 'expiring' }), STATS))).toEqual(['both', 'expiring']);
  });

  it('exact keeps only the ads whose one status label is that status', () => {
    expect(exact('changed')).toEqual([]);
    expect(exact('expiring')).toEqual(['both', 'expiring']);
  });

  it('every ad is in exactly one exact status list', () => {
    const keys = ['draft', 'reserved', 'orphaned', 'outdated', 'incomplete', 'inactive', 'expired', 'expiring', 'changed'];
    const seen = keys.flatMap((key) => exact(key));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('an archived ad is inactive and an orphaned inactive ad is orphaned only', () => {
    const archived = ad('arch', { is_archived: true, active: false, id: 30 });
    const orphanInactive = ad('orph', { is_orphaned: true, active: false, id: 31 });
    const all = [archived, orphanInactive];
    expect(titles(filterAds(all, withFilter({ status: 'inactive', exact: true }), STATS))).toEqual(['arch']);
    expect(titles(filterAds(all, withFilter({ status: 'orphaned', exact: true }), STATS))).toEqual(['orph']);
  });

  it('has no effect on statuses without one label', () => {
    expect(filterAds(list, withFilter({ status: 'all', exact: true }), STATS)).toHaveLength(list.length);
  });
});

describe('filterAds — new criteria', () => {
  it('price range is inclusive and drops ads without a price', () => {
    expect(titles(filterAds(ADS, withFilter({ status: 'all', priceMin: 10, priceMax: 50 }), STATS))).toEqual(['active', 'draft']);
  });

  it('shipping keeps only that shipping type', () => {
    expect(titles(filterAds(ADS, withFilter({ status: 'all', shipping: 'PICKUP' }), STATS))).toEqual(['active']);
  });

  it('interval keeps only ads with that republication interval', () => {
    expect(titles(filterAds(ADS, withFilter({ status: 'all', interval: 14 }), STATS))).toEqual(['changed']);
  });

  it('shipping size keeps shipped ads of that parcel group only', () => {
    const sized = [
      ad('small', { shipping_type: 'SHIPPING', shipping_options: ['DHL_2'] }),
      ad('medium', { shipping_type: 'SHIPPING', shipping_options: ['Hermes_M'] }),
      ad('pickup', { shipping_type: 'PICKUP', shipping_options: ['DHL_2'] }),
    ];
    expect(titles(filterAds(sized, withFilter({ status: 'all', shipping: 'S' })))).toEqual(['small']);
    expect(titles(filterAds(sized, withFilter({ status: 'all', shipping: 'M' })))).toEqual(['medium']);
  });

  it('APR states: still reducing, stable margin, minimum price reached', () => {
    const apr = (min: number) => ({ enabled: true, strategy: 'FIXED' as const, amount: 5, min_price: min });
    const priced = [
      ad('due', { price: 30, auto_price_reduction: apr(20) }),
      ad('stable', { price: 60, auto_price_reduction: apr(20) }),
      ad('floor', { price: 30, price_reduction_count: 4, auto_price_reduction: apr(20) }),
      ad('off', { price: 60 }),
    ];
    expect(titles(filterAds(priced, withFilter({ status: 'all', apr: 'due' })))).toEqual(['due', 'stable']);
    expect(titles(filterAds(priced, withFilter({ status: 'all', apr: 'stable' })))).toEqual(['stable']);
    expect(titles(filterAds(priced, withFilter({ status: 'all', apr: 'floor' })))).toEqual(['floor']);
  });
});

describe('countStatuses', () => {
  it('counts every status like the list filters', () => {
    expect(countStatuses(ADS, STATS)).toEqual({
      active: 10, all: 12, online: 3, waiting: 0, draft: 1, reserved: 1, inactive: 2, expired: 1,
      orphaned: 1, outdated: 1, incomplete: 2, expiring: 1, changed: 1,
    });
  });
});

describe('waiting filter', () => {
  const queued = [
    ad('queued-draft', { queued: true }),
    ad('queued-published', { id: 21, queued: true, queued_start_at: '2026-12-14T14:00:00.000Z' }),
    ad('queued-orphan', { id: 22, queued: true, is_orphaned: true }),
    ad('plain', { id: 23 }),
  ];

  it('lists the ads whose badge is Wartet, not the ones a problem outranks', () => {
    expect(titles(filterAds(queued, withFilter({ status: 'waiting' }), STATS))).toEqual(['queued-draft', 'queued-published']);
  });

  it('counts them like the filter lists them', () => {
    expect(countStatuses(queued, STATS).waiting).toBe(2);
  });

  it('exact keeps the same ads', () => {
    expect(titles(filterAds(queued, withFilter({ status: 'waiting', exact: true }), STATS))).toEqual(['queued-draft', 'queued-published']);
  });
});

describe('parseListFilter', () => {
  it('reads every param', () => {
    const f = parseListFilter(new URLSearchParams('status=all&category=c1&shipping=M&price_min=5&price_max=20.5&interval=7&apr=floor&price_drop=2026-12-08'));
    expect(f).toEqual({ status: 'all', category: 'c1', shipping: 'M', priceMin: 5, priceMax: 20.5, interval: 7, apr: 'floor', priceDrop: '2026-12-08', exact: false });
  });

  it('reads exact=1 only', () => {
    expect(parseListFilter(new URLSearchParams('status=expiring&exact=1')).exact).toBe(true);
    expect(parseListFilter(new URLSearchParams('status=expiring&exact=0')).exact).toBe(false);
  });

  it('ignores invalid values', () => {
    const f = parseListFilter(new URLSearchParams('price_min=abc&price_max=-3&shipping=FOO&interval=x&apr=on&price_drop=morgen'));
    expect(f).toEqual(EMPTY_LIST_FILTER);
  });
});

describe('filterAds — price_drop', () => {
  const recent = new Date(Date.now() - 2 * DAY).toISOString();
  const reducing = ad('reducing', {
    id: 20, price: 100, created_on: recent, updated_on: recent, republication_interval: 7,
    auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 20, delay_reposts: 0, delay_days: 0 },
  } as Partial<AdListItem>);

  it('keeps only the ads whose price drops on that calendar day', () => {
    const [day] = [...priceDropDays(reducing)];
    expect(day).toBeDefined();
    expect(titles(filterAds([reducing, ...ADS], withFilter({ status: 'all', priceDrop: day })))).toEqual(['reducing']);
    expect(filterAds([reducing], withFilter({ status: 'all', priceDrop: '1999-01-01' }))).toEqual([]);
  });
});

describe('activeCriteriaCount', () => {
  it('counts criteria, not the status', () => {
    expect(activeCriteriaCount(withFilter({ status: 'all', category: 'x', priceMin: 1 }))).toBe(2);
    expect(activeCriteriaCount(EMPTY_LIST_FILTER)).toBe(0);
  });
});
