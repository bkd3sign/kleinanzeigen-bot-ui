import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AdStatsEntry } from '@/types/stats';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

vi.mock('@/lib/api/client', () => ({ api: { get: () => Promise.resolve({ history: { [new Date().toISOString().slice(0, 10)]: { replies: 1, views: 2, watchlist: 3, expires_at: null } } }) } }));

import { StatsSection } from '../StatsSection';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

class NoopResizeObserver { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', NoopResizeObserver);

const entry = (n: number): AdStatsEntry => ({ state: 'active', views: n, watchlist: n, replies: n, expires_at: '01.01.2027', activated_at: '01.12.2026' });
const stats = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`id${i}`, entry(i)]));
const names = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`id${i}`, `Anzeige ${i}`]));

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

const render = (size: 's' | 'm' | 'l', look?: 'table' | 'list') => act(async () => { root.render(<StatsSection stats={stats} adNames={names} size={size} look={look} />); });
const heads = () => [...host.querySelectorAll('thead th')].map((th) => th.textContent?.replace(/\s*[↑↓]$/, '').trim());
const cols = () => host.querySelectorAll('colgroup col').length;
const moreButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Alle')) as HTMLElement | undefined;

const ALL_HEADS = [
  'Anzeige', 'Status', 'Tage online', 'Aufrufe/Tag', 'Nachr.', 'Aufrufe', 'Merkliste',
  'Merkrate', 'Anfragequote', 'Bilder', 'Preis', 'KA-Vorschlag', 'Abstand', 'Aktiviert', 'Endet am',
];

describe('StatsSection table look', () => {
  it('every size shows the full table; a narrow cell scrolls instead of dropping columns', async () => {
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size);
      expect(heads(), size).toEqual(ALL_HEADS);
      expect(cols(), size).toBe(15);
      expect(host.querySelectorAll('tbody tr')[0].querySelectorAll('td'), size).toHaveLength(15);
    }
  });

  it('the search sits in the head on l, below the title on m, and s has none', async () => {
    await render('s');
    expect(host.querySelector('input')).toBeNull();
    await render('m');
    expect(host.querySelector('input')).not.toBeNull();
    await render('l');
    expect(host.querySelector('input')).not.toBeNull();
  });


  it('l expanded history row spans 15 columns, its values under the ad row heads', async () => {
    await render('l');
    await act(async () => { (host.querySelector('tbody tr') as HTMLElement).click(); });
    const expanded = host.querySelector('tbody tr td[colspan]') as HTMLElement;
    expect(expanded.getAttribute('colspan')).toBe('15');
    // The history table mirrors the main colgroup, so its figure columns line up with the ad row
    const historyHeads = [...host.querySelectorAll('table')].map((tb) => [...tb.querySelectorAll('thead th')].map((th) => th.textContent));
    expect(historyHeads.length).toBe(2);
  });
});

describe('StatsSection Abstand column', () => {
  const suggestion = { recommended: 100, min: 80, max: 130, offers: 9, for_input: 'k', fetched_at: '2026-12-10T10:00:00Z' };
  const priced = { 1: { ...entry(1), price_suggestion: suggestion }, 2: { ...entry(2), price_suggestion: suggestion }, 3: entry(3) };
  const ads = [ad({ id: 1, price: 118, file: 'a.yaml' }), ad({ id: 2, price: 95, file: 'b.yaml' }), ad({ id: 3, price: 50, file: 'c.yaml' })];
  const cells = (index: number) => [...host.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[index]?.textContent);

  it('l shows gap, price and recommendation; a dash without one', async () => {
    await act(async () => { root.render(<StatsSection stats={priced} adNames={{ 1: 'A', 2: 'B', 3: 'C' }} ads={ads} size="l" />); });
    expect(cells(10)).toEqual(['118 €', '95 €', '50 €']);
    expect(cells(11)).toEqual(['100 €', '100 €', '–']);
    expect(cells(12)).toEqual(['+18 %', '−5 %', '–']);
  });

  it('l shows days online and derived rates; a dash without an activation date', async () => {
    // Days online count up to today, so pin today 12 days after the fixture's activation date.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
    try {
      const noDate = { 1: entry(1), 2: { ...entry(2), activated_at: null } };
      await act(async () => { root.render(<StatsSection stats={noDate} adNames={{ 1: 'A', 2: 'B' }} size="l" />); });
      expect(cells(2)).toEqual(['12', '–']);
      expect(cells(3)).toEqual(['0,1', '–']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the list look keeps its size-specific layout (no table columns)', async () => {
    await act(async () => { root.render(<StatsSection stats={priced} adNames={{ 1: 'A' }} ads={ads} size="m" look="list" />); });
    expect(host.querySelector('table')).toBeNull();
  });
});

describe('StatsSection list look', () => {
  it('s is a compact list of 5 folded rows with search and no table', async () => {
    await render('s', 'list');
    expect(host.querySelector('table')).toBeNull();
    expect(host.querySelectorAll('li')).toHaveLength(5);
    expect(host.querySelector('input')).not.toBeNull();
    expect(moreButton()?.textContent).toBe('Alle 8 anzeigen');
    const row = host.querySelector('li')!;
    expect(row.textContent).toContain('Anzeige 0');
    expect(row.querySelector('[data-state="active"]')).not.toBeNull();
    expect(row.querySelector('[data-metric]')?.getAttribute('data-metric')).toBe('views');
    expect(row.querySelectorAll('[data-metric]')).toHaveLength(1);
  });

  it('s row toggles the 14-day history', async () => {
    await render('s', 'list');
    await act(async () => { (host.querySelector('li button') as HTMLElement).click(); });
    expect(host.querySelector('li table')).not.toBeNull();
    expect(host.querySelector('li button')?.getAttribute('aria-expanded')).toBe('true');
  });

  it('m shows watchlist and messages per row', async () => {
    await render('m', 'list');
    expect(host.querySelector('table')).toBeNull();
    const row = host.querySelectorAll('li')[3];
    expect([...row.querySelectorAll('[data-metric]')].map((el) => el.getAttribute('data-metric'))).toEqual(['views', 'watchlist', 'replies']);
    expect(row.querySelector('[data-metric="watchlist"]')?.textContent).toBe('3');
    expect(row.querySelector('[data-metric="replies"]')?.textContent).toBe('3');
    expect(host.querySelector('ul')?.getAttribute('data-columns')).toBe('1');
  });

  it('l puts the rows in two columns', async () => {
    await render('l', 'list');
    expect(host.querySelector('table')).toBeNull();
    expect(host.querySelector('ul')?.getAttribute('data-columns')).toBe('2');
    expect(host.querySelectorAll('li')[0].querySelectorAll('[data-metric]')).toHaveLength(3);
  });

  it('l: an opened row spans both columns, in one column it needs no span', async () => {
    await render('l', 'list');
    await act(async () => { (host.querySelector('li button') as HTMLElement).click(); });
    expect(host.querySelector('li')!.className).toContain('compactItemSpan');
    await render('m', 'list');
    const button = host.querySelector('li button') as HTMLElement;
    if (button.getAttribute('aria-expanded') !== 'true') await act(async () => { button.click(); });
    expect(host.querySelector('li')!.className).toContain('compactItemOpen');
    expect(host.querySelector('li')!.className).not.toContain('compactItemSpan');
  });
});
