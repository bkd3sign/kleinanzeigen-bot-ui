import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

const mocks = vi.hoisted(() => ({ stats: undefined as unknown }));
vi.mock('@/hooks/useData', () => ({ useData: () => ({ data: mocks.stats }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { PriceViews } from '../PriceViews';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Prices 10…600; only the last one is expensive and hardly seen
const rows = [[10, 90], [20, 80], [30, 70], [40, 60], [50, 70], [600, 1]];
const ads = rows.map(([price], i) => ad({ file: `ads/${i}.yaml`, id: i + 1, title: `Anzeige ${i + 1}`, price }));
const withStats = (list: typeof ads) => ({
  last_updated: '2026-12-11T10:00:00Z',
  ads: Object.fromEntries(list.map((a, i) => [String(a.id), { state: 'active', views: rows[i][1], watchlist: 0, replies: 0, expires_at: null, activated_at: '1.1.2020' }])),
});
// Views over thousands of days would all round to zero: use a recent activation instead
const recent = () => {
  const d = new Date(Date.now() - 10 * 86_400_000);
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
};
const statsAt = (list: typeof ads) => {
  const s = withStats(list);
  for (const e of Object.values(s.ads)) e.activated_at = recent();
  return s;
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  mocks.stats = statsAt(ads);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = (size: 's' | 'm' | 'l', list = ads) => act(async () => { root.render(<PriceViews ads={list} size={size} />); });
const chart = () => host.querySelector('svg[aria-label^="Preis gegen Aufrufe"]');
const redDots = () => host.querySelectorAll('circle[data-overpriced]');

describe('PriceViews sizes', () => {
  it('s: shows the number of red ads and a compact chart', async () => {
    await render('s');
    expect(host.textContent).toContain('Teuer, kaum aufgerufen');
    expect(host.textContent).toContain('von 6 Anzeigen');
    expect(chart()).not.toBeNull();
    expect(redDots()).toHaveLength(1);
    expect(host.textContent).not.toContain('Übrige Anzeigen');
  });

  it('m: shows the chart with a short legend and no list', async () => {
    await render('m');
    expect(chart()).not.toBeNull();
    expect(host.textContent).toContain('Übrige Anzeigen');
    expect(host.querySelector('ul a[href^="/ads/edit"]')).toBeNull();
  });

  it('l: lists the red ads beside the chart with price and views per day', async () => {
    await render('l');
    const link = host.querySelector('ul a[href^="/ads/edit"]') as HTMLAnchorElement;
    expect(link.textContent).toContain('Anzeige 6');
    expect(link.textContent).toContain('600 €');
    expect(link.textContent).toContain('0,1 Aufrufe/Tag');
  });

  it('every size says what red means', async () => {
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size);
      expect(host.textContent).toContain('Jeder Punkt ist eine Anzeige. Rot: teuer, kaum aufgerufen.');
    }
  });

  it('walks the dots by arrow key and links the active ad', async () => {
    await render('m');
    const svg = chart() as SVGSVGElement;
    await act(async () => { svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })); });
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toContain('Anzeige 6');
    expect(status?.textContent).toContain('600 €');
    expect(status?.textContent).toContain('Teuer, kaum aufgerufen');
    expect(status?.querySelector('a')?.getAttribute('href')).toBe('/ads/edit?file=ads%2F5.yaml');
  });

  it('shows the empty state with fewer than three ads with data', async () => {
    const few = ads.slice(0, 2);
    mocks.stats = statsAt(few);
    await render('m', few);
    expect(host.textContent).toContain('Noch zu wenige Anzeigen mit Aufrufen');
    expect(host.textContent).toContain('Beispiel');
    expect(chart()).not.toBeNull();
    expect(chart()!.closest('[aria-hidden="true"][inert]')).not.toBeNull();
  });
});
