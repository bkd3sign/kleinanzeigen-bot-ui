import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PlanDay } from '@/lib/dashboard/week-plan';

vi.mock('../WeekDayModal', () => ({
  PLAN_KIND_LABELS: { repub: { label: 'Neueinstellung', variant: 'info' }, price: { label: 'Preissenkung', variant: 'warning' }, expiry: { label: 'Endet', variant: 'danger' } },
  WeekDayModal: ({ day }: { day: PlanDay | null }) => (day ? <div data-testid="dialog" /> : null),
}));

import { WeekPlan } from '../WeekPlan';
import { ad } from '@/lib/dashboard/__tests__/fixtures';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const start = new Date(2026, 11, 9);
const item = (n: number, kind: 'repub' | 'price' | 'expiry' = 'repub') => ({ ad: ad({ file: `ads/${n}.yaml`, title: `Anzeige ${n}` }), kind });
const plan: PlanDay[] = Array.from({ length: 7 }, (_, d) => ({
  date: new Date(start.getFullYear(), start.getMonth(), start.getDate() + d),
  items: d === 0 ? [item(1), item(2), item(3), item(4), item(1, 'price')] : d === 2 ? [item(5)] : [],
}));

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

const render = (size: 's' | 'm' | 'l') => act(async () => { root.render(<WeekPlan plan={plan} size={size} />); });
const band = () => host.querySelector('[data-layout]') as HTMLElement;
const dayCells = () => [...band().children];

describe('WeekPlan sizes', () => {
  it('s is one snapping row of 7 days without ad titles', async () => {
    await render('s');
    expect(band().dataset.layout).toBe('row-snap');
    expect(dayCells()).toHaveLength(7);
    expect(host.textContent).toContain('Neueinstellung');
    expect(host.textContent).not.toContain('Anzeige 1');
  });

  it('s fades the scroll edges that hide days', async () => {
    await render('s');
    expect(band().classList.contains('scrollFadeX')).toBe(true);
  });

  it('m shows the 7 days in one scrolling row with about four in view, chips only', async () => {
    await render('m');
    expect(band().dataset.layout).toBe('row-snap-4');
    expect(dayCells()).toHaveLength(7);
    expect(band().classList.contains('scrollFadeX')).toBe(true);
    expect(host.textContent).toContain('Neueinstellung');
    expect(host.textContent).not.toContain('Anzeige 1');
  });

  it('l shows all 7 days in one row with their chips and no ad titles', async () => {
    await render('l');
    expect(band().dataset.layout).toBe('grid-7');
    expect(dayCells()).toHaveLength(7);
    expect(host.textContent).toContain('Neueinstellung');
    expect(host.textContent).not.toContain('Anzeige 1');
    expect(host.textContent).not.toContain('weitere');
  });

  it('l keeps the dialog on click', async () => {
    await render('l');
    await act(async () => { (dayCells()[0] as HTMLElement).click(); });
    expect(document.querySelector('[data-testid="dialog"]')).not.toBeNull();
  });
});
