import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { countedAds } from '@/lib/dashboard/counted-ads';
import { weekPlan } from '@/lib/dashboard/week-plan';
import { WIDGET_META } from '@/lib/dashboard/widget-meta';
import type { DashboardData } from '../types';

vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: undefined }) }));
vi.mock('@/hooks/useJobs', () => ({ JOBS_MAX: 100, useJobs: () => ({ data: undefined }) }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: null, catalog: null, loading: false }) }));
vi.mock('@/hooks/useMessages', () => ({
  useUnreadCount: () => ({ data: undefined }),
  useResponderStatus: () => ({ data: undefined }),
  useBuyerActivity: () => ({ data: undefined, isLoading: false, isError: false }),
  useKaProfile: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock('@/hooks/useSchedules', () => ({ useSchedules: () => ({ data: undefined }) }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => (id: string | null | undefined) => id ?? '', unknownCategoryTitle: () => undefined }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import { WIDGETS, getWidget } from '../registry';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = new Date(2026, 11, 9, 12);
const EMPTY: DashboardData = { ads: [], stats: undefined, counted: countedAds([]), plan: weekPlan([], undefined, NOW), adNames: {} };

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

describe('widget registry', () => {
  it('lists the same widgets as WIDGET_META with equal meta fields', () => {
    expect(WIDGETS.map(({ Component: _component, ...meta }) => meta)).toEqual(WIDGET_META);
  });

  it('finds a widget by id', () => {
    expect(getWidget('quota')?.title).toBe('Kontingent');
    expect(getWidget('gone')).toBeUndefined();
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const renderWidget = (Component: typeof WIDGETS[number]['Component'], size: string) => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Component data={EMPTY} size={size as 's' | 'm' | 'l'} />
      </QueryClientProvider>,
    );
  });

  for (const widget of WIDGET_META) {
    for (const size of widget.sizes) {
      it(`${widget.id} at ${size} renders a card without data`, async () => {
        const { Component } = getWidget(widget.id)!;
        await renderWidget(Component, size);
        expect(host.textContent?.trim()).not.toBe('');
      });
    }
  }

  it('price-projection without a projection shows its empty state', async () => {
    const { Component } = getWidget('price-projection')!;
    await renderWidget(Component, 'm');
    expect(host.textContent).toContain('Keine Preisprojektion');
  });

  it('quota without data shows a hint instead of nothing', async () => {
    const { Component } = getWidget('quota')!;
    await renderWidget(Component, 's');
    expect(host.textContent).toContain('Kontingent');
    expect(host.textContent).toContain('ersten Abgleich');
  });
});
