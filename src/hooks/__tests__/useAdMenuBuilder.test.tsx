import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DropdownMenuItem } from '@/components/ui';
import type { AdListItem } from '@/types/ad';

const h = vi.hoisted(() => ({ post: vi.fn(), toast: vi.fn() }));

vi.mock('@/lib/api/client', () => ({ api: { post: h.post, delete: vi.fn(), get: vi.fn() } }));
vi.mock('@/components/ui', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useToast: () => ({ toast: h.toast }),
  showConfirm: vi.fn(),
}));
vi.mock('@/hooks/useTransitionRouter', () => ({ useTransitionRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useAds', () => ({ useAds: () => ({ data: { ads: [] } }), useUpdateAdByFile: () => ({ mutate: vi.fn() }) }));
vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: undefined }) }));
vi.mock('@/lib/bot/outdated-guard', () => ({ useUnsupportedCommandGuard: () => vi.fn(async () => true) }));
vi.mock('@/hooks/usePublishWithQuota', () => ({ usePublishWithQuota: () => vi.fn(), reportPublishOutcome: vi.fn() }));

import { useAdMenuBuilder } from '../useAdMenuBuilder';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ad = (patch: Partial<AdListItem> = {}) => ({ file: 'ads/ad_a.yaml', title: 'a', id: 5, active: true, price_reduction_count: 0, ...patch }) as AdListItem;

let root: Root;
let client: QueryClient;
let build: (item: AdListItem) => DropdownMenuItem[];
function Probe() { build = useAdMenuBuilder({ onSaveAsTemplate: vi.fn() }); return null; }

beforeEach(async () => {
  h.post.mockReset().mockResolvedValue({ ok: true, removed: 1 });
  h.toast.mockReset();
  client = new QueryClient();
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
});

const labels = (item: AdListItem) => build(item).map((i) => i.label);

/** The click handler of the take-out entry (a plain action item). */
function takeOut(item: AdListItem): () => void | Promise<void> {
  const entry = build(item).find((i) => i.label === 'Aus Warteschlange nehmen');
  if (!entry || !('onClick' in entry)) throw new Error('entry missing');
  return entry.onClick;
}

describe('ad menu of a queued ad', () => {
  it('offers „Aus Warteschlange nehmen“ instead of publishing', () => {
    expect(labels(ad({ queued: true }))).toContain('Aus Warteschlange nehmen');
    expect(labels(ad({ queued: true }))).not.toContain('Erneut veröffentlichen');
    expect(labels(ad({ queued: true, id: undefined }))).not.toContain('Veröffentlichen');
  });

  it('keeps publishing for an ad that does not wait', () => {
    expect(labels(ad())).toContain('Erneut veröffentlichen');
    expect(labels(ad())).not.toContain('Aus Warteschlange nehmen');
  });

  it('takes the ad out through the remove route, tells the user and refreshes the queue and the list', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await act(async () => { await takeOut(ad({ queued: true }))(); });
    expect(h.post).toHaveBeenCalledWith('/api/publish-queue/remove', { files: ['ads/ad_a.yaml'] });
    expect(h.toast).toHaveBeenCalledWith('info', 'Wird aus der Warteschlange genommen …');
    expect(h.toast).toHaveBeenCalledWith('success', 'Aus der Warteschlange genommen');
    const keys = invalidate.mock.calls.map(([f]) => (f as { queryKey: string[] }).queryKey[0]);
    expect(keys).toEqual(expect.arrayContaining(['publish-queue', 'ads']));
  });

  it('does not claim success when nothing was removed', async () => {
    h.post.mockResolvedValue({ ok: true, removed: 0 });
    await act(async () => { await takeOut(ad({ queued: true }))(); });
    expect(h.toast).not.toHaveBeenCalledWith('success', expect.anything());
    expect(h.toast).toHaveBeenCalledWith('info', 'Wartet nicht mehr – die Anzeige wird schon veröffentlicht oder wurde entfernt');
  });

  it('offers the take-out entry for a queued ad that is reserved on Kleinanzeigen', () => {
    expect(labels(ad({ queued: true, online_state: 'paused' }))).toContain('Aus Warteschlange nehmen');
  });

  it('shows the error when the route refuses', async () => {
    h.post.mockRejectedValue(new Error('Nope'));
    await act(async () => { await takeOut(ad({ queued: true }))(); });
    expect(h.toast).toHaveBeenCalledWith('error', 'Nope');
  });
});
