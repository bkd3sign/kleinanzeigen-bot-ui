import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { StatsResponse } from '@/types/stats';
import type { AdListItem } from '@/types/ad';

const { hook } = vi.hoisted(() => ({ hook: { data: undefined as unknown, unread: undefined as number | undefined } }));
vi.mock('@/hooks/useData', () => ({
  useData: (name: string) => ({ data: name === 'ad-stats' ? hook.data : hook.unread === undefined ? undefined : { unread: hook.unread, conversations: 0, at: '2026-12-02T10:00:00.000Z' } }),
}));
vi.mock('@/hooks/useCountUp', () => ({ useCountUp: (n: number) => n }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
// The real tooltip measures itself for the viewport clamp, which jsdom cannot; the stand-in keeps its text.
vi.mock('@/components/ads/AdForm/InfoTip', () => ({ InfoTip: ({ text, label }: { text: string; label?: string }) => <span className="infoTip" data-text={text} data-label={label} /> }));

import { HeroSummary } from '../HeroSummary';
import { countedAds } from '@/lib/dashboard/counted-ads';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const entry = (state: string, watchlist = 0) => ({ state, views: 0, watchlist, replies: 0, expires_at: null, activated_at: null });
const ad = (overrides: Partial<AdListItem>): AdListItem => ({
  title: 't', active: true, type: 'OFFER', images: 1, repost_count: 0, price_reduction_count: 0, has_description: true,
  is_changed: false, is_orphaned: false, is_archived: false, file: 'f', ...overrides,
});
const ads = [
  ad({ file: 'a', title: 'a', id: 1, price: 100 }),
  ad({ file: 'b', title: 'b', id: 2, price: 50, auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 5 } }),
  ad({ file: 'c', title: 'c', id: 3, is_orphaned: true }),
  ad({ file: 'd', title: 'd' }),
];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  hook.unread = undefined;
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

// The cell is the parent of the label.
const cell = (label: string) => [...host.querySelectorAll('div')].find((el) => el.textContent === label)!.parentElement as HTMLElement;
const view = (list: AdListItem[]) => <HeroSummary ads={list} counted={countedAds(list, hook.data as StatsResponse | undefined)} size="m" />;
const render = () => act(async () => { root.render(view(ads)); });
const syncedAgo = (min: number) => ({
  last_updated: new Date(Date.now() - min * 60_000).toISOString(),
  syncing: false,
  sync_status: 'ok',
  ads: { '1': entry('active', 3), '2': entry('paused', 2), '3': entry('expired') },
}) satisfies StatsResponse;

// Text of the (i) tooltip of a cell: it sits beside the cell, in its wrapper.
const infoText = async (cellEl: HTMLElement) => cellEl.parentElement?.querySelector('.infoTip')?.getAttribute('data-text') ?? '';

describe('HeroSummary without any ad', () => {
  it('draws the sample while nothing is unread', async () => {
    await act(async () => { root.render(view([])); });
    expect(host.textContent).toContain('Beispiel');
    expect(host.querySelector('[aria-hidden="true"][inert]')).not.toBeNull();
    expect(host.querySelector('[aria-hidden="true"][inert] a[href]')).toBeNull();
  });

  it('keeps the real card when messages are unread: the count stays readable and linked', async () => {
    hook.unread = 4;
    await act(async () => { root.render(view([])); });
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.querySelector('[inert]')).toBeNull();
    expect(cell('Nachrichten').textContent).toContain('4');
    expect(host.querySelector('a[href="/messages"]')).not.toBeNull();
  });
});

