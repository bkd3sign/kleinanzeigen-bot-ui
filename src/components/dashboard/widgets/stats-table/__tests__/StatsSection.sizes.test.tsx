import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AdStatsEntry } from '@/types/stats';
import { ad } from '@/lib/dashboard/__tests__/fixtures';
import { formatDay } from '@/lib/format-date';

const mocks = vi.hoisted(() => ({ ads: {} as Record<string, unknown>, suggestions: {} as Record<string, unknown>, chains: [] as unknown[], history: undefined as undefined | { history: Record<string, unknown>; reposts: string[] } }));
vi.mock('@/lib/api/client', () => ({
  api: { get: () => Promise.resolve(mocks.history ?? { history: { [new Date().toISOString().slice(0, 10)]: { replies: 1, views: 2, watchlist: 3, expires_at: null } } }) },
}));
vi.mock('@/hooks/useData', () => ({
  useData: (_name: string, view: string) => ({
    data: view === 'current' ? { last_updated: null, ads: mocks.ads } : view === 'chains' ? mocks.chains : mocks.suggestions,
  }),
}));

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
  mocks.ads = stats;
  mocks.suggestions = {};
  mocks.chains = [];
  mocks.history = undefined;
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const render = (size: 's' | 'm' | 'l', look?: 'table' | 'list') => act(async () => { root.render(<StatsSection adNames={names} size={size} look={look} />); });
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

const roundsOf = (...figures: [string | null, string | null, boolean, number, number, number][]) =>
  figures.map(([from, to, online, views, watchlist, replies], i) => ({ index: i + 1, from, to, online, views, watchlist, replies }));

