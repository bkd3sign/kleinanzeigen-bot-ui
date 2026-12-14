import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => (id: string | null | undefined) => id ?? '', unknownCategoryTitle: () => undefined }));

import { CategoryBars } from '../CategoryBars';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 7 categories: cat1 has 4 ads (100 € each), cat2 has 2 ads (50 € each), cat3..cat7 one ad (10 €) each: 11 ads
const ads = [
  ...Array.from({ length: 4 }, (_, i) => ad({ file: `a${i}`, category: 'cat1', price: 100 })),
  ...Array.from({ length: 2 }, (_, i) => ad({ file: `b${i}`, category: 'cat2', price: 50 })),
  ...['cat3', 'cat4', 'cat5', 'cat6', 'cat7'].map((c) => ad({ file: c, category: c, price: 10 })),
];
const manyCategories = Array.from({ length: 14 }, (_, i) => ad({ file: `m${i}`, category: `c${String(i).padStart(2, '0')}`, price: 10 }));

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

const render = (size: 's' | 'm' | 'l', list = ads) => act(async () => { root.render(<CategoryBars ads={list} size={size} />); });
const rows = () => [...host.querySelectorAll('li')];

describe('CategoryBars sizes', () => {
  it('s: shows the top 3 categories with the count only', async () => {
    await render('s');
    expect(rows()).toHaveLength(3);
    expect(rows()[0].textContent).toContain('4');
    expect(host.textContent).not.toContain('%');
  });

  it('m: shows 5 folded rows with the share of all ads in %', async () => {
    await render('m');
    expect(rows()).toHaveLength(5);
    expect(rows()[0].textContent).toContain('36,4 %');
    expect(rows()[1].textContent).toContain('18,2 %');
    expect(rows()[4].textContent).toContain('9,1 %');
  });

  it('l: shows all categories in two columns with count, share and value', async () => {
    await render('l');
    expect(rows()).toHaveLength(7);
    expect(host.querySelector('ul')?.getAttribute('data-columns')).toBe('2');
    expect(rows()[0].textContent).toContain('4');
    expect(rows()[0].textContent).toContain('36,4 %');
    expect(rows()[0].textContent).toContain('400 €');
    expect(rows()[1].textContent).toContain('100 €');
    expect(host.textContent).not.toContain('Alle');
  });

  it('l: lists 12 rows; with more categories the 12th row sums the rest as „Weitere (n)“', async () => {
    await render('l', manyCategories);
    expect(rows()).toHaveLength(12);
    expect(rows()[10].textContent).toContain('c10');
    expect(rows()[11].textContent).toContain('Weitere (3)');
    expect(rows()[11].textContent).toContain('3 · ');
    expect(rows()[11].querySelector('a')).toBeNull();
  });

  it('l: exactly 12 categories need no „Weitere“ row', async () => {
    await render('l', manyCategories.slice(0, 12));
    expect(rows()).toHaveLength(12);
    expect(host.textContent).not.toContain('Weitere');
  });
});
