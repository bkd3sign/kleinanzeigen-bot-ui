import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => (id: string | null | undefined) => id ?? '', unknownCategoryTitle: () => undefined }));

import { CategoryTreemap } from '../CategoryTreemap';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Category i is worth (count - i) * 100, so the order by value is cat01, cat02, ...
const adsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ad({ file: `ads/${i}.yaml`, category: `cat${String(i + 1).padStart(2, '0')}`, price: (count - i) * 100 }));

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  push.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

type Look = 'treemap' | 'bars';
const render = (count: number, size: 's' | 'm' | 'l', look?: Look) =>
  act(async () => { root.render(<CategoryTreemap ads={adsOf(count)} size={size} look={look} />); });
const tiles = () => [...host.querySelectorAll<HTMLButtonElement>('button[title]')].filter((b) => !b.closest('li'));
const rows = () => [...host.querySelectorAll('li')];
const sideRows = () => [...host.querySelectorAll('[data-side-row]')];
const clickMore = async () => {
  const more = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Weitere'))!;
  await act(async () => more.click());
};

describe('CategoryTreemap treemap look', () => {
  it('treemap s shows the lead tile, 2 side tiles and „Weitere“ with the total in the footer', async () => {
    await render(12, 's');
    expect(rows()).toHaveLength(0);
    expect(tiles()).toHaveLength(4);
    expect(tiles()[0].textContent).toContain('cat01');
    expect(tiles()[2].textContent).toContain('cat03');
    expect(tiles()[3].textContent).toContain('Weitere (9)');
    for (const tile of tiles()) expect(tile.textContent).toMatch(/€/);
    expect(host.querySelector('footer')?.textContent).toContain('Gesamt:');
  });

  it('treemap s puts the lead tile in one column and the side tiles one per row in the other', async () => {
    await render(12, 's');
    const [leadCol, sideCol] = [...host.querySelector('[data-treemap="s"]')!.children];
    expect(leadCol.querySelectorAll('button')).toHaveLength(1);
    expect(sideCol.querySelectorAll('button')).toHaveLength(3);
    expect(sideRows()).toHaveLength(3);
    expect(sideRows().every((r) => r.children.length === 1)).toBe(true);
  });

  it('treemap s: „Weitere“ opens the remaining categories', async () => {
    await render(12, 's');
    expect(host.textContent).not.toContain('cat04');
    await clickMore();
    expect(host.textContent).toContain('cat04');
    expect(host.textContent).toContain('cat12');
  });

  it('treemap s: a tile filters the ads list', async () => {
    await render(12, 's');
    await act(async () => tiles()[0].click());
    expect(push).toHaveBeenCalledWith('/ads?category=cat01');
  });

  it('treemap s: three categories besides the lead fit without „Weitere“', async () => {
    await render(4, 's');
    expect(tiles()).toHaveLength(4);
    expect(host.textContent).not.toContain('Weitere');
  });

  it('treemap m shows the lead tile and 4 side tiles in two columns, the last one summing the rest, without share', async () => {
    await render(12, 'm');
    expect(tiles()).toHaveLength(5);
    expect(rows()).toHaveLength(0);
    expect(tiles()[4].textContent).toContain('Weitere (8)');
    expect(sideRows()).toHaveLength(2);
    for (const tile of tiles()) expect(tile.textContent).not.toContain('%');
  });

  it('treemap l arranges up to 8 side tiles in a grid beside the lead tile', async () => {
    await render(12, 'l');
    expect(tiles()).toHaveLength(9);
    expect(tiles()[8].textContent).toContain('Weitere (4)');
    expect(sideRows().map((r) => r.children.length)).toEqual([4, 4]);
    const [leadCol, sideCol] = [...host.querySelector('[data-treemap="l"]')!.children];
    expect(leadCol.querySelectorAll('button')).toHaveLength(1);
    expect(sideCol.querySelectorAll('button')).toHaveLength(8);
  });

  it('treemap l: every tile shows value and share of the total in %', async () => {
    await render(12, 'l');
    for (const tile of tiles()) expect(tile.textContent).toMatch(/€\d+ · \d+ %/);
  });

  it('treemap l: 9 categories fit without a rest tile', async () => {
    await render(9, 'l');
    expect(tiles()).toHaveLength(9);
    expect(host.textContent).not.toContain('Weitere');
  });

  it('treemap is the default look', async () => {
    await render(5, 'm');
    expect(tiles()).toHaveLength(5);
  });
});

