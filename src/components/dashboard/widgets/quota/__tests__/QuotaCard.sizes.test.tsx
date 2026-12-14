import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { buildQuotaView } from '@/lib/ads/quota-view';
import type { Catalog } from '@/types/catalog';
import type { WidgetSize } from '@/lib/dashboard/widget-types';

const mocks = vi.hoisted(() => ({ view: null as unknown, loading: false }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: mocks.view, catalog: null, loading: mocks.loading }) }));
// The real tooltip measures itself for the viewport clamp, which jsdom cannot; the stand-in keeps its text.
vi.mock('@/components/ads/AdForm/InfoTip', () => ({ InfoTip: ({ text, label }: { text: string; label?: string }) => <span className="infoTip" data-text={text} data-label={label} /> }));

import { QuotaCard } from '../QuotaCard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const catalog = {
  meta: {}, shared_attributes: {}, category_rules: { g: { categoryCluster: 'GENERAL', priceConfig: { enabled: true } } },
  insertion_fees: { f: { clusterName: '', newAdsQuota: 100, liveAdsQuota: -1, price: '1,99 €', posterType: 'PRIVATE', subscriptionType: 'NONE' } },
  categories: { '161/173': { category_name: 'x', group: 'x', depth: 2, rules: 'g', insertion_fee: 'f' } },
} as unknown as Catalog;
const CAVEAT = 'Waren und Fahrzeugzubehör zählen bei Kleinanzeigen gemeinsam';
const viewOf = (goods: number, extra: Array<{ bucket: string; newAds: number }>) => buildQuotaView({
  fetched_at: new Date(Date.now() - 12 * 60_000).toISOString(),
  buckets: [{ bucket: 'CONSUMER_GOODS', newAds: goods, liveAds: null }, ...extra.map((b) => ({ ...b, liveAds: null }))],
}, catalog);
const OTHERS = [{ bucket: 'CARS', newAds: 1 }, { bucket: 'REAL_ESTATE', newAds: 2 }];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  mocks.view = viewOf(48, OTHERS);
  mocks.loading = false;
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = (size: WidgetSize, look?: 'rows' | 'gauge') => act(async () => { root.render(<QuotaCard size={size} look={look} />); });
const tips = () => [...host.querySelectorAll('.infoTip')].map((el) => el.getAttribute('data-text') ?? '');
const bucketsOf = () => [...host.querySelectorAll<HTMLElement>('[data-quota-bucket]')];

