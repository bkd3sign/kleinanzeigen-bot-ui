import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

const mocks = vi.hoisted(() => ({ stats: undefined as unknown }));
vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: mocks.stats }) }));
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
