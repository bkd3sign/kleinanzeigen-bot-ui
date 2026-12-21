import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';
import { adEditHref } from '@/lib/ads/links';

const mocks = vi.hoisted(() => ({ stats: undefined as unknown, chains: [] as unknown[] }));
vi.mock('@/hooks/useData', () => ({ useData: (_name: string, view: string) => ({ data: view === 'chains' ? mocks.chains : mocks.stats }) }));
vi.mock('next/link', () => ({ default: ({ href, title, children }: { href: string; title?: string; children: React.ReactNode }) => <a href={href} title={title}>{children}</a> }));

import { TopAds } from '../TopAds';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ads = Array.from({ length: 14 }, (_, i) => ad({ file: `ads/${i}.yaml`, id: i + 1, title: `Anzeige ${i + 1}` }));
mocks.stats = {
  last_updated: '2026-12-09T10:00:00Z',
  ads: Object.fromEntries(ads.map((a, i) => [String(a.id), { state: 'active', views: (14 - i) * 10, watchlist: 3, replies: i === 0 ? 1 : 2, expires_at: null, activated_at: null }])),
};

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  mocks.chains = [];
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = (size: 's' | 'm' | 'l') => act(async () => { root.render(<TopAds ads={ads} size={size} />); });
const rows = () => [...host.querySelectorAll('li')];

describe('TopAds deleted ads', () => {
  const gone = (o: Record<string, unknown> = {}) => ({ id: '90', ids: ['90'], title: 'Altes Rad', deleted: true, reposts: 0, views: 500, watchlist: 7, replies: 1, rounds: [], ...o });

  it('lists a deleted ad by its chain: last title, „Gelöscht“, muted, no link, ranked by its chain views', async () => {
    mocks.chains = [gone()];
    await render('m');
    const first = rows()[0];
    expect(first.textContent).toContain('Altes Rad');
    expect(first.textContent).toContain('Gelöscht');
    expect(first.textContent).toContain('500 Aufrufe');
    expect(first.textContent).toContain('7× gemerkt · 1 Anfrage');
    expect(first.querySelector('a')).toBeNull();
    expect(rows()[1].querySelector('a')).not.toBeNull();
  });

  it('matches by id, never by title: a live ad of the same title stays a live link, and the local file of a deleted id does not show twice', async () => {
    // id 3 belongs to the local file ads/2.yaml („Anzeige 3“); the deleted chain carries the title of the live „Anzeige 1“
    mocks.chains = [gone({ title: 'Anzeige 1', ids: ['3'], id: '3', views: 135 })];
    await render('l');
    const hrefs = rows().map((r) => r.querySelector('a')?.getAttribute('href'));
    expect(hrefs).not.toContain(adEditHref('ads/2.yaml'));
    expect(hrefs).toContain(adEditHref('ads/0.yaml'));
    expect(rows().filter((r) => r.textContent?.includes('Gelöscht'))).toHaveLength(1);
    expect(rows().filter((r) => [...r.querySelectorAll('span')].some((s) => s.textContent === 'Anzeige 1'))).toHaveLength(2);
  });

  it('skips a deleted chain without views', async () => {
    mocks.chains = [gone({ views: 0 })];
    await render('l');
    expect(host.textContent).not.toContain('Gelöscht');
  });
});

describe('TopAds sizes', () => {
  it('s: shows the top 3 with title and views only', async () => {
    await render('s');
    expect(rows()).toHaveLength(3);
    expect(rows()[0].textContent).toContain('140 Aufrufe');
    expect(host.textContent).not.toContain('Merkliste');
    expect(host.textContent).not.toContain('Anfrage');
  });

  it('m: shows 5 folded rows with title and views, watchlist and requests only in the tooltip', async () => {
    await render('m');
    expect(rows()).toHaveLength(5);
    expect(rows()[0].textContent).toContain('140 Aufrufe');
    expect(host.textContent).not.toContain('Merkliste');
    expect(rows()[0].querySelector('a')?.getAttribute('title')).toContain('3× gemerkt · 1 Anfrage');
  });

  it('l: shows the top 10 in two columns with title and views', async () => {
    await render('l');
    expect(rows()).toHaveLength(10);
    expect(host.querySelector('ul')?.getAttribute('data-columns')).toBe('2');
    for (const row of rows()) expect(row.textContent).toContain('Aufrufe');
    expect(host.textContent).not.toContain('Merkliste');
    expect(host.textContent).not.toContain('Alle');
  });
});
