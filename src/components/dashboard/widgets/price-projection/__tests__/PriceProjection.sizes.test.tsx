import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AdListItem } from '@/types/ad';
import type { SalesValueProjection } from '@/lib/dashboard/projection';

// `projection` answers for the user's ads, `sampleProjection` for the sample account the card falls back to
const mocks = vi.hoisted(() => ({ projection: null as unknown, sampleProjection: null as unknown, ads: null as unknown, horizons: [] as number[] }));
vi.mock('@/lib/dashboard/projection', () => ({
  salesValueProjection: (ads: unknown, days: number) => { mocks.horizons.push(days); return ads === mocks.ads ? mocks.projection : mocks.sampleProjection; },
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { PriceProjection } from '../PriceProjection';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const change = (n: number) => ({ file: `ads/${n}.yaml`, title: `Anzeige ${n}`, from: 100, to: 90 });
const projection: SalesValueProjection = {
  points: Array.from({ length: 29 }, (_, day) => ({
    day,
    date: '2026-12-09',
    total: 100 - day,
    changes: day === 3 ? [change(1), change(2)] : day === 7 ? [change(3)] : day === 10 ? [change(4), change(5), change(6)] : [],
  })),
  floor: 40,
  adCount: 2,
};
const ads: AdListItem[] = [ad({ price: 100 })];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  mocks.projection = projection;
  mocks.sampleProjection = projection;
  mocks.ads = ads;
  mocks.horizons = [];
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = (size: 's' | 'm' | 'l', look?: 'chart' | 'figures') => act(async () => { root.render(<PriceProjection ads={ads} size={size} look={look} />); });
const chart = (scope: ParentNode = document.body) => scope.querySelector('svg[aria-label^="Projizierter"]');
const button = (label: string) => [...document.body.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLElement | undefined;
const tile = (label: string) => [...host.querySelectorAll('span')].find((el) => el.textContent === label)?.closest('div') ?? undefined;
const nextDropLine = () => [...host.querySelectorAll('footer')].find((el) => el.textContent?.includes('Nächste Senkung'));
const dropLinks = () => [...host.querySelectorAll('ul a')] as HTMLAnchorElement[];

describe('PriceProjection chart', () => {
  it('chart s draws the chart without the period switch and no dialog', async () => {
    await render('s');
    expect(chart(host)).not.toBeNull();
    expect(host.textContent).not.toContain('14T');
    expect(button('Verlauf ansehen')).toBeUndefined();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelector('svg[aria-label^="Verlauf"]')).toBeNull();
    expect(new Set(mocks.horizons)).toEqual(new Set([28]));
  });

  it('chart s shows today and the end value with the difference in the footer', async () => {
    await render('s');
    expect(host.textContent).toContain('Heute 100 € → in 28 Tagen 72 €');
    expect(host.textContent).toContain('−28 € · −28 %');
  });

  it('chart s shows the day tooltip on tap and keeps the chart reachable by name', async () => {
    await render('s');
    const svg = chart(host) as SVGElement;
    expect(svg.getAttribute('aria-label')).toMatch(/Projizierter Verkaufswert/);
    await act(async () => { svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(host.querySelector('[role="status"][data-day]')).not.toBeNull();
  });

  it('chart m draws the chart with the period switch and no drop list', async () => {
    await render('m');
    expect(chart(host)?.getAttribute('viewBox')).toBe('0 0 700 260');
    expect(host.textContent).toContain('14T');
    expect(host.textContent).toContain('56T');
    expect(host.textContent).not.toContain('Nächste Preissenkungen');
  });

  it('chart l draws the chart beside the next 5 price drops', async () => {
    await render('l');
    expect(chart(host)).not.toBeNull();
    expect(host.textContent).toContain('Nächste Preissenkungen');
    const links = dropLinks();
    expect(links).toHaveLength(5);
    expect(links[0].textContent).toContain('Anzeige 1');
    expect(links[0].textContent).toContain('100 € → 90 €');
    expect(links[0].getAttribute('href')).toContain('ads%2F1.yaml');
  });
});

describe('PriceProjection figures', () => {
  it('figures s shows the today and end tiles with the difference badge', async () => {
    await render('s', 'figures');
    expect(tile('Heute')?.textContent).toContain('100 €');
    expect(tile('in 28 Tagen')?.textContent).toContain('72 €');
    expect(tile('in 28 Tagen')?.textContent).toContain('−28 € · −28 %');
    expect(tile('Heute')?.textContent).not.toContain('−28');
    expect(host.textContent).not.toContain('14T');
    expect(button('Verlauf ansehen')).toBeUndefined();
    expect(host.querySelector('svg[aria-label^="Verlauf"]')).toBeNull();
    expect(new Set(mocks.horizons)).toEqual(new Set([28]));
  });

  it('figures s stacks the two tiles, m and l keep them side by side', async () => {
    for (const [size, arrangement] of [['s', 'stacked'], ['m', 'row'], ['l', 'row']] as const) {
      await render(size, 'figures');
      expect(host.querySelector('[data-arrangement]')?.getAttribute('data-arrangement')).toBe(arrangement);
    }
  });

  it('figures fills the card with the area chart and the floor line', async () => {
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size, 'figures');
      const svg = chart(host) as SVGElement;
      expect(svg.getAttribute('aria-label')).toMatch(/Projizierter Verkaufswert/);
      expect(svg.querySelectorAll('path')).toHaveLength(2);
      expect(svg.querySelector('line[class*="floor"]')).not.toBeNull();
      expect([...svg.querySelectorAll('text')].map((t) => t.textContent)).toEqual(['Untergrenze 40 €']);
      // The area uses a flat fill; no gradient is declared
      expect(svg.querySelector('linearGradient')).toBeNull();
    }
  });

  it('figures chart answers the arrow keys with the day tooltip', async () => {
    await render('s', 'figures');
    await act(async () => { chart(host)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(host.querySelector('[role="status"][data-day]')).not.toBeNull();
  });

  it('figures m switches the period', async () => {
    await render('m', 'figures');
    expect(tile('in 28 Tagen')?.textContent).toContain('72 €');
    expect(host.textContent).not.toContain('Nächste Preissenkungen');
    await act(async () => { button('56T')?.click(); });
    expect(tile('in 56 Tagen')).toBeDefined();
    expect(mocks.horizons[mocks.horizons.length - 1]).toBe(56);
  });

  it.each(['s', 'm'] as const)('figures %s names the next drop under the chart', async (size) => {
    await render(size, 'figures');
    const line = nextDropLine();
    expect(line?.textContent).toContain('Anzeige 1');
    expect(line?.textContent).toContain('100 € → 90 €');
    expect(dropLinks()).toHaveLength(0);
    expect(host.textContent).not.toContain('Nächste Preissenkungen');
  });

  it('figures l lists the drops beside the chart instead of the next-drop line', async () => {
    await render('l', 'figures');
    expect(host.textContent).toContain('14T');
    expect(nextDropLine()).toBeUndefined();
    expect(host.textContent).toContain('Nächste Preissenkungen');
    expect(dropLinks()).toHaveLength(5);
  });

  it('figures s says so when no price drop follows', async () => {
    mocks.projection = { ...projection, points: projection.points.map((p) => ({ ...p, changes: [] })) };
    await render('s', 'figures');
    expect(host.textContent).toContain('Keine Preissenkung in diesem Zeitraum.');
  });
});

describe('PriceProjection without a projection', () => {
  it.each(['chart', 'figures'] as const)('%s shows the sample and its message in every size', async (look) => {
    mocks.projection = null;
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size, look);
      expect(host.textContent).toContain('Keine Preisprojektion');
      expect(host.textContent).toContain('Beispiel');
      const drawn = [...host.querySelectorAll('svg')];
      expect(drawn.length).toBeGreaterThan(0);
      expect(drawn.every((svg) => svg.closest('[aria-hidden="true"]'))).toBe(true);
    }
  });

  it.each(['chart', 'figures'] as const)('%s keeps the sample\'s ad count out of the live header', async (look) => {
    mocks.projection = null;
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size, look);
      expect(host.querySelector('header')?.textContent).not.toMatch(/\d+ Anzeigen? mit Auto-Senkung/);
    }
  });

  it('shows no sample while a projection exists', async () => {
    await render('m');
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.querySelector('[aria-hidden="true"] svg')).toBeNull();
  });
});
