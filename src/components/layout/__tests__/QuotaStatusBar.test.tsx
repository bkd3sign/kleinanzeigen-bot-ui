import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { QuotaView } from '@/lib/ads/quota-view';
import { buildQuotaView } from '@/lib/ads/quota-view';
import type { Catalog } from '@/types/catalog';

const { hook } = vi.hoisted(() => ({ hook: { view: null as unknown } }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: hook.view, catalog: null }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { QuotaStatusBar } from '../QuotaStatusBar';
import { QUOTA_BAR_STORAGE_KEY } from '@/lib/ads/quota-bar';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// A catalog with only what the view needs: one general category with the 100 / 1,99 € fee set.
const catalog = {
  meta: {}, shared_attributes: {}, category_rules: { g: { categoryCluster: 'GENERAL', priceConfig: { enabled: true } } },
  insertion_fees: { f: { clusterName: '', newAdsQuota: 100, liveAdsQuota: -1, price: '1,99 €', posterType: 'PRIVATE', subscriptionType: 'NONE' } },
  categories: { '161/173': { category_name: 'x', group: 'x', depth: 2, rules: 'g', insertion_fee: 'f' } },
} as unknown as Catalog;
const viewAt = (used: number): QuotaView | null => buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'CONSUMER_GOODS', newAds: used, liveAds: null }] }, catalog);

let root: Root;
let host: HTMLElement;
let storage: Map<string, string>;
beforeEach(() => {
  // This runner's jsdom has no usable Web Storage: a small in-memory one stands in for it.
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const render = () => act(async () => { root.render(<QuotaStatusBar />); });
const hideButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Ausblenden');

describe('QuotaStatusBar', () => {
  it('shows nothing without quota data', async () => {
    hook.view = null;
    await render();
    expect(host.innerHTML).toBe('');
  });

  it.each([0, 79, 80, 89])('shows nothing at %i of 100', async (used) => {
    hook.view = viewAt(used);
    await render();
    expect(host.innerHTML).toBe('');
  });

  it('warns from 90 % with the free number, a link to the card and „Ausblenden“', async () => {
    hook.view = viewAt(94);
    await render();
    expect(host.textContent).toContain('Noch 6 kostenlose Anzeigen in Waren (94 von 100 in 30 Tagen). Danach kostet jede neue Anzeige 1,99 €.');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/dashboard#quota');
    expect(hideButton()).toBeDefined();
  });

  it('has a short text for narrow screens next to the long one', async () => {
    hook.view = viewAt(94);
    await render();
    expect(host.querySelector('[data-short]')?.textContent).toBe('Noch 6 kostenlos – Waren 94/100');
  });

  it('hides for 24 hours on „Ausblenden“, also after a reload, and comes back afterwards', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: Date.parse('2026-11-26T10:00:00.000Z') });
    hook.view = viewAt(94);
    await render();
    await act(async () => { hideButton()!.click(); });
    expect(host.innerHTML).toBe('');
    expect(Number(storage.get(QUOTA_BAR_STORAGE_KEY))).toBe(Date.parse('2026-11-27T10:00:00.000Z'));

    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await render();
    expect(host.innerHTML).toBe('');

    vi.setSystemTime(Date.parse('2026-11-27T10:00:01.000Z'));
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await render();
    expect(host.textContent).toContain('Noch 6 kostenlose Anzeigen');
  });

  it('stops at 100 %: red, no „Ausblenden“, and a hidden warning does not hide it', async () => {
    storage.set(QUOTA_BAR_STORAGE_KEY, String(Date.now() + 3_600_000));
    hook.view = viewAt(100);
    await render();
    expect(host.textContent).toContain('Veröffentlichen angehalten: 100 von 100 kostenlosen Anzeigen in Waren genutzt. Neue Anzeigen kosten 1,99 €, der Bot bezahlt nicht. Entwürfe speichern geht weiter.');
    expect(hideButton()).toBeUndefined();
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/dashboard#quota');
    expect(host.querySelector('[data-short]')?.textContent).toBe('Veröffentlichen angehalten – Waren 100/100');
  });

  it('shows nothing for a bucket without a limit, however high the count', async () => {
    hook.view = buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'VEHICLE_PARTS', newAds: 500, liveAds: null }] }, catalog);
    await render();
    expect(host.innerHTML).toBe('');
  });
});
