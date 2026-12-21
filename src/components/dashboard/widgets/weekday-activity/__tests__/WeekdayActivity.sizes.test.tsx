import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { WidgetSize } from '@/lib/dashboard/widget-types';

const mocks = vi.hoisted(() => ({ totals: undefined as unknown, loading: false }));
vi.mock('@/hooks/useData', () => ({ useData: () => ({ data: mocks.totals, isLoading: mocks.loading, isError: false }) }));

import { WeekdayActivity } from '../WeekdayActivity';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 2026-11-30 is a Monday: Monday 1234 views, Tuesday 20, Wednesday 4.
const daily = [
  { date: '2026-11-30', views: 1234, watchlist: 100, replies: 10 },
  { date: '2026-12-01', views: 20, watchlist: 50, replies: 2 },
  { date: '2026-12-02', views: 4, watchlist: 10, replies: 1 },
];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  mocks.totals = daily;
  mocks.loading = false;
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = (size: WidgetSize, look?: 'cells' | 'columns') => act(async () => { root.render(<WeekdayActivity size={size} look={look} />); });
const cells = () => [...host.querySelectorAll<HTMLElement>('[data-testid="weekday-cell"]')];
const averages = () => [...host.querySelectorAll('[data-testid="weekday-average"]')].map((el) => el.textContent);
const columns = () => [...host.querySelectorAll<HTMLElement>('[data-testid="weekday-column"]')];
const bars = () => [...host.querySelectorAll<HTMLElement>('[data-testid="weekday-bar"]')];
const picks = () => [...host.querySelectorAll<HTMLElement>('[data-testid="weekday-pick"]')];
const rows = () => [...host.querySelectorAll<HTMLElement>('[data-testid="weekday-row"]')];
const click = (el: HTMLElement) => act(async () => { el.click(); });
const caption = () => host.querySelector('[data-testid="weekday-caption"]')?.textContent ?? '';
/** Texts of the footer line, left to right. */
const footer = () => [...(host.querySelector('footer')?.children ?? [])].map((el) => el.textContent);

describe('WeekdayActivity cells (default look)', () => {
  it('cells s shows seven cells without values, the value in each tooltip, and „Bester Tag“ in the footer', async () => {
    await render('s');
    expect(cells()).toHaveLength(7);
    expect(cells().map((c) => c.textContent)).toEqual(['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']);
    expect(cells()[0].title).toContain('Montag');
    expect(cells()[0].title).toContain('Ø 1.234');
    expect(averages()).toHaveLength(0);
    expect(footer()).toEqual(['Bester Tag: Montag', 'Basis: letzte 3 Tage']);
  });

  it('cells s names the tapped day and its average on the left of the footer, a second tap brings back the best day', async () => {
    await render('s', 'cells');
    expect(host.querySelector('footer [data-testid="weekday-caption"]')).not.toBeNull();
    await click(cells()[1]);
    expect(caption()).toContain('Dienstag');
    expect(caption()).toContain('Ø 20');
    expect(footer()[1]).toBe('Basis: letzte 3 Tage');
    expect(cells()[1].getAttribute('aria-pressed')).toBe('true');
    await click(cells()[3]);
    expect(caption()).toContain('Donnerstag');
    expect(caption()).toContain('noch keine Daten');
    await click(cells()[3]);
    expect(caption()).toBe('Bester Tag: Montag');
  });

  it('cells m shows the cells, the average under each and marks the best day', async () => {
    await render('m');
    expect(host.querySelectorAll('li')).toHaveLength(7);
    const texts = averages();
    expect(texts).toHaveLength(7);
    expect(texts[0]).toBe('1.234');
    expect(texts[1]).toBe('20');
    expect(texts[3]).toBe('–');
    const best = host.querySelectorAll('[data-best="true"]');
    expect(best).toHaveLength(1);
    expect(best[0].closest('li')?.textContent).toContain('Mo');
    expect(footer()).toEqual(['Meiste Aufrufe: Montag', 'Basis: letzte 3 Tage']);
  });

  it('cells l shows three rows of seven cells, each row labelled and with its best day marked', async () => {
    await render('l', 'cells');
    expect(rows().map((r) => r.querySelector('[data-testid="weekday-row-label"]')?.textContent)).toEqual(['Ø Aufrufe', 'Ø Merkliste', 'Ø Anfragen']);
    for (const row of rows()) {
      expect(row.querySelectorAll('[data-level]')).toHaveLength(7);
      expect(row.querySelectorAll('[data-best="true"]')).toHaveLength(1);
      expect(row.querySelector('[data-best="true"]')?.closest('li')?.textContent).toContain('Mo');
    }
    const first = [...rows()[0].querySelectorAll('[data-testid="weekday-average"]')].map((el) => el.textContent);
    expect(first).toEqual(['1.234', '20', '4', '–', '–', '–', '–']);
    const second = [...rows()[1].querySelectorAll('[data-testid="weekday-average"]')].map((el) => el.textContent);
    expect(second.slice(0, 3)).toEqual(['100', '50', '10']);
    expect(host.textContent).toContain('Am meisten Aufrufe am Montag (Ø 1.234), am wenigsten am Mittwoch (Ø 4).');
  });
});