describe('HeroSummary „Online“ cell', () => {
  it('counts what Kleinanzeigen lists as online and says where the number comes from', async () => {
    hook.data = syncedAgo(12);
    await render();
    const t = cell('Online');
    expect(t.textContent).toBe('2Online');
    expect(await infoText(t)).toBe('laut Kleinanzeigen, Stand: vor 12 Min');
    expect(t.getAttribute('href')).toBe('/ads?status=online');
  });

  it('keeps the (i) beside the link, never inside it, with a name of its own', async () => {
    hook.data = syncedAgo(12);
    await render();
    const link = cell('Online');
    expect(link.tagName).toBe('A');
    expect(host.querySelector('a[href] .infoTip')).toBeNull();
    const tip = link.parentElement!.querySelector('.infoTip');
    expect(tip?.getAttribute('data-label')).toBe('Hinweis zu Online');
    expect(host.querySelector('.infoTip[data-label="Hinweis zum Verkaufswert"]')).toBeNull();
  });

  it('ages the subline with the shared clock while the page stays open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    hook.data = syncedAgo(12);
    await render();
    expect(await infoText(cell('Online'))).toContain('Stand: vor 12 Min');
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(await infoText(cell('Online'))).toContain('Stand: vor 13 Min');
  });

  it('shows „–“ with a tooltip instead of the local id count without any sync', async () => {
    hook.data = { last_updated: null, syncing: false, sync_status: null, ads: {} } satisfies StatsResponse;
    await render();
    const t = cell('Online');
    expect(t.textContent).toBe('–Online');
    expect(t.querySelector('[class*="infoTip"]')).toBeNull();
    expect(t.getAttribute('title')).toBe('Noch kein Abgleich mit Kleinanzeigen');
    expect(t.getAttribute('href')).toBeNull();
  });
});

describe('HeroSummary figures', () => {
  it('sums the watchlist entries of the synced ads and counts the active price reductions', async () => {
    hook.data = syncedAgo(5);
    await render();
    expect(cell('Merkliste').textContent).toBe('5Merkliste');
    expect(cell('Preissenkung aktiv').textContent).toBe('1Preissenkung aktiv');
  });

  it('shows the unread messages, „–“ while unknown, and links to the inbox', async () => {
    hook.data = syncedAgo(5);
    await render();
    expect(cell('Nachrichten').textContent).toBe('–Nachrichten');
    hook.unread = 4;
    await act(async () => { root.render(view([...ads])); });
    expect(cell('Nachrichten').textContent).toBe('4Nachrichten');
    expect(cell('Nachrichten').getAttribute('href')).toBe('/messages');
  });

  it('names the number of ads that need attention instead of a health percentage', async () => {
    hook.data = syncedAgo(5);
    await render();
    expect(host.textContent).toContain('1 Hinweis');
    expect(host.textContent).not.toContain('%');
  });

  it('says everything is fine when no ad needs anything', async () => {
    hook.data = syncedAgo(5);
    await act(async () => { root.render(view([ads[0]])); });
    expect(host.textContent).toContain('Alles in Ordnung');
  });

  it('shows the sales value from the current prices, without a struck sum while nothing is reduced', async () => {
    hook.data = syncedAgo(5);
    await render();
    expect(host.querySelector('h3')!.textContent).toBe('150 €');
  });

  it('strikes through the sum of the listed prices beside the reduced value', async () => {
    hook.data = syncedAgo(5);
    const reduced = ad({ file: 'r', title: 'r', id: 9, price: 100, price_reduction_count: 2, auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 10, min_price: 10 } });
    await act(async () => { root.render(view([reduced, ads[0]])); });
    const parts = [...host.querySelector('h3')!.querySelectorAll(':scope > span > span')].map((el) => el.textContent);
    expect(parts).toEqual(['180 €', '200 €']);
  });

  it('counts only active and reserved ads and names the ones left out', async () => {
    hook.data = syncedAgo(5);
    await render();
    expect(host.textContent).toContain('Summe der aktuellen Preise von 2 aktiven oder reservierten Anzeigen.');
    expect(host.textContent).toContain('2 weitere Anzeigen nicht gezählt (1 Entwurf, 1 verwaist).');
  });
});
