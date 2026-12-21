import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { series, type ReputationDay } from '@/lib/store/views/reputation';
import type { WidgetSize } from '@/lib/dashboard/widget-types';

const mocks = vi.hoisted(() => ({
  view: undefined as unknown,
  profile: undefined as unknown,
  loading: false,
  ranges: [] as (string | undefined)[],
  refreshed: 0,
}));
vi.mock('@/hooks/useData', () => ({
  useData: (name: string, _view: string, params?: { range?: string }) => {
    if (name !== 'reputation') throw new Error(`unexpected view ${name}`);
    mocks.ranges.push(params?.range);
    return { data: mocks.view, isLoading: mocks.loading, isError: false };
  },
}));
vi.mock('@/hooks/useMessages', () => ({
  useKaProfile: () => { mocks.refreshed += 1; return { data: mocks.profile }; },
  useResponderStatus: () => ({ data: undefined }),
  useBuyerActivity: () => ({ data: undefined }),
}));

import { Reputation } from '../Reputation';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = new Date('2026-12-16T10:00:00Z'); // 11:00 in Berlin

/** The view's answer for these stored days, as it stood on 16 Dec 2026. */
const setSeries = (entries: ReputationDay[], days = 90) => { mocks.view = series(entries, days, NOW); };
const day = (date: string, ratingCount: number, followers?: number, averageRating?: number): ReputationDay => ({
  date, ratingCount, ...(followers !== undefined ? { followers } : {}), ...(averageRating !== undefined ? { averageRating } : {}),
});
const everyDay = [day('2026-12-10', 10, 3, 4.5), day('2026-12-11', 11, 3, 4.5), day('2026-12-12', 12, 4, 4.6), day('2026-12-13', 14, 4, 4.6), day('2026-12-14', 15, 5, 4.7), day('2026-12-15', 16, 5, 4.7), day('2026-12-16', 18, 6, 4.8)];

