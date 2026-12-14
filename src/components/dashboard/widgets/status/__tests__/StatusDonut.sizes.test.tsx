import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

const mocks = vi.hoisted(() => ({ stats: undefined as unknown }));
vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: mocks.stats }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

import { StatusDonut } from '../StatusDonut';
import { filterAds, parseListFilter } from '@/lib/ads/list-filter';
import type { StatsResponse } from '@/types/stats';
import { formatKaDate } from '@/lib/ads/status';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Three drafts (no id) and one inactive ad
const ads = [
  ...Array.from({ length: 3 }, (_, i) => ad({ file: `d${i}` })),
  ad({ file: 'x', id: 9, active: false }),
];
// Plus one ad with no status badge worth a filter ("Aktiv")
const adsWithActive = [...ads, ad({ file: 'y', id: 10 })];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = (size: 's' | 'm' | 'l', list = ads) => act(async () => { root.render(<StatusDonut ads={list} size={size} />); });
const legend = () => [...host.querySelectorAll('ul li')];
const segments = () => [...host.querySelectorAll<SVGCircleElement>('circle[tabindex="0"]')];
const center = () => host.querySelector('[data-testid="donut-center"]')?.textContent ?? '';
const focus = (el: Element) => act(async () => { el.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
const blur = (el: Element) => act(async () => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

describe('StatusDonut sizes', () => {
  it('s: only the ring with the total in the middle; the legend is screen-reader only', async () => {
    await render('s');
    expect(host.querySelector('svg')).not.toBeNull();
    expect(center()).toContain('4');
    expect(center()).toContain('Gesamt');
    expect(legend().length).toBeGreaterThan(1);
    expect(host.querySelector('ul')?.classList.contains('srOnly')).toBe(true);
  });

  it('s: segments are keyboard-focusable with an aria-label', async () => {
    await render('s');
    expect(segments()).toHaveLength(2);
    expect(segments()[0].getAttribute('aria-label')).toBe('Entwurf: 3 (75 %)');
  });

  it('s: focusing a segment shows its count, label and share in the middle; blur resets', async () => {
    await render('s');
    await focus(segments()[0]);
    expect(center()).toContain('3');
    expect(center()).toContain('Entwurf');
    expect(center()).toContain('75 %');
    await blur(segments()[0]);
    expect(center()).toContain('Gesamt');
  });

  it('s: a tap toggles the segment, a tap elsewhere resets', async () => {
    await render('s');
    await click(segments()[1]);
    expect(center()).toContain('Inaktiv');
    await click(segments()[1]);
    expect(center()).toContain('Gesamt');
    await click(segments()[1]);
    expect(center()).toContain('Inaktiv');
    await click(document.body);
    expect(center()).toContain('Gesamt');
  });

  it('m: ring and visible legend, each row with count, share in % and a filter link', async () => {
    await render('m');
    expect(host.querySelector('svg')).not.toBeNull();
    expect(host.querySelector('ul')?.classList.contains('srOnly')).toBe(false);
    const rows = legend();
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) expect(row.textContent).toMatch(/\d+(,\d)? %/);
    const texts = rows.map((r) => r.textContent);
    expect(texts.some((t) => t?.includes('75 %'))).toBe(true);
    expect(texts.some((t) => t?.includes('25 %'))).toBe(true);
  });

  it('m: the ring leads at its large size, the legend is the compact one', async () => {
    await render('m');
    expect(host.querySelector('[data-ring]')?.getAttribute('data-ring')).toBe('large');
    expect(host.querySelector('ul')?.getAttribute('data-legend')).toBe('compact');
  });

  it('m: legend rows with count and share link to the filtered ads list, except states without a filter', async () => {
    await render('m', adsWithActive);
    const rows = legend();
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.textContent).toMatch(/\d+(,\d)? %/);
    const hrefOf = (label: string) => rows.find((r) => r.textContent?.includes(label))?.querySelector('a')?.getAttribute('href');
    expect(hrefOf('Entwurf')).toBe('/ads?status=draft&exact=1');
    expect(hrefOf('Inaktiv')).toBe('/ads?status=inactive&exact=1');
    expect(rows.find((r) => r.textContent?.includes('Aktiv') && !r.textContent.includes('Inaktiv'))?.querySelector('a')).toBeNull();
  });

  it('m: a changed ad that expires soon counts once, and each link opens the list of its own count', async () => {
    const kaDate = formatKaDate(new Date(Date.now() + 3 * 86_400_000));
    mocks.stats = { ads: { '20': { state: 'active', expires_at: kaDate } } };
    try {
      const list = [ad({ file: 'both', id: 20, is_changed: true }), ad({ file: 'plain-changed', id: 21, is_changed: true })];
      await render('m', list);
      const rows = legend();
      const countOf = (label: string) => Number(rows.find((r) => r.textContent?.includes(label))?.querySelector('[data-legend-value]')?.textContent?.match(/^\d+/)?.[0]);
      const hrefOf = (label: string) => rows.find((r) => r.textContent?.includes(label))?.querySelector('a')?.getAttribute('href');
      expect(rows).toHaveLength(2);
      expect(countOf('Läuft bald ab') + countOf('Geändert')).toBe(2);
      // The exact filter resolves each link to exactly its legend count
      const params = new URLSearchParams(hrefOf('Geändert')!.split('?')[1]);
      const filtered = filterAds(list, parseListFilter(params), mocks.stats as StatsResponse);
      expect(filtered).toHaveLength(countOf('Geändert'));
      const expiringParams = new URLSearchParams(hrefOf('Läuft bald ab')!.split('?')[1]);
      expect(filterAds(list, parseListFilter(expiringParams), mocks.stats as StatsResponse)).toHaveLength(countOf('Läuft bald ab'));
    } finally {
      mocks.stats = undefined;
    }
  });
});
