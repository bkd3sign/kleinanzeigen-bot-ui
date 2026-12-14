import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  AD_FILTER_STORAGE_KEY,
  AD_SORT_STORAGE_KEY,
  clearStoredFilter,
  readStoredFilterQuery,
  readStoredSort,
  storeFilterQuery,
  storeSort,
  urlHasFilterParam,
} from '../view-persist';
import type { AdListFilter } from '../list-filter';

// A plain in-memory store: the test runtime may ship no usable localStorage
const store = new Map<string, string>();
const localStorageStub = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); }, clear: () => store.clear() };

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', localStorageStub);
});

const filter = (extra: Partial<AdListFilter>): AdListFilter => ({
  status: null, exact: false, category: null, shipping: null, priceMin: null, priceMax: null, interval: null, apr: null, priceDrop: null,
  ...extra,
});

describe('view-persist: urlHasFilterParam', () => {
  it('true with any URL param — priceDrop deep-links win too (never replaced by a restore)', () => {
    expect(urlHasFilterParam(new URLSearchParams('?status=all'))).toBe(true);
    expect(urlHasFilterParam(new URLSearchParams('?price_drop=2026-12-24'))).toBe(true);
    expect(urlHasFilterParam(new URLSearchParams(''))).toBe(false);
  });
});

describe('view-persist: filter query storage', () => {

  it('stores the applied params minus the transient priceDrop deep-link', () => {
    const params = new URLSearchParams('?status=all&interval=7&price_drop=2026-12-24');
    storeFilterQuery(params);
    const stored = new URLSearchParams(localStorage.getItem(AD_FILTER_STORAGE_KEY) ?? '');
    expect(stored.get('status')).toBe('all');
    expect(stored.get('interval')).toBe('7');
    expect(stored.has('price_drop')).toBe(false);
    expect(readStoredFilterQuery()).toBe('status=all&interval=7');
  });

  it('stores an empty filter as an empty string (default view is a choice, not „no choice“)', () => {
    storeFilterQuery(new URLSearchParams(''));
    expect(localStorage.getItem(AD_FILTER_STORAGE_KEY)).toBe('');
    expect(readStoredFilterQuery()).toBeNull();
  });

  it('clearStoredFilter removes the stored filter entirely', () => {
    localStorage.setItem(AD_FILTER_STORAGE_KEY, 'status=all');
    clearStoredFilter();
    expect(localStorage.getItem(AD_FILTER_STORAGE_KEY)).toBeNull();
  });
});

describe('view-persist: sort storage', () => {

  it('round-trips key and dir', () => {
    storeSort('expires_at', 'asc');
    expect(readStoredSort()).toEqual({ key: 'expires_at', dir: 'asc' });
  });

  it('null on malformed stored JSON or wrong shape', () => {
    expect(readStoredSort()).toBeNull();
    localStorage.setItem(AD_SORT_STORAGE_KEY, 'not json');
    expect(readStoredSort()).toBeNull();
    localStorage.setItem(AD_SORT_STORAGE_KEY, JSON.stringify({ key: 'title' }));
    expect(readStoredSort()).toBeNull();
  });
});

describe('view-persist: storage unavailable', () => {
  it('helpers never throw when localStorage rejects', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    });
    expect(readStoredFilterQuery()).toBeNull();
    expect(readStoredSort()).toBeNull();
    expect(() => storeFilterQuery(new URLSearchParams(''))).not.toThrow();
    expect(() => storeSort('title', 'asc')).not.toThrow();
    expect(() => clearStoredFilter()).not.toThrow();
    vi.unstubAllGlobals();
  });
});
