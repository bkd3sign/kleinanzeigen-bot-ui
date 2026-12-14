import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { StatsResponse } from '@/types/stats';
import { formatDayMonth } from '@/lib/format-date';

const mocks = vi.hoisted(() => ({ stats: undefined as unknown }));
vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: mocks.stats }) }));

import { DailyTotals } from '../DailyTotals';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** The stats answer: one entry per day, `daysBack` before today (the series window always ends today). */
const stats = (daysBack: number, views: number[]): StatsResponse => ({
  syncing: false,
  sync_status: null,
  last_updated: null,
  ads: {},
  daily: views.map((v, i) => ({
    date: isoDaysAgo(daysBack - 1 - i),
    views: v, watchlist: Math.round(v / 10), replies: Math.round(v / 20),
  })),
});

/** ISO date of the day `n` days before today, in the local zone. */
const isoDaysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};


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

const render = (size: 's' | 'm' | 'l', bars?: boolean) =>
  act(async () => { root.render(<DailyTotals size={size} bars={bars} />); });

describe('DailyTotals', () => {
  it('shows the empty state until two days have data', async () => {
    // One day of pure views: a single data point is no trend (watchlist/replies rounded to 0).
    mocks.stats = {
      syncing: false, sync_status: null, last_updated: null, ads: {},
      daily: [{ date: isoDaysAgo(0), views: 12, watchlist: 0, replies: 0 }],
    };
    await render('m');
    expect(host.textContent).toContain('Noch kein Verlauf');
  });

  it('draws the area chart with the three series and the window in the footer', async () => {
    mocks.stats = stats(3, [12, 20, 31]);
    await render('m');
    expect(host.querySelector('svg')).not.toBeNull();
    expect(host.textContent).toContain('letzte 30 Tage');
    // The footer names the covered window with the same formatDayMonth it imports.
    const [start, end] = [isoDaysAgo(29), isoDaysAgo(0)];
    const de = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return formatDayMonth(new Date(y, m - 1, d)); };
    expect(host.textContent).toContain(`${de(start)} – ${de(end)}`);
  });

  it('stacks bars in the bars look instead of areas', async () => {
    mocks.stats = stats(3, [12, 20, 31]);
    await render('m', true);
    expect(host.querySelectorAll('rect').length).toBeGreaterThan(0);
  });

  it('compacts the small size without the footer window', async () => {
    mocks.stats = stats(3, [12, 20, 31]);
    await render('s');
    expect(host.textContent).not.toContain(' – ');
    expect(host.querySelector('svg')).not.toBeNull();
  });
});
