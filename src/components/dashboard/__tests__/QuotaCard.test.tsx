import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { buildQuotaView } from '@/lib/ads/quota-view';
import type { Catalog } from '@/types/catalog';

const { hook } = vi.hoisted(() => ({ hook: { view: null as unknown } }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: hook.view, catalog: null }) }));

import { QuotaCard } from '../QuotaCard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const catalog = {
  meta: {}, shared_attributes: {}, category_rules: { g: { categoryCluster: 'GENERAL', priceConfig: { enabled: true } } },
  insertion_fees: { f: { clusterName: '', newAdsQuota: 100, liveAdsQuota: -1, price: '1,99 €', posterType: 'PRIVATE', subscriptionType: 'NONE' } },
  categories: { '161/173': { category_name: 'x', group: 'x', depth: 2, rules: 'g', insertion_fee: 'f' } },
} as unknown as Catalog;
const viewOf = (used: number, extra: Array<{ bucket: string; newAds: number }> = [], withCatalog = true, ageMin = 12) => buildQuotaView({
  fetched_at: new Date(Date.now() - ageMin * 60_000).toISOString(),
  buckets: [{ bucket: 'CONSUMER_GOODS', newAds: used, liveAds: null }, ...extra.map((b) => ({ ...b, liveAds: null }))],
}, withCatalog ? catalog : null);

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = () => act(async () => { root.render(<QuotaCard />); });
const card = () => host.querySelector('#quota') as HTMLElement;
const bar = () => host.querySelector('[role="progressbar"]') as HTMLElement;

describe('QuotaCard', () => {
  it('shows nothing without quota data', async () => {
    hook.view = null;
    await render();
    expect(host.innerHTML).toBe('');
  });

  it('shows „48 von ca. 100“, the bucket, the free number and a bar below 80 %', async () => {
    hook.view = viewOf(48);
    await render();
    expect(card().textContent).toContain('48 von ca. 100');
    expect(card().textContent).toContain('Waren');
    expect(card().textContent).toContain('Neue Anzeigen (30 Tage) · noch 52 kostenlos');
    expect((bar().firstElementChild as HTMLElement).style.getPropertyValue('--fill')).toBe('48%');
  });

  it('carries the „ca.“ caveat and the age in its tooltip', async () => {
    hook.view = viewOf(48);
    await render();
    expect(card().title).toContain('Laut Kleinanzeigen, kann sich ändern. Stand: vor 12 Min');
    expect(card().title).toContain('Services und Jobs zählen vermutlich im selben Kontingent');
  });

  it('turns to the hint text from 80 %, the stop text at 100 %', async () => {
    hook.view = viewOf(83);
    await render();
    expect(card().textContent).toContain('Noch 17 kostenlose Anzeigen');
    hook.view = viewOf(94);
    await render();
    expect(card().textContent).toContain('Noch 6 kostenlose Anzeigen');
    hook.view = viewOf(100);
    await render();
    expect(card().textContent).toContain('Limit erreicht – Veröffentlichen angehalten');
    expect(card().textContent).toContain('1,99 € / Anzeige');
    expect((bar().firstElementChild as HTMLElement).style.getPropertyValue('--fill')).toBe('100%');
  });

  it('shows the other buckets as a plain count without a bar or limit', async () => {
    hook.view = viewOf(51, [{ bucket: 'VEHICLE_PARTS', newAds: 3 }]);
    await render();
    expect(card().textContent).toContain('51 von ca. 100');
    expect(card().textContent).toContain('Fahrzeugzubehör 3');
    expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
  });

  it('shows cars as „Autos 1 von 2 kostenlos“ without a second bar', async () => {
    hook.view = viewOf(51, [{ bucket: 'CARS', newAds: 1 }]);
    await render();
    expect(card().textContent).toContain('Autos 1 von 2 kostenlos');
    expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
  });

  it('shows a combined vehicle bucket as a plain count with the muted note', async () => {
    hook.view = viewOf(51, [{ bucket: 'MOTORS_PLUS_CARS', newAds: 4 }]);
    await render();
    expect(card().textContent).toContain('Fahrzeuge 4');
    expect(card().textContent).toContain('Autos 2 kostenlos, andere Fahrzeuge 3–5 in 30 Tagen – Kleinanzeigen zählt sie zusammen');
  });

  it('shows one row per bucket without a head when there is no Waren bucket', async () => {
    hook.view = buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'REAL_ESTATE', newAds: 2, liveAds: null }] }, catalog);
    await render();
    expect(card().textContent).toContain('Neue Anzeigen (30 Tage)');
    expect(card().textContent).toContain('Immobilien 2');
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
  });

  it('shows a plain count and no bar while the catalog has no limit (or a bucket has none)', async () => {
    hook.view = viewOf(48, [], false);
    await render();
    expect(card().textContent).toContain('48');
    expect(card().textContent).not.toContain('von');
    expect(card().title).not.toContain('Services und Jobs');
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
  });
});
