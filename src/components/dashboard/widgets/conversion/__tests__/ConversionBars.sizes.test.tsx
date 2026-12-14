import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';
import type { WidgetSize } from '@/lib/dashboard/widget-types';

const mocks = vi.hoisted(() => ({ stats: undefined as unknown }));
vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: mocks.stats }) }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => (id: string | null | undefined) => id ?? '', unknownCategoryTitle: () => undefined }));
// The real tooltip measures itself for the viewport clamp, which jsdom cannot; the stand-in keeps its text.
vi.mock('@/components/ads/AdForm/InfoTip', () => ({ InfoTip: ({ text, label }: { text: string; label?: string }) => <span className="infoTip" data-text={text} data-label={label} /> }));

import { ConversionBars } from '../ConversionBars';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// The table card watches its size for the scroll shadows, which jsdom cannot provide.
Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

interface StatEntry { state: string; views: number; watchlist: number; replies: number; expires_at: null; activated_at: string | null }
const entry = (views: number, watchlist: number, replies: number, activatedAt: string | null = null): StatEntry => ({ state: 'active', views, watchlist, replies, expires_at: null, activated_at: activatedAt });
const ads = [
  ad({ id: 1, file: 'a', category: '161/173' }),
  ad({ id: 2, file: 'b', category: '80/81' }),
  ad({ id: 3, file: 'c', category: '161/173' }),
];
const setStats = (entries: Record<string, StatEntry>) => {
  mocks.stats = { last_updated: '2026-12-02T10:00:00.000Z', syncing: false, sync_status: 'ok', ads: entries };
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  // Totals: 1.734 views, 173 watchlist entries, 17 inquiries; category 161/173 holds 1.500 of the views.
  setStats({ '1': entry(1000, 100, 10), '2': entry(234, 23, 2), '3': entry(500, 50, 5) });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = (size: WidgetSize, list = ads, look?: 'bars' | 'figures') => act(async () => { root.render(<ConversionBars ads={list} size={size} look={look} />); });
const tips = () => [...host.querySelectorAll('.infoTip')].map((el) => el.getAttribute('data-text'));
const tipLabels = () => [...host.querySelectorAll('.infoTip')].map((el) => el.getAttribute('data-label'));
const categoryRows = () => [...host.querySelectorAll('tbody tr')].map((tr) => tr.textContent ?? '');

describe('ConversionBars bars', () => {
  it('bars s shows the three bars with counts and the rates in tooltips, without the metric tiles', async () => {
    await render('s');
    const rows = [...host.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(rows).toEqual(['Aufrufe1.734', 'Merkliste173', 'Anfragen17']);
    expect(host.textContent).not.toContain('%');
    expect(tips()).toEqual(['10 % der Aufrufe', '1 % der Aufrufe']);
    expect(tipLabels()).toEqual(['Hinweis zu Merkliste', 'Hinweis zu Anfragen']);
    expect(host.querySelector('table')).toBeNull();
    expect(host.querySelector('[data-testid="conversion-step"]')).toBeNull();
    expect(host.textContent).not.toContain('Ø Aufrufe/Tag');
    expect(host.textContent).not.toContain('Anzeigen mit Anfrage');
  });

  it('bars m adds the views-per-day average and the ads with inquiries as tiles', async () => {
    // All three ads activated 10 days ago: 1.734 views over 30 days sum to 57,8 per day.
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    const ka = `${tenDaysAgo.getDate()}.${tenDaysAgo.getMonth() + 1}.${tenDaysAgo.getFullYear()}`;
    setStats({
      '1': entry(1000, 100, 10, ka),
      '2': entry(234, 23, 2, ka),
      '3': entry(500, 50, 5, ka),
    });
    await render('m');
    expect(host.textContent).toContain('Ø Aufrufe/Tag');
    expect(host.textContent).toContain('57,8');
    expect(host.textContent).toContain('Anzeigen mit Anfrage');
    expect(host.textContent).toContain('3 von 3');
  });

  it('counts the per-day average only over the ads with an activation date', async () => {
    // Two ads with a date hold 1.234 views over 20 days (61,7); the third without a date must not dilute them.
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    const ka = `${tenDaysAgo.getDate()}.${tenDaysAgo.getMonth() + 1}.${tenDaysAgo.getFullYear()}`;
    setStats({
      '1': entry(1000, 100, 10, ka),
      '2': entry(234, 23, 2, ka),
      '3': entry(500, 50, 5, null),
    });
    await render('m');
    expect(host.textContent).toContain('61,7');
    expect(host.textContent).not.toContain('57,8');
    expect(host.textContent).toContain('3 von 3');
  });

  it('shows a dash as the views-per-day average when no ad has an activation date', async () => {
    await render('m');
    expect(host.textContent).toContain('Ø Aufrufe/Tag');
    expect(host.textContent).toContain('–');
    expect(host.textContent).toContain('3 von 3');
  });

  it('bars m shows the three step bars with rates and the two figure bars below, none on the first bar', async () => {
    await render('m');
    const rows = [...host.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toBe('Aufrufe1.734');
    expect(rows[1]).toContain('173 · 10 %');
    expect(rows[2]).toContain('17 · 1 %');
    expect(rows[3]).toContain('Ø Aufrufe/Tag–');
    expect(rows[4]).toContain('Anzeigen mit Anfrage3 von 3');
    expect(host.querySelector('table')).toBeNull();
    expect(tips()).toEqual([]);
  });

  it('bars l shows the bars with rates and a table of the top categories with views and both rates', async () => {
    await render('l');
    expect(host.querySelectorAll('li')).toHaveLength(5);
    expect(host.textContent).toContain('173 · 10 %');
    expect(host.textContent).toContain('Nach Kategorie');
    const rows = categoryRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('161/173');
    expect(rows[0]).toContain('1.500');
    expect(rows[0]).toContain('10 %');
    expect(rows[0]).toContain('1 %');
    expect(rows[1]).toContain('80/81');
    expect(rows[1]).toContain('234');
  });

  it('category table rows are the shared table row (with the row divider), not a bare tr', async () => {
    await render('l');
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.className).not.toBe('');
  });

  it('bars l lists at most the 5 categories with the most views', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ad({ id: 10 + i, file: `f${i}`, category: `c${i}` }));
    setStats(Object.fromEntries(many.map((a, i) => [String(a.id), entry(100 + i, 1, 0)])));
    await render('l', many);
    const rows = categoryRows();
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain('c6');
    expect(rows.join()).not.toContain('c0');
  });
});

