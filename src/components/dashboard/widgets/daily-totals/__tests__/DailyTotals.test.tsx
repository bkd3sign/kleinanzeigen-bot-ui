import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { addDays, formatDayMonth, formatWeekdayShort, localDate } from '@/lib/format-date';
import { dailySeries } from '@/lib/store/views/ad-stats';

const mocks = vi.hoisted(() => ({ series: undefined as unknown, loading: false, failed: false }));
vi.mock('@/hooks/useData', () => ({ useData: () => ({ data: mocks.series, isLoading: mocks.loading, isError: mocks.failed }) }));

import { DailyTotals } from '../DailyTotals';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = new Date('2026-12-16T10:00:00Z'); // 11:00 in Berlin, day 2026-12-16
const TODAY = '2026-12-16';

/** The view's answer for the 30 days up to today: one stored day per value, the last one today. */
const series = (views: number[]) => dailySeries(
  views.map((v, i) => ({ date: addDays(TODAY, i + 1 - views.length), views: v, watchlist: Math.round(v / 10), replies: Math.round(v / 20) })),
  30,
  NOW,
);

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  mocks.loading = false;
  mocks.failed = false;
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
    mocks.series = dailySeries([{ date: TODAY, views: 12, watchlist: 0, replies: 0 }], 30, NOW);
    await render('m');
    expect(host.textContent).toContain('Noch kein Verlauf');
  });

  it('shows the empty state for one stored day even when all three figures are above zero', async () => {
    mocks.series = dailySeries([{ date: TODAY, views: 12, watchlist: 3, replies: 1 }], 30, NOW);
    await render('m');
    expect(host.textContent).toContain('Noch kein Verlauf');
    // The chart that stands there is the sample: hidden from assistive tech and out of reach
    const drawn = [...host.querySelectorAll('svg')];
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((svg) => svg.closest('[aria-hidden="true"][inert]'))).toBe(true);
  });

  it('shows the sample once the view answered with nothing', async () => {
    mocks.series = undefined;
    await render('m');
    expect(host.textContent).toContain('Noch kein Verlauf');
    expect(host.textContent).toContain('Beispiel');
  });

  it('shows no sample while the view loads: the card only holds its space', async () => {
    mocks.series = undefined;
    mocks.loading = true;
    await render('m');
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.textContent).not.toContain('Noch kein Verlauf');
    expect(host.querySelector('[role="status"]')).not.toBeNull();
    expect(host.querySelector('[aria-hidden="true"]')?.className).toMatch(/hidden/);
  });

  it('shows the sample after a failed read, under a message that says so', async () => {
    mocks.series = undefined;
    mocks.failed = true;
    await render('m');
    expect(host.textContent).toContain('Beispiel');
    expect(host.textContent).toContain('Die Daten konnten gerade nicht gelesen werden.');
    expect(host.textContent).not.toContain('Noch kein Verlauf');
  });

  it('shows no sample with data', async () => {
    mocks.series = series([12, 20, 31]);
    await render('m');
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.querySelector('[aria-hidden="true"][inert]')).toBeNull();
  });

  it('draws the area chart with the three series and the window in the footer', async () => {
    mocks.series = series([12, 20, 31]);
    await render('m');
    expect(host.querySelector('svg')).not.toBeNull();
    expect(host.textContent).toContain('letzte 30 Tage');
    // The footer names the covered window with the same formatDayMonth it imports.
    const de = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return formatDayMonth(new Date(y, m - 1, d)); };
    expect(host.textContent).toContain(`${de(addDays(TODAY, -29))} – ${de(TODAY)}`);
  });

  it('stacks bars in the bars look instead of areas', async () => {
    mocks.series = series([12, 20, 31]);
    await render('m', true);
    expect(host.querySelectorAll('rect').length).toBeGreaterThan(0);
  });

  it('compacts the small size without the footer window', async () => {
    mocks.series = series([12, 20, 31]);
    await render('s');
    expect(host.textContent).not.toContain(' – ');
    expect(host.querySelector('svg')).not.toBeNull();
  });

  describe('tooltip of a day after a gap', () => {
    const row = (date: string, views: number) => ({ date, views, watchlist: 0, replies: 0 });
    /** Opens the tooltip of the last (29th) day of the window with the arrow keys. */
    const openLastDay = async () => {
      const svg = host.querySelector('svg')!;
      for (let i = 0; i < 29; i += 1) await act(async () => { svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
      return host.querySelector('[role="status"]')?.textContent ?? '';
    };

    it('names the days the growth of a gap was merged from', async () => {
      mocks.series = dailySeries([row('2026-12-09', 5), row('2026-12-10', 3), row(TODAY, 12)], 30, NOW);
      await render('m');
      const tip = await openLastDay();
      expect(tip).toContain(`${formatWeekdayShort(localDate('2026-12-11'))}–${formatWeekdayShort(localDate(TODAY))} zusammengefasst`);
    });

    it('says nothing on a day without a gap', async () => {
      mocks.series = dailySeries([row('2026-12-14', 5), row('2026-12-15', 3), row(TODAY, 12)], 30, NOW);
      await render('m');
      const tip = await openLastDay();
      expect(tip).toContain('Aufrufe');
      expect(tip).not.toContain('zusammengefasst');
    });
  });
});
