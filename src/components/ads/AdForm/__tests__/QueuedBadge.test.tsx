import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublishQueueState } from '@/types/publish-queue';

const h = vi.hoisted(() => ({ state: null as unknown }));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(async () => h.state) } }));

import { QueuedBadge } from '../QueuedBadge';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const queue = (entries: PublishQueueState['entries']): PublishQueueState => ({ enabled: true, waiting: entries.length, entries });
const render = async (file: string | undefined) => {
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient()}><QueuedBadge file={file} /></QueryClientProvider>);
  });
  // let the queue query settle
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
};

beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
});

describe('QueuedBadge', () => {
  it('shows Wartet with the planned start for a queued file, also a draft', async () => {
    const start = new Date(2026, 11, 14, 15, 0).toISOString();
    h.state = queue([{ file: 'ads/ad_new.yaml', start_at: start }]);
    await render('ads/ad_new.yaml');
    expect(host.textContent).toBe('Wartet · 15:00');
  });

  it('shows only Wartet without a planned start', async () => {
    h.state = queue([{ file: 'ads/ad_a.yaml' }]);
    await render('ads/ad_a.yaml');
    expect(host.textContent).toBe('Wartet');
  });

  it('explains in its tooltip when the ad starts', async () => {
    h.state = queue([{ file: 'ads/ad_a.yaml', start_at: new Date(2026, 11, 14, 15, 0).toISOString() }]);
    await render('ads/ad_a.yaml');
    expect(host.querySelector('[title]')?.getAttribute('title')).toBe('In der Warteschlange. Startet um 15:00, sobald im Zeitfenster Platz ist.');
  });

  it('says in its tooltip that the ad starts after the ones before it when no start is planned', async () => {
    h.state = queue([{ file: 'ads/ad_a.yaml' }]);
    await render('ads/ad_a.yaml');
    expect(host.querySelector('[title]')?.getAttribute('title')).toContain('Startet nach den Anzeigen davor');
  });

  it('shows nothing for a file that does not wait or without a file', async () => {
    h.state = queue([{ file: 'ads/ad_other.yaml' }]);
    await render('ads/ad_a.yaml');
    expect(host.textContent).toBe('');
    await render(undefined);
    expect(host.textContent).toBe('');
  });
});