describe('QuotaCard rows look', () => {
  const legendItems = () => [...host.querySelectorAll<HTMLElement>('[data-testid="quota-legend"] li')];
  const barSegments = () => [...(host.querySelector('[role="progressbar"]')?.children ?? [])] as HTMLElement[];
  const withBucket = (extra: object) => {
    const view = viewOf(48, OTHERS)!;
    return { ...view, buckets: [...view.buckets, extra] } as typeof view;
  };

  it('rows s shows the used of limit large with the free count under the bar', async () => {
    await render('s');
    expect(host.querySelector('[data-testid="quota-used"]')?.textContent).toBe('48 von ca. 100');
    expect(host.textContent).toContain('Waren');
    expect(host.querySelector('[data-testid="quota-stage"]')?.textContent).toBe('Neue Anzeigen (30 Tage) · noch 52 kostenlos');
    expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
    expect(host.querySelector('section')).not.toBeNull();
    expect(host.textContent).not.toContain('Immobilien');
  });

  it('rows s says „Limit erreicht“ with the price once the limit is reached', async () => {
    mocks.view = viewOf(100, []);
    await render('s');
    expect(host.querySelector('[data-testid="quota-used"]')?.textContent).toBe('100 von ca. 100');
    expect(host.querySelector('[data-testid="quota-stage"]')?.textContent).toBe('Limit erreicht – Veröffentlichen angehalten');
    expect(host.textContent).toContain('1,99 € / Anzeige');
    expect(host.textContent).not.toContain('kostenlos');
  });

  it('rows draws one bar segment per part with a matching legend', async () => {
    mocks.view = viewOf(48, [{ bucket: 'VEHICLE_PARTS', newAds: 3 }]);
    await render('s');
    const segments = barSegments();
    expect(segments).toHaveLength(2);
    expect(segments.map((s) => s.style.getPropertyValue('--fill'))).toEqual(['48%', '3%']);
    expect(segments[0].className).toContain('accent');
    expect(segments[1].className).toContain('blue');
    const items = legendItems();
    expect(items.map((li) => li.textContent)).toEqual(['Waren48', 'Fahrzeugzubehör3']);
    expect(items[0].className).toContain('toneAccent');
    expect(items[1].className).toContain('toneBlue');
    expect(host.textContent).not.toContain('Waren 48 + Fahrzeugzubehör 3');
  });

  it('rows colours bar and legend with the stage colour from the first warning on', async () => {
    mocks.view = viewOf(85, []);
    await render('s');
    expect(barSegments()[0].className).toContain('yellow');
    expect(legendItems()[0].className).toContain('toneYellow');
  });

  it('rows puts the caveat into the header info tip', async () => {
    await render('m');
    expect(tips()).toHaveLength(1);
    expect(tips()[0]).toContain('Laut Kleinanzeigen, kann sich ändern. Stand: vor 12 Min');
    expect(tips()[0]).toContain(CAVEAT);
    expect(host.textContent).not.toContain(CAVEAT);
    expect(host.querySelector('header')?.querySelector('.infoTip')).not.toBeNull();
    expect(host.querySelector('header .infoTip')?.getAttribute('data-label')).toBe('Hinweis zum Kontingent');
  });

  it('rows s lists the other buckets in the header info tip after the caveat', async () => {
    await render('s');
    expect(tips()).toHaveLength(1);
    const tip = tips()[0];
    expect(tip.indexOf('Immobilien 2')).toBeGreaterThan(tip.indexOf(CAVEAT));
    expect(tip).toContain('Autos 1 von 2 kostenlos');
  });

  it('rows m lists the other buckets as compact bars', async () => {
    mocks.view = withBucket({ bucket: 'SERVICES', label: 'Dienstleistungen', used: 3, limit: 10, price: null, stage: 'ok', free: 7, approximate: false });
    await render('m');
    const others = bucketsOf().filter((b) => b.getAttribute('data-main') === null);
    expect(others.map((b) => b.querySelector('[data-testid="quota-other-name"]')?.textContent)).toEqual(['Autos', 'Immobilien', 'Dienstleistungen']);
    expect(others[0].textContent).toContain('1 von 2 kostenlos');
    expect(others[0].querySelector('[role="progressbar"]')).toBeNull();
    expect(others[1].textContent).toContain('2');
    expect(others[1].querySelector('[role="progressbar"]')).toBeNull();
    expect(others[2].textContent).toContain('3 / 10');
    expect(others[2].querySelector('[role="progressbar"]')).not.toBeNull();
    expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(2);
  });

  it('rows s lists no other buckets in the body', async () => {
    await render('s');
    expect(bucketsOf().filter((b) => b.getAttribute('data-main') === null)).toHaveLength(0);
  });

  it('rows without a limit shows the count only', async () => {
    mocks.view = buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 7, liveAds: null }] }, null);
    for (const size of ['s', 'm'] as const) {
      await render(size);
      expect(host.querySelector('[data-testid="quota-used"]')?.textContent).toBe('7');
      expect(host.querySelector('[role="progressbar"]')).toBeNull();
      expect(host.querySelector('[data-testid="quota-legend"]')).toBeNull();
      expect(host.textContent).not.toContain('/');
      expect(host.textContent).not.toContain('von');
      expect(host.textContent).not.toContain('noch kostenlos');
    }
  });

  it('rows lists the buckets as compact rows when there is no Waren bucket', async () => {
    mocks.view = buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'REAL_ESTATE', newAds: 2, liveAds: null }] }, catalog);
    for (const size of ['s', 'm'] as const) {
      await render(size);
      expect(host.textContent).toContain('Neue Anzeigen (30 Tage)');
      expect(host.textContent).toContain('Immobilien 2');
      expect(host.querySelector('[role="progressbar"]')).toBeNull();
      expect(host.querySelector('[data-quota-bucket="REAL_ESTATE"]')?.textContent).toContain('Immobilien 2');
    }
  });

  it('s without a Waren bucket shows the other buckets once, not again in the info tip', async () => {
    mocks.view = buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'REAL_ESTATE', newAds: 2, liveAds: null }] }, catalog);
    for (const look of ['rows', 'gauge'] as const) {
      await render('s', look);
      expect(host.textContent).toContain('Immobilien 2');
      expect(tips().join('\n')).not.toContain('Immobilien');
    }
  });

  it('never scrolls the page to #quota on its own', async () => {
    const target = document.createElement('div');
    target.id = 'quota';
    const scroll = vi.fn();
    target.scrollIntoView = scroll;
    document.body.appendChild(target);
    window.location.hash = '#quota';
    try {
      await render('m');
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      target.remove();
      window.location.hash = '';
    }
  });

  it('rows is the default look', async () => {
    await render('m');
    expect(host.querySelector('[data-testid="quota-legend"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="quota-gauge"]')).toBeNull();
  });
});

