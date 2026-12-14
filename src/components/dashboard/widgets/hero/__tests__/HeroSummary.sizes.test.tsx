import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { WidgetSize } from '@/lib/dashboard/widget-types';
import type { AdListItem } from '@/types/ad';

vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: undefined }) }));
vi.mock('@/hooks/useCountUp', () => ({ useCountUp: (n: number) => n }));
vi.mock('@/hooks/useMessages', () => ({ useUnreadCount: () => ({ data: { numUnreadMessages: 3 } }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@/components/ads/AdForm/InfoTip', () => ({ InfoTip: ({ text, label }: { text: string; label?: string }) => <span className="infoTip" data-text={text} data-label={label} /> }));

import { HeroSummary } from '../HeroSummary';
import { countedAds } from '@/lib/dashboard/counted-ads';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const reduced = ad({ file: 'r', title: 'r', id: 9, price: 100, price_reduction_count: 2, auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 10, min_price: 10 } });
// Counted: value 80 + 100 = 180, listed 100 + 100 = 200; one draft stays out.
const ads = [reduced, ad({ file: 'a', title: 'a', id: 1, price: 100 }), ad({ file: 'd', title: 'd' })];
const plain = [ad({ file: 'a', title: 'a', id: 1, price: 100 })];

const DESCRIPTION = 'Summe der aktuellen Preise von 2 aktiven oder reservierten Anzeigen.';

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

const render = (size: WidgetSize, list: AdListItem[] = ads) => act(async () => { root.render(<HeroSummary ads={list} counted={countedAds(list, undefined)} size={size} />); });
const labels = () => ['Online', 'Merkliste', 'Nachrichten', 'Preissenkung aktiv'].filter((l) => [...host.querySelectorAll('div')].some((el) => el.textContent === l));
const tipTexts = () => [...host.querySelectorAll('.infoTip')].map((el) => el.getAttribute('data-text') ?? '');
const text = () => host.textContent ?? '';

describe('HeroSummary size s', () => {
  it('shows the value alone and the listed price as its own line under it, with the hint badge', async () => {
    await render('s');
    expect(host.querySelector('h3')!.textContent).toBe('180 €');
    expect(text()).toContain('statt 200 € vor Senkungen');
    expect(text()).toMatch(/Hinweis|Alles in Ordnung/);
  });

  it('leaves the listed price line out when no price was reduced', async () => {
    await render('s', plain);
    expect(text()).not.toContain('vor Senkungen');
  });

  it('shows only Online and Nachrichten', async () => {
    await render('s');
    expect(labels()).toEqual(['Online', 'Nachrichten']);
    expect([...host.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/messages')).toBe(true);
  });

  it('shows the description and the uncounted note as a visible line', async () => {
    await render('s');
    expect(text()).toContain(DESCRIPTION);
    expect(text()).toContain('1 weitere Anzeige nicht gezählt (1 Entwurf).');
    expect(tipTexts().some((t) => t.includes(DESCRIPTION))).toBe(false);
  });

  it('has no extra price lines', async () => {
    await render('s');
    expect(text()).not.toContain('Listenpreis vor Senkungen');
    expect(text()).not.toContain('Ø Preis je Anzeige');
  });
});

describe('HeroSummary size m', () => {
  it('shows the description and all four figures, no extra price lines', async () => {
    await render('m');
    expect(text()).toContain(DESCRIPTION);
    expect(labels()).toEqual(['Online', 'Merkliste', 'Nachrichten', 'Preissenkung aktiv']);
    expect(text()).not.toContain('Listenpreis vor Senkungen');
    expect(text()).not.toContain('Ø Preis je Anzeige');
  });
});

describe('HeroSummary size l', () => {
  it('shows the description, the note, the four figures and both extra price lines', async () => {
    await render('l');
    expect(text()).toContain(DESCRIPTION);
    expect(text()).toContain('1 weitere Anzeige nicht gezählt (1 Entwurf).');
    expect(labels()).toEqual(['Online', 'Merkliste', 'Nachrichten', 'Preissenkung aktiv']);
    expect(text()).toContain('Listenpreis vor Senkungen: 200 €');
    expect(text()).toContain('Ø Preis je Anzeige: 90 €');
  });

  it('shows the listed price once: as its own line, not struck through beside the value', async () => {
    await render('l');
    expect(host.querySelector('h3')!.textContent).toBe('180 €');
  });

  it('leaves out the listed-price line while nothing is reduced', async () => {
    await render('l', plain);
    expect(text()).not.toContain('Listenpreis vor Senkungen');
    expect(text()).toContain('Ø Preis je Anzeige: 100 €');
  });
});
