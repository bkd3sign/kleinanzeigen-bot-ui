import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { WidgetSize } from '@/lib/dashboard/widget-types';
import type { AdListItem } from '@/types/ad';

// 14 recorded days ending today: 1 view a day in the older week, 2 in the newer one (+100 %).
const { daily, jobs } = vi.hoisted(() => {
  const days = Array.from({ length: 14 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (13 - i));
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { date, views: i < 7 ? 1 : 2 };
  });
  return { daily: days, jobs: { view: undefined as unknown } };
});
vi.mock('@/hooks/useData', () => ({
  useData: (name: string, view: string) => ({ data: name === 'ad-stats' && view === 'totals' ? daily : name === 'jobs' ? jobs.view : undefined }),
}));
vi.mock('@/hooks/useJobs', () => ({ JOBS_MAX: 100, useJobs: () => ({ data: { jobs: [] } }) }));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('@/components/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Sparkline: ({ label, area }: { label: string; area?: boolean }) => <svg role="img" aria-label={label} data-spark="" data-area={String(Boolean(area))} />,
}));

import { KpiRow } from '../KpiRow';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

// One ad of the account: without any ad the card draws its sample account instead
const OWN_AD = { id: 1, title: 'Eigene Anzeige', file: 'ads/eigene.yaml', active: true } as AdListItem;
const render = (size: WidgetSize, ads: AdListItem[] = [OWN_AD]) => act(async () => { root.render(<KpiRow ads={ads} plan={[]} size={size} />); });
const text = () => host.textContent ?? '';

describe('KpiRow without any ad', () => {
  it('draws the sample account, inert, under its message', async () => {
    await render('m', []);
    expect(text()).toContain('Noch keine Anzeigen');
    expect(text()).toContain('Beispiel');
    expect(host.querySelector('[data-size="m"]')?.closest('[aria-hidden="true"][inert]')).not.toBeNull();
  });

  it('shows no sample with ads', async () => {
    await render('m');
    expect(text()).not.toContain('Beispiel');
  });
});

describe('KpiRow size s', () => {
  it('kpis s keeps the hint line and the M value size', async () => {
    await render('s');
    for (const label of ['Jobs', 'Ablaufend', 'Preissenkung', 'Aufrufe']) expect(text()).toContain(label);
    for (const hint of ['laufen oder warten', 'bald erneuern', 'mit Auto-Senkung', 'gesamt']) expect(text()).toContain(hint);
    const small = [...host.querySelectorAll('[class*="valueLg"]')].length;
    await render('m');
    expect(small).toBe(4);
    expect(host.querySelectorAll('[class*="valueLg"]')).toHaveLength(small);
  });

  it('kpis s keeps the sparkline and the trend badge', async () => {
    await render('s');
    expect(host.querySelector('svg[aria-label^="Aufrufe"]')).not.toBeNull();
    expect(text()).toContain('+100 %');
  });

  it('kpis s puts the badge under the label, m and l keep it beside', async () => {
    await render('s');
    expect(host.querySelectorAll('[class*="headStacked"]').length).toBeGreaterThan(0);
    for (const size of ['m', 'l'] as const) {
      await render(size);
      expect(host.querySelectorAll('[class*="headStacked"]')).toHaveLength(0);
    }
  });

  it('kpis lay the trend line behind the text at every size', async () => {
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size);
      const spark = host.querySelector('svg[aria-label^="Aufrufe"]')!;
      expect(spark.parentElement?.className).toMatch(/sparkBack/);
    }
  });

  it('renders the four tiles as grid children', async () => {
    await render('s');
    expect(host.querySelectorAll('[data-size="s"] > *')).toHaveLength(4);
  });

  it('draws the jobs trend line from the last 7 days of the jobs view, and none without runs', async () => {
    jobs.view = { durations: [], start: '2026-11-17', perDay: [...Array(23).fill(9), 0, 0, 1, 0, 3, 0, 2] };
    await render('m');
    expect(host.querySelector('svg[aria-label^="Jobs pro Tag"]')).not.toBeNull();
    jobs.view = { durations: [], start: '2026-11-17', perDay: [...Array(23).fill(9), 0, 0, 0, 0, 0, 0, 0] };
    await render('m');
    expect(host.querySelector('svg[aria-label^="Jobs pro Tag"]')).toBeNull();
    jobs.view = undefined;
  });
});

describe('KpiRow size m', () => {
  it('shows hints, the trend badge and the trend line, without info tips', async () => {
    await render('m');
    expect(text()).toContain('gesamt');
    expect(text()).toContain('+100 %');
    expect(host.querySelectorAll('[data-spark]').length).toBeGreaterThan(0);
  });

  it('kpis use the area trend line at every size', async () => {
    for (const size of ['s', 'm', 'l'] as const) {
      await render(size);
      expect(host.querySelector('svg[aria-label^="Aufrufe"]')?.getAttribute('data-area')).toBe('true');
    }
  });
});

describe('KpiRow size l', () => {
  it('shows hints, the trend badge and a trend line spanning the tile, without info tips', async () => {
    await render('l');
    expect(text()).toContain('gesamt');
    expect(text()).toContain('laufen oder warten');
    expect(text()).toContain('+100 %');
    expect(host.querySelectorAll('[data-spark]').length).toBeGreaterThan(0);
  });
});