describe('ConversionBars figures', () => {
  it('figures s shows three large figures with arrows between them and the rates in tooltips, no bars', async () => {
    await render('s', ads, 'figures');
    const steps = [...host.querySelectorAll('[data-testid="conversion-step"]')].map((el) => el.textContent ?? '');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain('1.734');
    expect(steps[1]).toContain('173');
    expect(steps[2]).toContain('17');
    expect(host.querySelectorAll('[data-testid="conversion-arrow"]')).toHaveLength(2);
    expect(host.querySelectorAll('li')).toHaveLength(0);
    expect(host.textContent).not.toContain('%');
    expect(tips()).toEqual(['10 % der Aufrufe', '1 % der Aufrufe']);
    expect(tipLabels()).toEqual(['Hinweis zu Merkliste', 'Hinweis zu Anfragen']);
    expect(host.querySelector('table')).toBeNull();
  });

  it('figures m shows each rate under its arrow and the two figure bars below', async () => {
    await render('m', ads, 'figures');
    const arrows = [...host.querySelectorAll('[data-testid="conversion-arrow"]')].map((el) => el.textContent ?? '');
    expect(arrows).toEqual(['10 %', '1 %']);
    expect(host.querySelectorAll('[data-testid="conversion-step"]')).toHaveLength(3);
    expect(tips()).toEqual([]);
    const rows = [...host.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(rows).toEqual(['Ø Aufrufe/Tag–', 'Anzeigen mit Anfrage3 von 3']);
    expect(host.querySelector('table')).toBeNull();
  });

  it('figures l shows the figures with rates and the top categories table', async () => {
    await render('l', ads, 'figures');
    const arrows = [...host.querySelectorAll('[data-testid="conversion-arrow"]')].map((el) => el.textContent ?? '');
    expect(arrows).toEqual(['10 %', '1 %']);
    expect(host.textContent).toContain('Nach Kategorie');
    const rows = categoryRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('161/173');
    expect(host.querySelectorAll('li')).toHaveLength(2);
  });
});

describe('ConversionBars without numbers', () => {
  it.each(['bars', 'figures'] as const)('%s shows the hint without synced numbers in every size', async (look) => {
    mocks.stats = undefined;
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size, ads, look);
      expect(host.textContent).toContain('Noch keine Zahlen');
    }
  });
});