let root: Root;
let host: HTMLElement;
let narrow = false;
beforeEach(() => {
  narrow = false;
  // The card asks the window whether the board arranges columns; jsdom has no media queries.
  window.matchMedia = ((query: string) => ({
    matches: query.startsWith('(min-width') ? !narrow : false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  mocks.view = undefined;
  mocks.profile = undefined;
  mocks.loading = false;
  mocks.ranges = [];
  mocks.refreshed = 0;
  // The chart measures its box, which jsdom cannot provide.
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = (size: WidgetSize, look: 'chart' | 'figures' | 'bars' = 'chart') => act(async () => { root.render(<Reputation size={size} look={look} />); });
const text = () => host.textContent ?? '';
const gapLines = () => host.querySelectorAll('path[class*="gapLine"]');
const tileOf = (label: string) => [...host.querySelectorAll('[class*="label"]')].find((el) => el.textContent === label)!.closest('div')!;

describe.each<WidgetSize>(['s', 'm', 'l'])('Reputation chart look at %s', (size) => {
  it('draws both series with today\'s numbers in the legend', async () => {
    setSeries(everyDay);
    await render(size);
    expect(host.querySelector('svg')).not.toBeNull();
    expect(text()).toContain('Bewertungen');
    expect(text()).toContain('Follower');
    expect(text()).toContain('18');
    expect(text()).toContain('6');
  });

  it('draws the line solid while every day has a stored value, and not at all before the first one', async () => {
    setSeries(everyDay);
    await render(size);
    expect(gapLines()).toHaveLength(0);
  });

  it('draws the days without a stored value dashed, without inventing a value', async () => {
    setSeries([day('2026-12-10', 10, 3), day('2026-12-16', 18, 6)]);
    await render(size);
    expect(gapLines().length).toBeGreaterThan(0);
  });
});

describe.each<'chart' | 'figures' | 'bars'>(['chart', 'figures', 'bars'])('Reputation %s look on a phone', (look) => {
  it('is the small card whatever size was chosen', async () => {
    setSeries(everyDay);
    await render('s', look);
    const small = text();
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    narrow = true;
    for (const size of ['m', 'l'] as const) {
      await render(size, look);
      expect(text()).toBe(small);
    }
    expect(mocks.ranges.at(-1)).toBe('30d');
  });
});

describe.each<WidgetSize>(['m', 'l'])('Reputation chart look legend at %s', (size) => {
  it('shows the legend with both current values below the chart', async () => {
    setSeries(everyDay);
    await render(size);
    const values = [...host.querySelectorAll('[data-legend-value]')].map((el) => el.textContent);
    expect(values).toEqual(['18', '6']);
  });
});

describe('Reputation Schnitt tile', () => {
  it('shows the trend of the average inside the tile where the large card has it, and not on a phone', async () => {
    setSeries(everyDay);
    await render('l');
    expect(tileOf('Schnitt').querySelector('svg[role="img"]')).not.toBeNull();
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    narrow = true;
    await render('l');
    expect(text()).not.toContain('Schnitt');
  });

  it('draws no trend without two stored values', async () => {
    setSeries([day('2026-12-15', 5, 2), day('2026-12-16', 6, 3, 4.9)]);
    await render('l');
    expect(tileOf('Schnitt').querySelector('svg[role="img"]')).toBeNull();
  });
});

describe('Reputation chart look', () => {
  it('shows the range switch and asks the view for the chosen range', async () => {
    setSeries(everyDay);
    await render('m');
    expect(mocks.ranges.at(-1)).toBe('90d');
    await act(async () => { host.querySelector('button[title="Das letzte Jahr"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(mocks.ranges.at(-1)).toBe('1y');
    await act(async () => { host.querySelector('button[title="Die letzten 30 Tage"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(mocks.ranges.at(-1)).toBe('30d');
  });

  it('starts the small card on 30 days', async () => {
    setSeries(everyDay);
    await render('s');
    expect(mocks.ranges[0]).toBe('30d');
  });

  it('has the large card show the three figures above the chart', async () => {
    setSeries(everyDay);
    await render('l');
    expect(text()).toContain('Schnitt');
    expect(text()).toContain('4,8');
    expect(text()).toContain('+8');
  });

  it('keeps the profile fresh while it is shown', async () => {
    setSeries(everyDay);
    await render('m');
    expect(mocks.refreshed).toBeGreaterThan(0);
  });
});

describe.each<WidgetSize>(['s', 'm', 'l'])('Reputation figures look at %s', (size) => {
  it('shows the three figures with their change', async () => {
    setSeries(everyDay);
    await render(size, 'figures');
    expect(text()).toContain('Bewertungen');
    expect(text()).toContain('Schnitt');
    expect(text()).toContain('Follower');
    expect(text()).toContain('+8');
    expect(text()).toContain('+3');
    expect(text()).toContain('+0,3');
  });

  it('shows a figure without any value as a dash, with no change badge, instead of zero', async () => {
    setSeries([day('2026-12-15', 5), day('2026-12-16', 6)]);
    await render(size, 'figures');
    const tile = tileOf('Follower');
    expect(tile.querySelector('[class*="valueLg"]')?.textContent).toBe('–');
    // Label and dash only: no change badge, no „vor … Tagen“ hint
    expect(tile.textContent).toBe('Follower–');
    expect(tileOf('Bewertungen').textContent).toContain('+1');
  });

  it('stands from the first stored day', async () => {
    setSeries([day('2026-12-16', 7, 2, 4.9)]);
    await render(size, 'figures');
    expect(text()).toContain('7');
    expect(text()).not.toContain('Noch kein Verlauf');
  });
});

describe('Reputation figures look', () => {
  it('shows no satisfaction badge row', async () => {
    mocks.profile = { ratingBadge: 'TOP' };
    setSeries(everyDay);
    await render('l', 'figures');
    expect(text()).not.toContain('Zufriedenheit');
  });
});

describe.each<WidgetSize>(['s', 'm', 'l'])('Reputation bars look at %s', (size) => {
  it('sums the new ones per period in the legend', async () => {
    setSeries(everyDay);
    await render(size, 'bars');
    expect(host.querySelectorAll('rect').length).toBeGreaterThan(0);
    expect(text()).toContain('neue Bewertungen');
    expect(text()).toContain('+8');
    expect(text()).toContain('neue Follower');
    expect(text()).toContain('+3');
  });
});

describe('Reputation loading and empty states', () => {
  it('shows no sample while the view loads: the card holds its space and shows a spinner', async () => {
    mocks.loading = true;
    await render('m');
    expect(text()).not.toContain('Beispiel');
    expect(text()).not.toContain('Noch kein Verlauf');
    expect(host.querySelector('[role="status"]')).not.toBeNull();
  });

  it('shows no sample with data', async () => {
    setSeries(everyDay);
    await render('m');
    expect(text()).not.toContain('Beispiel');
  });

  it.each(['chart', 'bars'] as const)('asks for a second day before the %s look draws a trend', async (look) => {
    setSeries([day('2026-12-16', 7, 2)]);
    await render('m', look);
    expect(text()).toContain('Noch kein Verlauf');
  });

  it('shows the empty state without any stored day', async () => {
    mocks.view = null;
    await render('m');
    expect(text()).toContain('Noch kein Verlauf');
    await render('m', 'figures');
    expect(text()).toContain('Noch kein Verlauf');
  });

  it('shows the sample under the empty state once the view answered with nothing', async () => {
    await render('s');
    expect(text()).toContain('Noch kein Verlauf');
    expect(text()).toContain('Beispiel');
  });
});