describe('QuotaCard gauge look', () => {
  const center = () => host.querySelector('[data-testid="gauge-center"]')?.textContent ?? '';
  const segments = () => [...host.querySelectorAll<SVGElement>('[data-gauge-part]')];

  it('gauge s shows the free count in the middle and the used of limit line', async () => {
    await render('s', 'gauge');
    expect(host.querySelector('[data-testid="quota-gauge"]')).not.toBeNull();
    expect(center()).toContain('52');
    expect(center()).toContain('noch kostenlos');
    expect(host.textContent).toContain('48 / ca. 100 · 30 Tage');
    expect(host.querySelectorAll('[role="progressbar"]')).toHaveLength(0);
    expect(host.textContent).not.toContain('Immobilien');
    expect(tips()).toHaveLength(1);
    expect(tips()[0]).toContain('Autos 1 von 2 kostenlos');
    expect(tips()[0]).toContain('Immobilien 2');
    expect(host.querySelector('section')).not.toBeNull();
  });

  it('gauge s puts the parts split into the info tip', async () => {
    mocks.view = viewOf(48, [{ bucket: 'VEHICLE_PARTS', newAds: 3 }]);
    await render('s', 'gauge');
    expect(tips()[0]).toContain('Waren 48 + Fahrzeugzubehör 3');
    expect(host.querySelector('[data-testid="gauge-legend"]')).toBeNull();
  });

  it('gauge segments never run past the half ring when the parts exceed the limit', async () => {
    mocks.view = viewOf(96, [{ bucket: 'VEHICLE_PARTS', newAds: 10 }]);
    await render('s', 'gauge');
    const half = Math.PI * 42;
    const ends = segments().map((s) => -Number(s.getAttribute('stroke-dashoffset')) + Number(s.getAttribute('stroke-dasharray')!.split(' ')[0]));
    expect(ends).toHaveLength(2);
    for (const end of ends) expect(end).toBeLessThanOrEqual(half + 1e-6);
  });

  it('gauge draws no segment for a part that starts at the end of the ring', async () => {
    mocks.view = viewOf(100, [{ bucket: 'VEHICLE_PARTS', newAds: 5 }]);
    await render('s', 'gauge');
    expect(segments().map((s) => s.getAttribute('data-gauge-part'))).toEqual(['CONSUMER_GOODS']);
  });

  it('gauge draws one segment per part with its count on hover/focus', async () => {
    mocks.view = viewOf(48, [{ bucket: 'VEHICLE_PARTS', newAds: 3 }]);
    await render('s', 'gauge');
    expect(segments()).toHaveLength(2);
    expect(segments().map((s) => s.getAttribute('aria-label'))).toEqual(['Waren: 48', 'Fahrzeugzubehör: 3']);
    expect(center()).toContain('49');
    await act(async () => segments()[1].focus());
    expect(center()).toContain('Fahrzeugzubehör');
    expect(center()).toContain('3');
    expect(center()).not.toContain('noch kostenlos');
    await act(async () => segments()[1].blur());
    expect(center()).toContain('49');
    // A tap pins the part until the next tap
    await act(async () => segments()[0].dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => segments()[0].blur());
    expect(center()).toContain('Waren');
  });

  it('gauge shows one segment for a bucket without parts', async () => {
    await render('s', 'gauge');
    expect(segments().map((s) => s.getAttribute('aria-label'))).toEqual(['Waren: 48']);
  });

  it('gauge says „Limit erreicht“ with no free ads left', async () => {
    mocks.view = viewOf(100, []);
    await render('s', 'gauge');
    expect(center()).toContain('0');
    expect(center()).toContain('Limit erreicht');
  });

  it('gauge m shows the legend, the other buckets and the caveat', async () => {
    mocks.view = viewOf(48, [{ bucket: 'VEHICLE_PARTS', newAds: 3 }, ...OTHERS]);
    await render('m', 'gauge');
    const legend = host.querySelector('[data-testid="gauge-legend"]')!;
    expect(legend.querySelectorAll('li')).toHaveLength(2);
    expect(legend.textContent).toContain('Waren');
    expect(legend.textContent).toContain('48');
    expect(legend.textContent).toContain('Fahrzeugzubehör');
    expect(host.textContent).toContain('Autos 1 von 2 kostenlos');
    expect(host.textContent).toContain('Immobilien 2');
    expect(host.textContent).not.toContain(CAVEAT);
    expect(host.textContent).toContain('51 / ca. 100 · 30 Tage');
    expect(center()).toContain('49');
    expect(tips()).toHaveLength(1);
    expect(tips()[0]).not.toContain('Autos');
  });

  it('gauge puts the caveat into the header info tip', async () => {
    for (const size of ['s', 'm'] as const) {
      await render(size, 'gauge');
      expect(tips()[0]).toContain('Laut Kleinanzeigen, kann sich ändern. Stand: vor 12 Min');
      expect(tips()[0]).toContain(CAVEAT);
      expect(host.textContent).not.toContain(CAVEAT);
      expect(host.querySelector('header')?.querySelector('.infoTip')).not.toBeNull();
      expect(host.querySelector('section')?.getAttribute('title')).toBeNull();
    }
  });

  it('gauge without a limit shows the count only', async () => {
    mocks.view = buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 7, liveAds: null }] }, null);
    await render('s', 'gauge');
    expect(host.querySelector('[data-testid="quota-gauge"]')).toBeNull();
    expect(host.textContent).toContain('7');
    expect(host.textContent).not.toContain('von ca.');
    expect(host.textContent).not.toContain('noch kostenlos');
    await render('m', 'gauge');
    expect(host.querySelector('[data-testid="quota-gauge"]')).toBeNull();
    expect(host.textContent).toContain('7');
  });

  it('gauge s lists the buckets as compact rows when there is no Waren bucket', async () => {
    mocks.view = buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'REAL_ESTATE', newAds: 2, liveAds: null }] }, catalog);
    await render('s', 'gauge');
    expect(host.querySelector('[data-testid="quota-gauge"]')).toBeNull();
    expect(host.textContent).toContain('Immobilien 2');
  });

  it('size l renders the m layout in both looks', async () => {
    for (const look of ['rows', 'gauge'] as const) {
      await render('m', look);
      const html = host.innerHTML;
      await render('l', look);
      expect(host.innerHTML).toBe(html);
    }
  });
});

describe('QuotaCard empty states', () => {
  it('shows the empty hint in every size and look and nothing while loading', async () => {
    mocks.view = null;
    for (const look of ['rows', 'gauge'] as const) {
      for (const size of ['s', 'm', 'l'] as const) {
        await render(size, look);
        expect(host.textContent).toContain('Noch kein Kontingent – es erscheint mit dem ersten Abgleich mit Kleinanzeigen.');
      }
    }
    mocks.loading = true;
    await render('l');
    expect(host.textContent).not.toContain('Noch kein Kontingent');
  });
});
