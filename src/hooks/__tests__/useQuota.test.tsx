import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Catalog } from '@/types/catalog';

const { mocks } = vi.hoisted(() => ({ mocks: { stats: undefined as unknown, catalog: null as unknown, enabled: [] as boolean[] } }));
vi.mock('@/hooks/useData', () => ({ useData: () => ({ data: mocks.stats }) }));
vi.mock('@/hooks/useCatalog', () => ({ useCatalog: (enabled: boolean) => { mocks.enabled.push(enabled); return mocks.catalog; } }));

import { useQuota } from '../useQuota';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const catalog = {
  meta: {}, shared_attributes: {}, category_rules: { g: { categoryCluster: 'GENERAL', priceConfig: { enabled: true } } },
  insertion_fees: { f: { clusterName: '', newAdsQuota: 100, liveAdsQuota: -1, price: '1,99 €', posterType: 'PRIVATE', subscriptionType: 'NONE' } },
  categories: { '161/173': { category_name: 'x', group: 'x', depth: 2, rules: 'g', insertion_fee: 'f' } },
} as unknown as Catalog;
// The `quota/current` view: the last synced usage.
const stats = (bucket: string) => ({ fetched_at: new Date().toISOString(), buckets: [{ bucket, newAds: 48, liveAds: null }] });

let root: Root;
let host: HTMLElement;
let seen: ReturnType<typeof useQuota>;
function Probe() { seen = useQuota(); return null; }
beforeEach(() => {
  mocks.enabled = [];
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); });
const render = () => act(async () => { root.render(<Probe />); });

describe('useQuota', () => {
  it('has no view while the catalog (the limit) loads, so the card does not flash as a plain count', async () => {
    mocks.stats = stats('CONSUMER_GOODS');
    mocks.catalog = null;
    await render();
    expect(seen.view).toBeNull();
    expect(seen.loading).toBe(true);
    expect(mocks.enabled.at(-1)).toBe(true);
  });

  it('has the limited view once the catalog is there', async () => {
    mocks.stats = stats('CONSUMER_GOODS');
    mocks.catalog = catalog;
    await render();
    expect(seen.view?.limited?.limit).toBe(100);
  });

  it('shows a plain count right away and never loads the catalog when no bucket can be limited', async () => {
    mocks.stats = stats('CARS');
    mocks.catalog = null;
    await render();
    expect(seen.view?.buckets[0]).toMatchObject({ used: 48, limit: null });
    expect(seen.loading).toBe(false);
    expect(mocks.enabled.at(-1)).toBe(false);
  });

  it('loads the catalog for vehicle parts alone: they share the goods limit', async () => {
    mocks.stats = stats('VEHICLE_PARTS');
    mocks.catalog = catalog;
    await render();
    expect(mocks.enabled.at(-1)).toBe(true);
    expect(seen.view?.limited).toMatchObject({ label: 'Fahrzeugzubehör', used: 48, limit: 100 });
  });

  it('has no view without quota data', async () => {
    mocks.stats = null;
    await render();
    expect(seen.view).toBeNull();
    expect(seen.loading).toBe(false);
  });
});
