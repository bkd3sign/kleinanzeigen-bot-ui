import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

const mocks = vi.hoisted(() => ({ stats: undefined as unknown }));
vi.mock('@/hooks/useData', () => ({ useData: () => ({ data: mocks.stats }) }));
vi.mock('next/link', () => ({ default: ({ href, title, children }: { href: string; title?: string; children: React.ReactNode }) => <a href={href} title={title}>{children}</a> }));

import { PriceSuggestionWidget } from '../PriceSuggestionWidget';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Prices 100 + 10·i against a recommendation of 100: gaps 0, 10, 20 … 70 %
const ads = Array.from({ length: 8 }, (_, i) => ad({ file: `ads/${i}.yaml`, id: i + 1, title: `Anzeige ${i + 1}`, price: 100 + i * 10, price_type: 'FIXED' }));
const section = (fetched_at: string) => ({ recommended: 100, min: 80, max: 130, offers: 9, for_input: 'k', fetched_at });
// The stored recommendation per ad id (the `price-suggestions/latest` view); one is older than the rest.
const suggestions = (fetched: string | null) => (
  fetched ? Object.fromEntries(ads.map((a, i) => [String(a.id), section(i === 3 ? '2026-12-01T10:00:00Z' : fetched)])) : {}
);

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  mocks.stats = suggestions(new Date().toISOString());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = (size: 's' | 'm' | 'l') => act(async () => { root.render(<PriceSuggestionWidget ads={ads} size={size} />); });
const rows = () => [...host.querySelectorAll('li')];

describe('PriceSuggestionWidget', () => {
  it('names how many ads lie 10 % or more above, in the description (gaps 10…70 % → 7)', async () => {
    await render('m');
    expect(host.textContent).toContain('7 Anzeigen liegen mehr als 10 % darüber');
  });

  it('s: the 3 ads furthest above the suggestion, biggest gap first', async () => {
    await render('s');
    expect(rows()).toHaveLength(3);
    expect(rows()[0].textContent).toContain('Anzeige 8');
    expect(rows()[0].textContent).toContain('+70 % (100 €)');
    expect(host.textContent).not.toContain('typisch');
  });

  it('m: five folded rows, two-column list in wide cells, prices and range only in the tooltip', async () => {
    await render('m');
    expect(rows()).toHaveLength(5);
    expect(host.querySelector('ul')?.getAttribute('data-columns')).toBe('2');
    expect(host.textContent).not.toContain('Kleinanzeigen empfiehlt');
    expect(rows()[0].querySelector('a')?.getAttribute('title')).toContain('170 € · Kleinanzeigen empfiehlt 100 € (typisch 80 € – 130 €)');
  });

  it('l: every ad with price, suggestion and the typical range', async () => {
    await render('l');
    expect(rows()).toHaveLength(8);
    expect(rows()[7].textContent).toContain('0 %');
    expect(rows()[0].textContent).toContain('170 € · Kleinanzeigen empfiehlt 100 € · typisch 80 € – 130 €');
  });

  it('colours the bars by gap: red from +10 %, yellow above +5 %, green otherwise', async () => {
    await render('l');
    const fills = rows().map((r) => r.querySelector('[class*="fill"]')?.className ?? '');
    expect(fills[0]).toContain('red');
    expect(fills[7]).toContain('green');
  });

  it('colours a gap between +5 % and +10 % yellow', async () => {
    const one = [ad({ file: 'ads/y.yaml', id: 99, title: 'Knapp darüber', price: 107, price_type: 'FIXED' })];
    mocks.stats = { 99: section(new Date().toISOString()) };
    await act(async () => { root.render(<PriceSuggestionWidget ads={one} size="m" />); });
    expect(rows()[0].textContent).toContain('+7 % (100 €)');
    expect(rows()[0].querySelector('[class*="fill"]')?.className).toContain('yellow');
  });

  it('shows the age of the oldest recommendation as the footer', async () => {
    await render('m');
    expect(host.textContent).toMatch(/Stand: vor \d+ Tagen/);
  });

  it('says so without any stored recommendation', async () => {
    mocks.stats = suggestions(null);
    await render('m');
    expect(host.textContent).toContain('Noch kein Vergleich – kommt mit dem nächsten Abgleich');
    // The rows that stand there are the sample: out of reach and hidden from assistive tech
    expect(host.textContent).toContain('Beispiel');
    expect(rows().length).toBeGreaterThan(0);
    expect(rows().every((li) => li.closest('[aria-hidden="true"][inert]'))).toBe(true);
  });
});