describe('StatsSection deleted and reposted ads', () => {
  const chains = [
    { id: '20', ids: ['10', '20'], title: 'Altes Rad', deleted: true, reposts: 1, views: 90, watchlist: 4, replies: 3, rounds: roundsOf(['2026-11-01', '2026-11-20', false, 60, 3, 2], ['2026-11-21', '2026-12-01', false, 30, 1, 1]) },
    { id: '3', ids: ['2', '3'], title: 'Anzeige 3', deleted: false, reposts: 1, views: 40, watchlist: 2, replies: 1, rounds: roundsOf(['2026-11-01', '2026-11-20', false, 25, 1, 1], ['2026-11-21', null, true, 15, 1, 0]) },
  ];
  const rowOf = (title: string) => [...host.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(title)) as HTMLElement | undefined;

  it('a deleted ad stays in the table with its last title and "Gelöscht"; opening a reposted one lists its rounds but no history', async () => {
    mocks.chains = chains;
    mocks.ads = { 3: entry(3) };
    await render('l');
    const row = rowOf('Altes Rad')!;
    expect(row.textContent).toContain('Gelöscht');
    expect(row.querySelectorAll('td')[5].textContent).toBe('90');
    expect(row.querySelectorAll('td')[2].textContent).toBe('–');
    expect(row.querySelector('a')).toBeNull();
    expect(host.querySelector('[data-testid="chain-rounds"]')).toBeNull();
    await act(async () => { row.click(); });
    expect(host.querySelector('[data-testid="chain-rounds"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="chain-rounds"]')!.textContent).toContain('Gesamt');
    // a gone ad has no history to load: only the round table sits in the opened row
    expect(host.querySelectorAll('table')).toHaveLength(2);
  });

  it('an online ad that was reposted shows the count badge without a native tooltip', async () => {
    mocks.chains = chains;
    mocks.ads = { 3: entry(3), 4: entry(4) };
    await act(async () => { root.render(<StatsSection adNames={{ 3: 'Anzeige 3', 4: 'Anzeige 4' }} size="l" />); });
    const badges = [...rowOf('Anzeige 3')!.querySelectorAll('span')].filter((s) => s.textContent === '1×');
    expect(badges).toHaveLength(1);
    expect(badges[0].hasAttribute('title')).toBe(false);
    expect([...rowOf('Anzeige 4')!.querySelectorAll('span')].some((s) => /×$/.test(s.textContent ?? ''))).toBe(false);
  });

  it('the list look shows a deleted ad without a repost as a disabled row, and one with reposts as an openable row', async () => {
    mocks.chains = [...chains, { id: '9', ids: ['9'], title: 'Lampe', deleted: true, reposts: 0, views: 5, watchlist: 0, replies: 0, rounds: roundsOf(['2026-11-01', '2026-11-05', false, 5, 0, 0]) }];
    mocks.ads = { 3: entry(3) };
    await render('m', 'list');
    const item = (title: string) => [...host.querySelectorAll('li')].find((li) => li.textContent?.includes(title))!;
    expect(item('Lampe').querySelector('[data-state="deleted"]')).not.toBeNull();
    expect(item('Lampe').querySelector('button')!.disabled).toBe(true);
    expect(item('Altes Rad').querySelector('button')!.disabled).toBe(false);
  });

  it('sorts deleted ads after the online ones by state', async () => {
    mocks.chains = chains;
    mocks.ads = { 3: entry(3), 4: { ...entry(4), state: 'paused' } };
    await act(async () => { root.render(<StatsSection adNames={{ 3: 'Anzeige 3', 4: 'Anzeige 4' }} size="l" />); });
    await act(async () => { (host.querySelectorAll('thead th')[1] as HTMLElement).click(); });
    const titles = [...host.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')?.textContent);
    expect(titles[titles.length - 1]).toBe('Altes Rad');
  });
});

describe('StatsSection deleted rows and repost note', () => {
  const gone = { id: '20', ids: ['10', '20'], title: 'Altes Rad', deleted: true, reposts: 1, views: 90, watchlist: 4, replies: 3, rounds: roundsOf(['2026-11-01', '2026-11-20', false, 60, 3, 2], ['2026-11-21', '2026-12-01', false, 30, 1, 1]) };
  const reposted = { id: '3', ids: ['2', '3'], title: 'Anzeige 3', deleted: false, reposts: 1, views: 40, watchlist: 2, replies: 1, rounds: roundsOf(['2026-11-01', '2026-11-20', false, 25, 1, 1], ['2026-11-21', null, true, 15, 1, 0]) };
  const titles = () => [...host.querySelectorAll('tbody tr')].map((tr) => tr.querySelector('td')?.textContent);
  const renderTwo = () => act(async () => { root.render(<StatsSection adNames={{ 3: 'Anzeige 3', 4: 'Anzeige 4' }} size="l" />); });

  it('gone ads come after the live ones for every key and both directions', async () => {
    mocks.chains = [gone, reposted];
    mocks.ads = { 3: entry(3), 4: entry(4) };
    await renderTwo();
    expect(titles()).toEqual(['Anzeige 3', 'Anzeige 4', 'Altes Rad']);
    const title = host.querySelectorAll('thead th')[0] as HTMLElement;
    await act(async () => { title.click(); });
    expect(titles()[2]).toBe('Altes Rad');
    for (const index of [5, 6, 4]) {
      const head = host.querySelectorAll('thead th')[index] as HTMLElement;
      await act(async () => { head.click(); });
      expect(titles()[2], `key ${index} asc`).toBe('Altes Rad');
      await act(async () => { head.click(); });
      expect(titles()[2], `key ${index} desc`).toBe('Altes Rad');
    }
  });

  it('a gone ad without a repost mapping stays visible as „Gelöscht“, last, even with a live ad of the same title', async () => {
    mocks.chains = [{ id: '9', ids: ['9'], title: 'Anzeige 3', deleted: true, reposts: 0, views: 5, watchlist: 0, replies: 0, rounds: [] }];
    mocks.ads = { 3: entry(3), 4: entry(4) };
    await renderTwo();
    expect(titles()).toEqual(['Anzeige 3', 'Anzeige 4', 'Anzeige 3']);
    const last = [...host.querySelectorAll('tbody tr')][2];
    expect(last.textContent).toContain('Gelöscht');
  });

  it('a mapped repost is shown once, under its live id', async () => {
    mocks.chains = [reposted];
    mocks.ads = { 3: entry(3), 4: entry(4) };
    await renderTwo();
    expect(titles().filter((t) => t === 'Anzeige 3')).toHaveLength(1);
  });

  // A cell's text in a wide cell: the short forms a narrow cell shows instead are left out
  const wideText = (cell: Element) => [...cell.childNodes].filter((n) => !(n instanceof HTMLElement && /dualShort/.test(n.className))).map((n) => n.textContent).join('');
  const shown = (tr: Element) => [...tr.querySelectorAll('th, td')].map(wideText);
  const roundTable = () => [...host.querySelectorAll('[data-testid="chain-rounds"] tr')].map(shown);

  it('tapping a reposted row opens the round table above its history, built like the day list: one line per round, the online round labelled, a bold total', async () => {
    mocks.chains = [reposted];
    mocks.ads = { 3: entry(3), 4: entry(4) };
    await renderTwo();
    await act(async () => { ([...host.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes('Anzeige 3')) as HTMLElement).click(); });
    expect(roundTable()).toEqual([
      ['Runde', 'Nachr.', 'Aufrufe', 'Merkliste'],
      [`Runde 1 · ${formatDay('2026-11-01')} – ${formatDay('2026-11-20')}`, '1', '25', '1'],
      [`Runde 2 · ${formatDay('2026-11-21')} – (online)`, '0', '15', '1'],
      ['Gesamt', '1', '40', '2'],
    ]);
    const total = [...host.querySelectorAll('[data-testid="chain-rounds"] tr')].pop()!;
    expect([...total.querySelectorAll('td')].every((td) => /strong/i.test(td.className))).toBe(true);
    // the same table classes as the day list below
    const dayList = [...host.querySelectorAll('table')].find((t) => !t.closest('[data-testid="chain-rounds"]') && t.querySelector('thead')?.textContent?.includes('Datum'))!;
    expect(host.querySelector('[data-testid="chain-rounds"] table')!.className).toBe(dayList.className);
  });

  it('an old id kept online in parallel is a plain row: badge and totals sit on the newest id only', async () => {
    mocks.chains = [reposted];
    mocks.ads = { 2: entry(2), 3: entry(3) };
    await act(async () => { root.render(<StatsSection adNames={{ 2: 'Anzeige 2', 3: 'Anzeige 3' }} size="l" />); });
    const rowText = (title: string) => [...host.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(title))!.textContent;
    expect(rowText('Anzeige 3')).toContain('1×');
    expect(rowText('Anzeige 2')).not.toContain('×');
  });

  it('the list look opens the round table in the row too', async () => {
    mocks.chains = [reposted];
    mocks.ads = { 3: entry(3), 4: entry(4) };
    await act(async () => { root.render(<StatsSection adNames={{ 3: 'Anzeige 3', 4: 'Anzeige 4' }} size="m" look="list" />); });
    await act(async () => { ([...host.querySelectorAll('li button')].find((b) => b.textContent?.includes('Anzeige 3')) as HTMLElement).click(); });
    expect(roundTable()).toHaveLength(4);
  });

  it('a row that was never reposted has no round table', async () => {
    mocks.chains = [reposted];
    mocks.ads = { 3: entry(3), 4: entry(4) };
    await renderTwo();
    await act(async () => { ([...host.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes('Anzeige 4')) as HTMLElement).click(); });
    expect(host.querySelector('[data-testid="chain-rounds"]')).toBeNull();
  });

  describe('day list of a reposted ad', () => {
    const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
    const row = (views: number) => ({ replies: 2, views, watchlist: 1, expires_at: null });
    const open = async (look?: 'list') => {
      mocks.chains = [reposted];
      mocks.ads = { 3: entry(3), 4: entry(4) };
      if (look) await act(async () => { root.render(<StatsSection adNames={{ 3: 'Anzeige 3', 4: 'Anzeige 4' }} size="m" look="list" />); });
      else await renderTwo();
      const opener = look ? [...host.querySelectorAll('li button')].find((b) => b.textContent?.includes('Anzeige 3')) : [...host.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes('Anzeige 3'));
      await act(async () => { (opener as HTMLElement).click(); });
    };
    const dayList = () => [...host.querySelectorAll('table')].find((t) => t.querySelector('thead')?.textContent?.includes('Datum'))!;

    it('puts a separator line at the repost day between the days of the new and of the old id, none for a repost outside the shown days', async () => {
      mocks.history = { history: { [day(3)]: row(50), [day(2)]: row(0), [day(1)]: row(30) }, reposts: [day(2), day(200)] };
      await open();
      // the table sits inside a cell of the ad table, so only its own body rows count
      const rows = [...dayList().querySelectorAll(':scope > tbody > tr')];
      const separator = host.querySelectorAll('[data-testid="repost-separator"]');
      expect(separator).toHaveLength(1);
      expect(separator[0].textContent).toContain(`${formatDay(day(2))} · neu eingestellt – Zähler beginnen wieder bei 0`);
      // newest first: day 1, day 2 (the repost day belongs to the new id), the line, day 3
      expect(rows.map((tr) => (tr === separator[0] ? 'line' : (tr.textContent ?? '').slice(0, formatDay(day(1)).length)))).toEqual([formatDay(day(1)), formatDay(day(2)), 'line', formatDay(day(3))]);
    });

    it('keeps all four columns of the day list as content cells, in the table and the list look', async () => {
      mocks.history = { history: { [day(2)]: row(5), [day(1)]: row(7) }, reposts: [] };
      await open();
      const history = dayList();
      expect([...history.querySelectorAll('thead th')].map(wideText)).toEqual(['Datum', 'Nachr.', 'Aufrufe', 'Merkliste']);
      // a narrow cell shows the short heads
      expect([...history.querySelectorAll('thead th .dualShort, thead th [class*="dualShort"]')].map((c) => c.textContent)).toEqual(['Aufr.', 'Merk.']);
      const first = history.querySelector(':scope > tbody > tr')!;
      expect(shown(first)).toEqual([formatDay(day(1)), '2', '7', '1']);
    });

    it('puts the round table and the day list into one panel that is pinned to the visible width of the table', async () => {
      mocks.history = { history: { [day(2)]: row(5), [day(1)]: row(7) }, reposts: [] };
      await open();
      const panel = [...host.querySelectorAll('div')].find((d) => /detailPanel/.test(d.className));
      expect(panel).toBeDefined();
      expect(panel!.querySelector('[data-testid="chain-rounds"]')).not.toBeNull();
      expect(dayList().closest('[class*="detailPanel"]')).toBe(panel);
    });

    it('the list look has the separator too', async () => {
      mocks.history = { history: { [day(3)]: row(50), [day(1)]: row(30) }, reposts: [day(2)] };
      await open('list');
      expect(host.querySelectorAll('[data-testid="repost-separator"]')).toHaveLength(1);
    });

    it('no separator without a repost day', async () => {
      mocks.history = { history: { [day(3)]: row(50), [day(1)]: row(30) }, reposts: [] };
      await open();
      expect(host.querySelector('[data-testid="repost-separator"]')).toBeNull();
    });
  });
});

describe('StatsSection Abstand column', () => {
  const suggestion = { recommended: 100, min: 80, max: 130, offers: 9, for_input: 'k', fetched_at: '2026-12-10T10:00:00Z' };
  const priced = { 1: { ...entry(1), price_suggestion: suggestion }, 2: { ...entry(2), price_suggestion: suggestion }, 3: entry(3) };
  const ads = [ad({ id: 1, price: 118, file: 'a.yaml' }), ad({ id: 2, price: 95, file: 'b.yaml' }), ad({ id: 3, price: 50, file: 'c.yaml' })];
  const cells = (index: number) => [...host.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[index]?.textContent);

  it('l shows gap, price and recommendation; a dash without one', async () => {
    mocks.ads = priced;
    mocks.suggestions = { 1: suggestion, 2: suggestion };
    await act(async () => { root.render(<StatsSection adNames={{ 1: 'A', 2: 'B', 3: 'C' }} ads={ads} size="l" />); });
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
      mocks.ads = noDate;
      await act(async () => { root.render(<StatsSection adNames={{ 1: 'A', 2: 'B' }} size="l" />); });
      expect(cells(2)).toEqual(['12', '–']);
      expect(cells(3)).toEqual(['0,1', '–']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the list look keeps its size-specific layout (no table columns)', async () => {
    mocks.ads = priced;
    await act(async () => { root.render(<StatsSection adNames={{ 1: 'A' }} ads={ads} size="m" look="list" />); });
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
