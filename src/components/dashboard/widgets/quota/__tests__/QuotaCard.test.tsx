import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { buildQuotaView } from '@/lib/ads/quota-view';
import type { Catalog } from '@/types/catalog';

const { hook } = vi.hoisted(() => ({ hook: { view: null as unknown } }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: hook.view, catalog: null }) }));
// The real tooltip measures itself for the viewport clamp, which jsdom cannot; the stand-in keeps its text.
vi.mock('@/components/ads/AdForm/InfoTip', () => ({ InfoTip: ({ text }: { text: string }) => <span className="infoTip" data-text={text} /> }));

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

const render = () => act(async () => { root.render(<QuotaCard size="m" />); });
const card = () => host.querySelector('section') as HTMLElement;
const bar = () => host.querySelector('[role="progressbar"]') as HTMLElement;
const tip = () => host.querySelector('.infoTip')?.getAttribute('data-text') ?? '';

describe('QuotaCard', () => {
  it('shows a hint without quota data', async () => {
    hook.view = null;
    await render();
    expect(card().textContent).toContain('Kontingent');
    expect(card().textContent).toContain('Noch kein Kontingent – es erscheint mit dem ersten Abgleich mit Kleinanzeigen.');
    expect(card().textContent).toContain('Beispiel');
    // The bar that stands there belongs to the sample
    expect(bar().closest('[aria-hidden="true"][inert]')).not.toBeNull();
  });

  it('shows „48 von ca. 100“, the bucket, the free count under the bar and a bar below 80 %', async () => {
    hook.view = viewOf(48);
    await render();
    expect(host.querySelector('[data-testid="quota-used"]')?.textContent).toBe('48 von ca. 100');
    expect(card().textContent).toContain('Waren');
    expect(host.querySelector('[data-testid="quota-stage"]')?.textContent).toBe('Neue Anzeigen (30 Tage) · noch 52 kostenlos');
    expect((bar().firstElementChild as HTMLElement).style.getPropertyValue('--fill')).toBe('48%');
  });

  it('carries the „ca.“ caveat and the age in the header info tip', async () => {
    hook.view = viewOf(48);
    await render();
    expect(tip()).toContain('Laut Kleinanzeigen, kann sich ändern. Stand: vor 12 Min');
    expect(tip()).toContain('Waren und Fahrzeugzubehör zählen bei Kleinanzeigen gemeinsam');
  });

  it('colours the bar from 80 % and shows the stop in red at 100 %', async () => {
    const stage = () => host.querySelector('[data-testid="quota-stage"]');
    hook.view = viewOf(83);
    await render();
    expect(stage()?.textContent).toBe('Noch 17 kostenlose Anzeigen');
    expect(bar().firstElementChild?.className).toContain('yellow');
    hook.view = viewOf(94);
    await render();
    expect(stage()?.textContent).toBe('Noch 6 kostenlose Anzeigen');
    expect(bar().firstElementChild?.className).toContain('orange');
    hook.view = viewOf(100);
    await render();
    expect(stage()?.textContent).toBe('Limit erreicht – Veröffentlichen angehalten');
    expect(stage()?.className).toContain('hot');
    expect(card().textContent).toContain('1,99 € / Anzeige');
    expect(tip()).not.toContain('Veröffentlichen angehalten');
    expect(bar().firstElementChild?.className).toContain('red');
    expect((bar().firstElementChild as HTMLElement).style.getPropertyValue('--fill')).toBe('100%');
  });

  // Kleinanzeigen counts goods and vehicle parts against one limit (payment form at 96 + 4).
  it('sums goods and vehicle parts into one figure with one bar segment per part', async () => {
    hook.view = viewOf(96, [{ bucket: 'VEHICLE_PARTS', newAds: 4 }]);
    await render();
    expect(host.querySelector('[data-testid="quota-used"]')?.textContent).toBe('100 von ca. 100');
    expect(card().textContent).toContain('Waren & Fahrzeugzubehör');
    expect(card().textContent).toContain('Limit erreicht');
    expect(bar().children).toHaveLength(2);
    expect(host.querySelectorAll('[data-testid="quota-legend"] li')).toHaveLength(2);
    expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
  });

  it('shows a single legend entry for goods alone', async () => {
    hook.view = viewOf(51);
    await render();
    expect(host.querySelectorAll('[data-testid="quota-legend"] li')).toHaveLength(1);
    expect(card().textContent).not.toContain('+');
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
    expect(tip()).not.toContain('Services und Jobs');
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
  });
});