describe('WeekdayActivity columns look', () => {
  it('columns s shows seven columns of the average views, the value in the tooltip, and „Bester Tag“ in the footer', async () => {
    await render('s', 'columns');
    expect(columns()).toHaveLength(7);
    expect(bars()).toHaveLength(7);
    expect(picks()[0].title).toContain('Ø 1.234');
    expect(picks().map((p) => p.textContent)).toEqual(['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']);
    expect(bars().some((b) => b.textContent === '1.234')).toBe(false);
    expect(footer()).toEqual(['Bester Tag: Montag', 'Basis: letzte 3 Tage']);
    await click(picks()[1]);
    expect(caption()).toContain('Dienstag');
    expect(caption()).toContain('Ø 20');
    expect(picks()[1].getAttribute('aria-pressed')).toBe('true');
  });

  it('columns m labels each column with its value and marks the best day', async () => {
    await render('m', 'columns');
    expect(columns()).toHaveLength(7);
    expect(bars().map((b) => b.textContent)).toEqual(['1.234', '20', '4', '–', '–', '–', '–']);
    const best = host.querySelectorAll('[data-best="true"]');
    expect(best).toHaveLength(1);
    expect(best[0].closest('li')?.textContent).toContain('Mo');
    expect(host.textContent).toContain('Basis: letzte 3 Tage');
  });

  it('columns l shows per weekday a column of three bars and the sentence about the best and the weakest day', async () => {
    await render('l', 'columns');
    expect(columns()).toHaveLength(7);
    expect([...columns()[0].querySelectorAll<HTMLElement>('[data-testid="weekday-bar"]')].map((b) => b.title)).toEqual(['Ø Aufrufe 1.234', 'Ø Merkliste 100', 'Ø Anfragen 10']);
    expect(bars()).toHaveLength(21);
    expect(host.textContent).toContain('Am meisten Aufrufe am Montag (Ø 1.234), am wenigsten am Mittwoch (Ø 4).');
  });

  it('the fill of every bar sits alone in its own track, apart from the value above it', async () => {
    // jsdom measures no layout: this pins the structure that keeps the heights in the ratio of the values
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size, 'columns');
      for (const bar of bars()) {
        const fill = bar.querySelector<HTMLElement>('[class*="barFill"]');
        expect(fill).not.toBeNull();
        const track = fill!.parentElement!;
        expect(track.parentElement).toBe(bar);
        expect(track.children).toHaveLength(1);
        expect(track.textContent).toBe('');
      }
    }
  });
});

describe('WeekdayActivity shared states', () => {
  it('l names only the best day when a single weekday has data', async () => {
    mocks.totals = [daily[0]];
    for (const look of ['cells', 'columns'] as const) {
      await render('l', look);
      expect(host.textContent).toContain('Am meisten Aufrufe am Montag (Ø 1.234).');
      expect(host.textContent).not.toContain('am wenigsten');
    }
  });

  it('keeps the empty message and draws the sample in every size and look', async () => {
    mocks.totals = [];
    for (const look of ['cells', 'columns'] as const) {
      for (const size of ['s', 'm', 'l'] as const) {
        await render(size, look);
        expect(host.textContent).toContain('Noch kein Verlauf');
        expect(host.textContent).toContain('Beispiel');
        // Whatever is drawn stands in the inert sample
        const drawn = [...cells(), ...columns(), ...host.querySelectorAll('[data-testid="weekday-average"]')];
        expect(drawn.length).toBeGreaterThan(0);
        expect(drawn.every((el) => el.closest('[aria-hidden="true"][inert]'))).toBe(true);
      }
    }
  });

  it('shows no sample while the totals load', async () => {
    mocks.totals = undefined;
    mocks.loading = true;
    await render('m');
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.textContent).not.toContain('Noch kein Verlauf');
    expect(host.querySelector('[role="status"]')).not.toBeNull();
  });

  it('shows no sample with data', async () => {
    await render('m');
    expect(host.textContent).not.toContain('Beispiel');
  });
});
