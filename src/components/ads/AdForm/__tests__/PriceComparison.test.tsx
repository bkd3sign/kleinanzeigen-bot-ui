import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import phone from '@/lib/ka/__tests__/fixtures/price-phone.json';
import { comparisonOf } from '@/lib/ka/__tests__/fixtures/price-fixtures';
import type { PriceComparisonState } from '@/hooks/usePriceComparison';
import { PriceComparison } from '../PriceComparison';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const comparison = comparisonOf(phone.answer);
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

async function show(state: PriceComparisonState, onApply = vi.fn()) {
  await act(async () => { root.render(<PriceComparison state={state} categoryLabel="Smartphones" onApply={onApply} />); });
  return onApply;
}
const done: PriceComparisonState = { kind: 'done', result: { status: 'ok', comparison } };
const toggle = () => host.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

describe('PriceComparison', () => {
  it('is collapsed by default; the header names the section and the offer count', async () => {
    await show(done);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggle().textContent).toContain('Preisvergleich bei Kleinanzeigen');
    expect(toggle().textContent).toContain('10 Angebote · Smartphones');
    expect(toggle().disabled).toBe(false);
  });

  it('opens the box with tabs, marker and take-over button', async () => {
    await show(done);
    await click(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(host.textContent).toContain('287 € (Empfohlener Preis)');
    expect(host.textContent).toContain('Typische Angebote');
    expect([...host.querySelectorAll('[role=tab]')].map((t) => t.textContent)).toEqual(['Alle', 'Günstig', 'Typisch', 'Hoch']);
  });

  it('a tab shows the range line of its offers', async () => {
    await show(done);
    await click(toggle());
    await click([...host.querySelectorAll('[role=tab]')].find((t) => t.textContent === 'Hoch')!);
    expect(host.textContent).toContain('Angebote mit hohem Preis');
  });

  it('take-over button hands over the comparison', async () => {
    const onApply = await show(done);
    await click(toggle());
    const apply = [...host.querySelectorAll('button')].find((b) => b.textContent === '287 € übernehmen')!;
    await click(apply);
    expect(onApply).toHaveBeenCalledWith(comparison);
  });

  it('shows nothing while loading and for every failure or empty answer', async () => {
    const hidden: PriceComparisonState[] = [
      { kind: 'idle' },
      { kind: 'loading' },
      ...(['no-session', 'expired', 'blocked', 'unreachable', 'format-changed', 'no-data', 'not-asked'] as const)
        .map((status) => ({ kind: 'done', result: { status } }) as PriceComparisonState),
    ];
    for (const state of hidden) {
      await show(state);
      expect(host.innerHTML, JSON.stringify(state)).toBe('');
    }
  });

  it('appears once the data is there and starts collapsed', async () => {
    await show({ kind: 'loading' });
    expect(host.innerHTML).toBe('');
    await show(done);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('the folded body cannot be reached by keyboard (inert), the open one can', async () => {
    await show(done);
    const body = () => document.getElementById(toggle().getAttribute('aria-controls')!)!;
    expect(body().hasAttribute('inert')).toBe(true);
    await click(toggle());
    expect(body().hasAttribute('inert')).toBe(false);
  });

  it('tabs are small chips in a tablist, the active one is marked', async () => {
    await show(done);
    await click(toggle());
    const tabs = [...host.querySelectorAll('[role=tab]')];
    expect(tabs.every((t) => t.tagName === 'BUTTON')).toBe(true);
    expect(tabs.filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.textContent)).toEqual(['Alle']);
    expect(tabs[0].parentElement?.getAttribute('role')).toBe('tablist');
  });
});

describe('PriceComparison with a stored recommendation', () => {
  const stored = { recommended: 120, min: 90, max: 150, offers: 14, for_input: 'k', fetched_at: new Date(Date.now() - 2 * 24 * 3600_000).toISOString() };
  const showStored = async (state: PriceComparisonState, onApply = vi.fn()) => {
    await act(async () => { root.render(<PriceComparison state={state} categoryLabel="Smartphones" stored={stored} onApply={onApply} />); });
    return onApply;
  };

  it('shows the stored value with its age while the live answer is not in', async () => {
    await showStored({ kind: 'loading' });
    expect(host.textContent).toContain('14 Angebote');
    expect(host.textContent).toContain('90 € – 150 €');
    expect(host.textContent).toContain('120 € übernehmen');
    expect(host.textContent).toContain('Stand: vor 2 Tagen');
  });

  it('keeps showing it when the live request fails', async () => {
    await showStored({ kind: 'done', result: { status: 'blocked' } });
    expect(host.textContent).toContain('120 € übernehmen');
  });

  it('hands the stored price over on take-over', async () => {
    const onApply = await showStored({ kind: 'idle' });
    await click([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('übernehmen'))!);
    expect(onApply).toHaveBeenCalledWith({ recommendedPrice: 120 });
  });

  it('gives way to the live comparison once it has data', async () => {
    await showStored(done);
    expect(host.textContent).not.toContain('Stand: vor');
    expect(host.textContent).toContain('Preisvergleich bei Kleinanzeigen');
  });
});
