import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PlanDay } from '@/lib/dashboard/week-plan';
vi.mock('../WeekDayModal', () => ({
  PLAN_KIND_LABELS: { repub: { label: 'Neueinstellung', variant: 'info' }, price: { label: 'Preissenkung', variant: 'warning' }, expiry: { label: 'Endet', variant: 'danger' } },
  WeekDayModal: () => null,
}));

import { WeekPlan } from '../WeekPlan';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const emptyWeek: PlanDay[] = Array.from({ length: 7 }, (_, d) => ({ date: new Date(2026, 11, 9 + d), items: [] }));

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

describe('WeekPlan without events', () => {
  it('draws a sample week for an account without any ad', async () => {
    await act(async () => { root.render(<WeekPlan plan={emptyWeek} hasAds={false} size="m" />); });
    expect(host.textContent).toContain('Beispiel');
    expect(host.querySelector('[aria-hidden="true"][inert] [data-layout]')).not.toBeNull();
  });

  it('keeps the empty day boxes for an account with ads', async () => {
    await act(async () => { root.render(<WeekPlan plan={emptyWeek} hasAds size="m" />); });
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.querySelectorAll('[data-layout] > *')).toHaveLength(7);
    expect(host.querySelector('[inert]')).toBeNull();
  });

  it('keeps the scroll fade on the band after the card switches from sample to data', async () => {
    // The band is wider than its box: the fade hook marks the end that hides days
    const wide = (el: HTMLElement) => el.hasAttribute('data-layout');
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get() { return wide(this) ? 600 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return wide(this) ? 300 : 0; } });
    try {
      await act(async () => { root.render(<WeekPlan plan={emptyWeek} hasAds={false} size="s" />); });
      const before = host.querySelector('[data-layout]');
      await act(async () => { root.render(<WeekPlan plan={emptyWeek} hasAds size="s" />); });
      const after = host.querySelector('[data-layout]');
      expect(after).not.toBe(before);
      expect(after!.getAttribute('data-fade')).toBe('end');
    } finally {
      delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
  });
});
