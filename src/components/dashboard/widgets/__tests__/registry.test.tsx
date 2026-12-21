import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { countedAds } from '@/lib/dashboard/counted-ads';
import { weekPlan } from '@/lib/dashboard/week-plan';
import { WIDGET_META } from '@/lib/dashboard/widget-meta';
import type { DashboardData } from '../types';

type Mode = 'loading' | 'error' | 'empty' | 'data';
const state = vi.hoisted(() => ({ mode: 'loading' as Mode }));
// What every stored view answers on an account with data: the sample account stands in for a real one.
const full = vi.hoisted(() => ({ views: {} as Record<string, unknown>, activity: undefined as unknown, profile: undefined as unknown, quota: undefined as unknown }));
// What every stored view answers on an account without any data yet.
const EMPTY_VIEWS: Record<string, unknown> = {
  'ad-stats/current': { last_updated: null, ads: {} },
  'ad-stats/totals': [],
  'ad-stats/daily': { start: '2026-11-17', views: [], watchlist: [], replies: [], totalViews: 0, totalWatchlist: 0, totalReplies: 0, recorded: [], mergedFrom: [] },
  'jobs/summary': { durations: [], perDay: [], start: '2026-11-17' },
  'messages-counts/current': null,
  'price-suggestions/latest': {},
  'quota/current': null,
};
vi.mock('@/hooks/useData', () => ({
  useData: (name: string, view: string) => ({
    data: state.mode === 'empty' ? EMPTY_VIEWS[`${name}/${view}`] : state.mode === 'data' ? full.views[`${name}/${view}`] : undefined,
    isLoading: state.mode === 'loading',
    isError: state.mode === 'error',
  }),
}));
vi.mock('@/hooks/useJobs', () => ({ JOBS_MAX: 100, useJobs: () => ({ data: undefined }) }));
vi.mock('@/hooks/useQuota', () => ({
  useQuota: () => ({ view: state.mode === 'data' ? full.quota : null, catalog: null, loading: false, queryLoading: state.mode === 'loading', queryError: state.mode === 'error' }),
}));
// What the messaging views answer on an account without any conversation yet
const EMPTY_ACTIVITY = { state: 'ok', receivedDates: [], total: 0, capped: false, fetchedAt: '2026-12-09T10:00:00Z' };
const EMPTY_PROFILE = { badges: [], fetchedAt: '2026-12-09T10:00:00Z' };
vi.mock('@/hooks/useMessages', () => ({
  useResponderStatus: () => ({ data: undefined }),
  useBuyerActivity: () => ({ data: state.mode === 'empty' ? EMPTY_ACTIVITY : state.mode === 'data' ? full.activity : undefined, isLoading: state.mode === 'loading', isError: state.mode === 'error' }),
  useKaProfile: () => ({ data: state.mode === 'empty' ? EMPTY_PROFILE : state.mode === 'data' ? full.profile : undefined, isLoading: state.mode === 'loading', isError: state.mode === 'error' }),
}));
vi.mock('@/hooks/useSchedules', () => ({ useSchedules: () => ({ data: undefined }) }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => (id: string | null | undefined) => id ?? '', unknownCategoryTitle: () => undefined }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import { WIDGETS, getWidget } from '../registry';
import { sampleAds } from '../sample/ads';
import { sampleQuota } from '../quota/sample';
import { sampleReputation } from '../reputation/sample';
import { sampleBuyerActivity } from '../buyer-activity/sample';
import { sampleKaProfile } from '../ka-profile/sample';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = new Date(2026, 11, 9, 12);
const EMPTY: DashboardData = { ads: [], stats: undefined, counted: countedAds([]), plan: weekPlan([], undefined, NOW), adNames: {} };

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  // The tables of the sample bodies measure themselves, which jsdom cannot
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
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
    expect(WIDGETS.map(({ Component: _component, sample: _sample, ...meta }) => meta)).toEqual(WIDGET_META);
  });

  it('gives every widget a sample entry with its message', () => {
    for (const widget of WIDGETS) {
      expect(widget.sample.text, widget.id).not.toBe('');
      expect(typeof widget.sample.data, widget.id).toBe('function');
      expect(typeof widget.sample.isEmpty, widget.id).toBe('function');
    }
    // Looks of one family share the family's entry
    expect(getWidget('price-projection-figures')!.sample).toBe(getWidget('price-projection')!.sample);
  });

  it('finds a widget by id', () => {
    expect(getWidget('quota')?.title).toBe('Kontingent');
    expect(getWidget('gone')).toBeUndefined();
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const renderWidget = (Component: typeof WIDGETS[number]['Component'], size: string, data: DashboardData = EMPTY) => act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <Component data={data} size={size as 's' | 'm' | 'l'} />
      </QueryClientProvider>,
    );
  });

  // Cards whose emptiness depends on a view that can still be loading: only a settled, successful, empty read shows the sample.
  // The others decide from the account's ads alone, which the board has loaded before it renders any card.
  const FROM_VIEWS = new Set([
    'age-interest', 'price-views', 'price-suggestion', 'conversion', 'top-ads', 'stats-table', 'stats-table-list',
    'daily-totals', 'daily-totals-bars', 'weekday-activity', 'weekday-activity-columns', 'job-durations', 'job-durations-table',
    'quota', 'quota-gauge', 'reputation', 'reputation-figures', 'reputation-bars', 'buyer-activity', 'ka-profile',
  ]);

  // A view that is still loading, failed, or answers with nothing must leave a readable card, never an empty cell or a crash.
  for (const mode of ['loading', 'error', 'empty'] as const) {
    for (const widget of WIDGET_META) {
      for (const size of widget.sizes) {
        it(`${widget.id} at ${size} renders a card while its views are ${mode}`, async () => {
          state.mode = mode;
          const { Component } = getWidget(widget.id)!;
          await renderWidget(Component, size);
          expect(host.textContent?.trim()).not.toBe('');
          const sampled = host.textContent?.includes('Beispiel') ?? false;
          // Loading never shows the sample; every settled read without data does, a failed one under a message that says so
          if (FROM_VIEWS.has(widget.id)) expect(sampled).toBe(mode === 'empty' || mode === 'error');
          else expect(sampled).toBe(true);
          // Whatever the card shows of the sample is inert and hidden from assistive tech, and its links point nowhere
          const hidden = [...host.querySelectorAll('[aria-hidden="true"][inert]')];
          if (sampled) expect(hidden.length).toBeGreaterThan(0);
          expect(host.querySelector('[aria-hidden="true"][inert] a[href]')).toBeNull();
          // A failed read says so in its own words and tone, clearly apart from the empty message
          if (FROM_VIEWS.has(widget.id) && mode === 'error') {
            const { sample } = getWidget(widget.id)!;
            const failed = sample.failed ?? { title: 'Nicht abrufbar', text: 'Die Daten konnten gerade nicht gelesen werden.' };
            expect(host.textContent, 'failure title').toContain(failed.title);
            expect(host.textContent, 'failure text').toContain(failed.text);
            expect(failed.text).not.toBe(sample.text);
            expect(host.textContent, 'empty text').not.toContain(sample.text);
            expect(host.querySelector('strong[class*="failed"]')).not.toBeNull();
          }
          if (mode === 'empty' && FROM_VIEWS.has(widget.id)) expect(host.querySelector('strong[class*="failed"]')).toBeNull();
        });
      }
    }
  }

  // Real data: no sample label and no inert body anywhere, for every family at its default size and every look of it.
  it.each(WIDGET_META.map((w) => [w.id, w.defaultSize] as const))('%s with data shows no sample', async (id, size) => {
    const account = sampleAds(Date.now());
    full.views = {
      'ad-stats/current': account.stats, 'ad-stats/totals': account.dailyTotals, 'ad-stats/daily': account.dailySeries,
      'ad-stats/chains': account.chains, 'jobs/summary': account.jobs, 'price-suggestions/latest': account.suggestions,
      'messages-counts/current': null, 'reputation/series': sampleReputation(Date.now(), 90),
    };
    full.activity = sampleBuyerActivity(Date.now());
    full.profile = sampleKaProfile(Date.now());
    full.quota = sampleQuota(Date.now());
    state.mode = 'data';
    const data: DashboardData = { ads: account.ads, stats: account.stats, counted: account.counted, plan: account.plan, adNames: account.names };
    await renderWidget(getWidget(id)!.Component, size, data);
    expect(host.textContent?.trim()).not.toBe('');
    expect(host.textContent).not.toContain('Beispiel');
    expect(host.querySelector('[aria-hidden="true"][inert]')).toBeNull();
  });

  // Every card names itself and says what it shows, in every look, size and state. Verkaufswert and Kennzahlen have no header by design.
  const HEADERLESS = new Set(['hero', 'kpis']);
  for (const mode of ['data', 'empty', 'loading', 'error'] as const) {
    for (const widget of WIDGET_META.filter((w) => !HEADERLESS.has(w.family))) {
      for (const size of widget.sizes) {
        it(`${widget.id} at ${size} has a title and a description while ${mode}`, async () => {
          const account = sampleAds(Date.now());
          full.views = {
            'ad-stats/current': account.stats, 'ad-stats/totals': account.dailyTotals, 'ad-stats/daily': account.dailySeries,
            'ad-stats/chains': account.chains, 'jobs/summary': account.jobs, 'price-suggestions/latest': account.suggestions,
            'messages-counts/current': null, 'reputation/series': sampleReputation(Date.now(), 90),
          };
          full.activity = sampleBuyerActivity(Date.now());
          full.profile = sampleKaProfile(Date.now());
          full.quota = sampleQuota(Date.now());
          state.mode = mode;
          const data: DashboardData = mode === 'data'
            ? { ads: account.ads, stats: account.stats, counted: account.counted, plan: account.plan, adNames: account.names }
            : EMPTY;
          await renderWidget(getWidget(widget.id)!.Component, size, data);
          const head = host.querySelector('section > header');
          expect(head?.querySelector('h3')?.textContent?.trim(), 'title').toBeTruthy();
          expect(head?.querySelector('p')?.textContent?.trim(), 'description').toBeTruthy();
        });
      }
    }
  }

  it('price-projection without a projection shows its empty state', async () => {
    state.mode = 'empty';
    const { Component } = getWidget('price-projection')!;
    await renderWidget(Component, 'm');
    expect(host.textContent).toContain('Keine Preisprojektion');
  });

  it('quota without data shows a hint instead of nothing', async () => {
    state.mode = 'empty';
    const { Component } = getWidget('quota')!;
    await renderWidget(Component, 's');
    expect(host.textContent).toContain('Kontingent');
    expect(host.textContent).toContain('ersten Abgleich');
  });
});
