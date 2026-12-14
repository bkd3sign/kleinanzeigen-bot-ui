import type { AdListItem, ShippingType } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';
import { detectSizeGroup, type ShippingSizeId } from '@/lib/shipping';
import { aprRoom } from './pricing';
import { getStatusLabel, isExpiringSoon, isExpired, isOnlineOnKA, isReserved, statsFor, type AdStatusLabel } from './status';
import { isIncomplete, isOutdated } from './catalog-check';
import { priceDropDays } from '@/lib/dashboard/projection';

/** Filter state of the ads list; lives in the URL (`?status=…&exact=1&category=…&shipping=…&price_min=…&price_max=…&interval=…&apr=…&price_drop=…`). */
export interface AdListFilter {
  status: string | null;
  /**
   * With a status that names one badge label: keep only the ads whose single badge label is that status (the
   * plain status filters overlap: a changed ad that expires soon matches both).
   */
  exact: boolean;
  category: string | null;
  /** Shipping type, or a parcel size group (S/M/L) of shipped ads. */
  shipping: ShippingFilter | null;
  priceMin: number | null;
  priceMax: number | null;
  /** `republication_interval` in days. */
  interval: number | null;
  apr: AprFilter | null;
  /** Calendar day (`YYYY-MM-DD`) on which the automatic price reduction lowers the price (dashboard price projection). */
  priceDrop: string | null;
}

export type ShippingFilter = ShippingType | ShippingSizeId;

/** APR state: still reducing (`due`), ≥ 20 € above the minimum price (`stable`), minimum price reached (`floor`). */
export type AprFilter = 'due' | 'stable' | 'floor';

export const EMPTY_LIST_FILTER: AdListFilter = {
  status: null, exact: false, category: null, shipping: null, priceMin: null, priceMax: null, interval: null, apr: null, priceDrop: null,
};

/** Distance above the minimum price that the `stable` filter requires. */
const STABLE_MARGIN = 20;

/** Status filter keys that name exactly one badge label. */
const STATUS_KEY_LABEL: Readonly<Record<string, AdStatusLabel>> = {
  waiting: 'Wartet',
  draft: 'Entwurf',
  reserved: 'Reserviert',
  orphaned: 'Verwaist',
  outdated: 'Veraltet',
  incomplete: 'Unvollständig',
  inactive: 'Inaktiv',
  expired: 'Abgelaufen',
  expiring: 'Läuft bald ab',
  changed: 'Geändert',
};

/** The status filter key of a badge label; "Aktiv" has none. */
export function statusFilterKey(label: AdStatusLabel): string | undefined {
  return Object.keys(STATUS_KEY_LABEL).find((key) => STATUS_KEY_LABEL[key] === label);
}

export interface StatusCounts {
  active: number;
  all: number;
  online: number;
  waiting: number;
  draft: number;
  reserved: number;
  inactive: number;
  expired: number;
  orphaned: number;
  outdated: number;
  incomplete: number;
  expiring: number;
  changed: number;
}

const SHIPPING_FILTERS: readonly ShippingFilter[] = ['PICKUP', 'SHIPPING', 'NOT_APPLICABLE', 'S', 'M', 'L'];
const APR_FILTERS: readonly AprFilter[] = ['due', 'stable', 'floor'];
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Non-negative number from a URL param; anything else counts as unset. */
function parseAmount(value: string | null): number | null {
  if (value === null || value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseListFilter(params: URLSearchParams): AdListFilter {
  const shipping = params.get('shipping') as ShippingFilter | null;
  const apr = params.get('apr') as AprFilter | null;
  return {
    status: params.get('status'),
    exact: params.get('exact') === '1',
    category: params.get('category'),
    shipping: shipping && SHIPPING_FILTERS.includes(shipping) ? shipping : null,
    priceMin: parseAmount(params.get('price_min')),
    priceMax: parseAmount(params.get('price_max')),
    interval: parseAmount(params.get('interval')),
    apr: apr && APR_FILTERS.includes(apr) ? apr : null,
    priceDrop: DAY_KEY.test(params.get('price_drop') ?? '') ? params.get('price_drop') : null,
  };
}

function matchesShipping(ad: AdListItem, shipping: ShippingFilter): boolean {
  if (shipping === 'S' || shipping === 'M' || shipping === 'L') {
    return ad.shipping_type === 'SHIPPING' && detectSizeGroup(ad.shipping_options ?? []) === shipping;
  }
  return ad.shipping_type === shipping;
}

function matchesApr(ad: AdListItem, apr: AprFilter): boolean {
  const room = aprRoom(ad);
  if (room === null) return false;
  if (apr === 'floor') return room === 0;
  if (apr === 'stable') return room >= STABLE_MARGIN;
  return room > 0;
}

/** Same predicates as the status badges (src/lib/ads/status.ts); null = default view without inactive ads. */
function matchesStatus(ad: AdListItem, status: string | null, stats?: StatsResponse): boolean {
  switch (status) {
    case null: return ad.active !== false;
    case 'online': return isOnlineOnKA(ad, stats);
    case 'waiting': return getStatusLabel(ad, statsFor(ad, stats)) === 'Wartet';
    case 'draft': return !ad.id && !ad.is_archived;
    case 'expiring': return isExpiringSoon(ad, statsFor(ad, stats));
    case 'expired': return isExpired(ad, statsFor(ad, stats));
    case 'changed': return !!ad.is_changed;
    case 'orphaned': return !!ad.is_orphaned;
    case 'outdated': return isOutdated(ad);
    case 'incomplete': return isIncomplete(ad);
    case 'reserved': return isReserved(ad, statsFor(ad, stats));
    case 'inactive': return ad.active === false;
    default: return true; // 'all' and unknown values show everything
  }
}

export function filterAds(ads: AdListItem[], filter: AdListFilter, stats?: StatsResponse): AdListItem[] {
  const { status, exact, category, shipping, priceMin, priceMax, interval, apr, priceDrop } = filter;
  const exactLabel = exact && status !== null ? STATUS_KEY_LABEL[status] : undefined;
  return ads.filter((ad) =>
    (exactLabel === undefined ? matchesStatus(ad, status, stats) : getStatusLabel(ad, statsFor(ad, stats)) === exactLabel)
    && (!category || ad.category === category)
    && (!shipping || matchesShipping(ad, shipping))
    && (priceMin === null || (ad.price != null && ad.price >= priceMin))
    && (priceMax === null || (ad.price != null && ad.price <= priceMax))
    && (interval === null || ad.republication_interval === interval)
    && (apr === null || matchesApr(ad, apr))
    && (priceDrop === null || priceDropDays(ad).has(priceDrop)));
}

export function countStatuses(ads: AdListItem[], stats?: StatsResponse): StatusCounts {
  const count = (status: string) => ads.filter((ad) => matchesStatus(ad, status, stats)).length;
  return {
    active: ads.filter((ad) => matchesStatus(ad, null, stats)).length,
    all: ads.length,
    online: count('online'),
    waiting: count('waiting'),
    draft: count('draft'),
    reserved: count('reserved'),
    inactive: count('inactive'),
    expired: count('expired'),
    orphaned: count('orphaned'),
    outdated: count('outdated'),
    incomplete: count('incomplete'),
    expiring: count('expiring'),
    changed: count('changed'),
  };
}

/** Number of set criteria besides the status (badge on the filter trigger). */
export function activeCriteriaCount(filter: AdListFilter): number {
  return [filter.category, filter.shipping, filter.priceMin, filter.priceMax, filter.interval, filter.apr, filter.priceDrop].filter((v) => v !== null).length;
}