describe('CategoryTreemap bars look', () => {
  it('bars s shows the top 4 categories plus „Weitere“ and the total in the footer', async () => {
    await render(12, 's', 'bars');
    expect(tiles()).toHaveLength(0);
    const texts = rows().map((r) => r.textContent ?? '');
    expect(texts).toHaveLength(5);
    expect(texts[0]).toContain('cat01');
    expect(texts[3]).toContain('cat04');
    expect(texts[4]).toContain('Weitere');
    for (const text of texts) expect(text).not.toContain('%');
    expect(host.querySelector('footer')?.textContent).toContain('Gesamt:');
  });

  it('bars s: „Weitere“ opens the remaining categories', async () => {
    await render(12, 's', 'bars');
    expect(host.textContent).not.toContain('cat05');
    await clickMore();
    expect(host.textContent).toContain('cat05');
    expect(host.textContent).toContain('cat12');
  });

  it('bars: „Weitere“ shows the remaining categories as bar rows that filter the ads list', async () => {
    await render(12, 'm', 'bars');
    await clickMore();
    const rest = host.querySelector('li a[href="/ads?category=cat12"]');
    expect(rest).not.toBeNull();
    expect(rest?.textContent).toContain('cat12');
    expect([...host.querySelectorAll('button')].some((b) => b.textContent?.includes('cat12'))).toBe(false);
  });

  it('bars s: a category row filters the ads list', async () => {
    await render(12, 's', 'bars');
    expect(host.querySelector('li a')?.getAttribute('href')).toBe('/ads?category=cat01');
  });

  it('bars s: without rest categories there is no „Weitere“ row', async () => {
    await render(3, 's', 'bars');
    expect(rows()).toHaveLength(3);
    expect(host.textContent).not.toContain('Weitere');
  });

  it('bars: a single remaining category is listed directly, never as „Weitere (1)“', async () => {
    await render(5, 's', 'bars');
    expect(rows()).toHaveLength(5);
    expect(host.textContent).not.toContain('Weitere');
    await render(7, 'm', 'bars');
    expect(rows()).toHaveLength(7);
    expect(host.textContent).not.toContain('Weitere');
  });

  it('treemap m renders no class named „undefined“', async () => {
    await render(12, 'm');
    expect(host.querySelector('[data-treemap="m"]')?.className).not.toContain('undefined');
  });

  it('bars m shows 6 categories with share and „Weitere“', async () => {
    await render(12, 'm', 'bars');
    const texts = rows().map((r) => r.textContent ?? '');
    expect(texts).toHaveLength(7);
    expect(texts[5]).toContain('cat06');
    expect(texts[6]).toContain('Weitere (6)');
    for (const text of texts) expect(text).toMatch(/€ · \d+ %/);
    expect(tiles()).toHaveLength(0);
  });

  it('bars l shows up to 12 categories with share in two columns', async () => {
    await render(12, 'l', 'bars');
    const texts = rows().map((r) => r.textContent ?? '');
    expect(texts).toHaveLength(12);
    expect(texts[11]).toContain('cat12');
    for (const text of texts) expect(text).toMatch(/€ · \d+ %/);
    expect(host.querySelector('ul')?.getAttribute('data-columns')).toBe('2');
    expect(host.textContent).not.toContain('Weitere');
  });

  it('bars l keeps 11 categories and sums the rest into „Weitere“ when there are more than 12', async () => {
    await render(15, 'l', 'bars');
    const texts = rows().map((r) => r.textContent ?? '');
    expect(texts).toHaveLength(12);
    expect(texts[10]).toContain('cat11');
    expect(texts[11]).toContain('Weitere (4)');
  });

  it('bars m and l: a row filters the ads list and „Weitere“ opens the rest', async () => {
    await render(12, 'm', 'bars');
    expect(host.querySelector('li a')?.getAttribute('href')).toBe('/ads?category=cat01');
    await clickMore();
    expect(host.textContent).toContain('cat12');
  });
});
