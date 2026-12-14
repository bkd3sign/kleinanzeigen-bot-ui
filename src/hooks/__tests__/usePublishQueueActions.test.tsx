import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublishQueueState } from '@/types/publish-queue';

const mocks = vi.hoisted(() => ({ post: vi.fn(), del: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post: mocks.post, delete: mocks.del } }));
vi.mock('@/components/ui', () => ({ showConfirm: mocks.confirm, useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/hooks/useAdStats', () => ({ AD_STATS_QUERY_KEY: ['ad-stats'] }));

import { usePublishQueueActions } from '../usePublishQueueActions';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let actions: ReturnType<typeof usePublishQueueActions>;

function Harness({ queue }: { queue: PublishQueueState }) {
  actions = usePublishQueueActions(queue);
  return null;
}

const queueOf = (over: Partial<PublishQueueState> = {}): PublishQueueState => ({ enabled: true, waiting: 3, entries: [], ...over });
const mount = (queue: PublishQueueState) => act(async () => {
  root.render(<QueryClientProvider client={new QueryClient()}><Harness queue={queue} /></QueryClientProvider>);
});
const run = (fn: () => unknown) => act(async () => { await fn(); });

beforeEach(() => {
  for (const m of Object.values(mocks)) m.mockReset();
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
});

describe('usePublishQueueActions', () => {
  it('resume toasts the started ads, the next start, or a plain „Fortgesetzt“', async () => {
    await mount(queueOf());
    mocks.post.mockResolvedValueOnce({ started: 2 });
    await run(actions.resume);
    expect(mocks.toast).toHaveBeenLastCalledWith('success', 'Fortgesetzt – 2 Anzeigen gestartet');
    mocks.post.mockResolvedValueOnce({ started: 0, next_start_at: new Date(2026, 11, 14, 15, 0).toISOString() });
    await run(actions.resume);
    expect(mocks.toast).toHaveBeenLastCalledWith('info', 'Fortgesetzt – nächster Start 15:00');
    mocks.post.mockResolvedValueOnce({ started: 0 });
    await run(actions.resume);
    expect(mocks.toast).toHaveBeenLastCalledWith('info', 'Fortgesetzt');
  });

  it('check says it goes on, names the numbers, or says there are none yet', async () => {
    await mount(queueOf());
    mocks.post.mockResolvedValueOnce({ used: 50, limit: 100, quota_stop: false });
    await run(actions.check);
    expect(mocks.toast).toHaveBeenLastCalledWith('success', 'Kontingent geprüft – es geht weiter');
    mocks.post.mockResolvedValueOnce({ used: 100, limit: 100, quota_stop: true });
    await run(actions.check);
    expect(mocks.toast).toHaveBeenLastCalledWith('info', 'Kontingent geprüft – 100 von 100 belegt');
    mocks.post.mockResolvedValueOnce({ used: null, limit: null, quota_stop: true });
    await run(actions.check);
    expect(mocks.toast).toHaveBeenLastCalledWith('info', 'Kontingent geprüft – noch keine Zahlen');
  });

  it('clear asks with the plural or singular text, then toasts how many were removed', async () => {
    mocks.confirm.mockResolvedValue(true);
    await mount(queueOf({ waiting: 3 }));
    mocks.del.mockResolvedValueOnce({ removed: 3 });
    await run(actions.clear);
    expect(mocks.confirm.mock.calls[0].slice(0, 2)).toEqual(['Warteschlange leeren?', '3 Anzeigen werden aus der Warteschlange genommen. Die Anzeigen selbst bleiben erhalten.']);
    expect(mocks.toast).toHaveBeenLastCalledWith('success', 'Warteschlange geleert – 3 Anzeigen entfernt');

    await mount(queueOf({ waiting: 1 }));
    mocks.del.mockResolvedValueOnce({ removed: 1 });
    await run(actions.clear);
    expect(mocks.confirm.mock.calls[1].slice(0, 2)).toEqual(['Warteschlange leeren?', '1 Anzeige wird aus der Warteschlange genommen. Die Anzeige selbst bleibt erhalten.']);
    expect(mocks.toast).toHaveBeenLastCalledWith('success', 'Warteschlange geleert – 1 Anzeige entfernt');
  });

  it('clear does nothing when the dialog is declined', async () => {
    mocks.confirm.mockResolvedValue(false);
    await mount(queueOf());
    await run(actions.clear);
    expect(mocks.del).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('ignoreLimit splits the waiting ads into free places and the rest, then posts and toasts started and waiting', async () => {
    mocks.confirm.mockResolvedValue(true);
    await mount(queueOf({ waiting: 3, quota: { used: 99, limit: 100, free: 1, checked_at: null, resume_at_percent: 100 } }));
    mocks.post.mockResolvedValueOnce({ started: 1, waiting: 2 });
    await run(actions.ignoreLimit);
    expect(mocks.confirm.mock.calls[0].slice(0, 3)).toEqual([
      'Alle 3 Anzeigen jetzt veröffentlichen?',
      '3 Anzeigen auf einmal – Captcha möglich. 1 ist im Kontingent frei, 2 warten weiter.',
      'Jetzt veröffentlichen',
    ]);
    expect(mocks.post).toHaveBeenCalledWith('/api/publish-queue/ignore-limit');
    expect(mocks.toast).toHaveBeenLastCalledWith('success', '1 Anzeige gestartet, 2 Anzeigen warten weiter');
  });

  it('ignoreLimit says nothing started when nothing was free, and uses the singular title for one ad', async () => {
    mocks.confirm.mockResolvedValue(true);
    await mount(queueOf({ waiting: 1 }));
    mocks.post.mockResolvedValueOnce({ started: 0, waiting: 1 });
    await run(actions.ignoreLimit);
    expect(mocks.confirm.mock.calls[0][0]).toBe('Die Anzeige jetzt veröffentlichen?');
    expect(mocks.toast).toHaveBeenLastCalledWith('info', 'Nichts gestartet – 1 Anzeige wartet weiter');
  });

  it('adminResume lifts every account with several, else only the own one', async () => {
    mocks.post.mockResolvedValue({ ok: true });
    await mount(queueOf({ accounts: 3 }));
    await run(actions.adminResume);
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/publish-queues', { action: 'resume-all' });
    expect(mocks.toast).toHaveBeenLastCalledWith('success', 'Alle Warteschlangen fortgesetzt');
    await mount(queueOf());
    await run(actions.adminResume);
    expect(mocks.post).toHaveBeenLastCalledWith('/api/admin/publish-queues', { action: 'resume', workspace: 'u1' });
    expect(mocks.toast).toHaveBeenLastCalledWith('success', 'Warteschlange fortgesetzt');
  });

  it('shows the error of a failed request and frees the busy state', async () => {
    await mount(queueOf());
    mocks.post.mockRejectedValueOnce(new Error('Kein Zugriff'));
    await run(actions.resume);
    expect(mocks.toast).toHaveBeenLastCalledWith('error', 'Kein Zugriff');
    expect(actions.busy).toBeNull();
  });

  it('is busy with the running action until its request settles', async () => {
    await mount(queueOf());
    let finish: (value: unknown) => void = () => {};
    mocks.post.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    let pending: Promise<void> | undefined;
    await act(async () => { pending = actions.check() as Promise<void>; });
    expect(actions.busy).toBe('check');
    await act(async () => { finish({ used: 1, limit: 2, quota_stop: false }); await pending; });
    expect(actions.busy).toBeNull();
  });
});
