import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { QuotaView } from '@/lib/ads/quota-view';
import { buildQuotaView } from '@/lib/ads/quota-view';
import type { Catalog } from '@/types/catalog';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { hook, mocks } = vi.hoisted(() => ({
  hook: { view: null as unknown },
  mocks: { queue: undefined as unknown, role: 'user' as 'admin' | 'user', post: vi.fn(), del: vi.fn(), confirm: vi.fn(), toast: vi.fn(), settings: new Map<string, unknown>() },
}));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: hook.view, catalog: null }) }));
vi.mock('@/hooks/usePublishQueue', () => ({ usePublishQueue: () => ({ data: mocks.queue }), invalidatePublishQueue: vi.fn() }));
vi.mock('@/hooks/useSetting', async () => {
  const { useState } = await import('react');
  return {
    useSetting: (key: string) => {
      const [, bump] = useState(0);
      return [mocks.settings.get(key) ?? null, async (value: unknown) => { mocks.settings.set(key, value); bump((n) => n + 1); }];
    },
  };
});
vi.mock('@/lib/api/client', () => ({ api: { post: mocks.post, delete: mocks.del } }));
vi.mock('@/components/ui', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  showConfirm: mocks.confirm,
  useToast: () => ({ toast: mocks.toast }),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: mocks.role } }) }));

import { PublishStatusBar } from '../PublishStatusBar';
const WARN_KEY = 'quotaBar.hiddenUntil';
const STOP_KEY = 'quotaBar.stopHiddenUntil';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// A catalog with only what the view needs: one general category with the 100 / 1,99 € fee set.
const catalog = {
  meta: {}, shared_attributes: {}, category_rules: { g: { categoryCluster: 'GENERAL', priceConfig: { enabled: true } } },
  insertion_fees: { f: { clusterName: '', newAdsQuota: 100, liveAdsQuota: -1, price: '1,99 €', posterType: 'PRIVATE', subscriptionType: 'NONE' } },
  categories: { '161/173': { category_name: 'x', group: 'x', depth: 2, rules: 'g', insertion_fee: 'f' } },
} as unknown as Catalog;
const viewAt = (used: number): QuotaView | null => buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'CONSUMER_GOODS', newAds: used, liveAds: null }] }, catalog);

let root: Root;
let host: HTMLElement;
let storage: Map<string, unknown>;
let queryClient: QueryClient;
beforeEach(() => {
  // The account settings stand in for the server: an in-memory map behind the hook
  queryClient = new QueryClient();
  mocks.queue = undefined;
  mocks.role = 'user';
  mocks.post.mockReset();
  mocks.del.mockReset();
  mocks.confirm.mockReset();
  mocks.toast.mockReset();
  storage = mocks.settings;
  storage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const render = () => act(async () => { root.render(<QueryClientProvider client={queryClient}><PublishStatusBar /></QueryClientProvider>); });
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const quotaStop = (over: Record<string, unknown> = {}) => ({
  enabled: true, waiting: 3, entries: [],
  stop: { reason: 'quota', since: new Date().toISOString(), used: 100, limit: 100 },
  quota: { used: 100, limit: 100, free: 0, checked_at: new Date(2026, 11, 14, 10, 19).toISOString(), resume_at_percent: 90 },
  ...over,
});
const hideButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Ausblenden');

describe('PublishStatusBar', () => {
  it('shows nothing without quota data', async () => {
    hook.view = null;
    await render();
    expect(host.innerHTML).toBe('');
  });

  it.each([0, 79, 80, 89])('shows nothing at %i of 100', async (used) => {
    hook.view = viewAt(used);
    await render();
    expect(host.innerHTML).toBe('');
  });

  it('warns from 90 % with the free number and „Ausblenden“', async () => {
    hook.view = viewAt(94);
    await render();
    expect(host.textContent).toContain('Noch 6 kostenlose Anzeigen in Waren (94 von 100 in 30 Tagen). Danach kostet jede neue Anzeige 1,99 €.');
    expect(button('Details')).toBeUndefined();
    expect(hideButton()).toBeDefined();
  });


  it('hides for 24 hours on „Ausblenden“, also after a reload, and comes back afterwards', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: Date.parse('2026-11-26T10:00:00.000Z') });
    hook.view = viewAt(94);
    await render();
    await act(async () => { hideButton()!.click(); });
    expect(host.innerHTML).toBe('');
    expect(storage.get(WARN_KEY)).toBe(Date.parse('2026-11-27T10:00:00.000Z'));

    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await render();
    expect(host.innerHTML).toBe('');

    vi.setSystemTime(Date.parse('2026-11-27T10:00:01.000Z'));
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await render();
    expect(host.textContent).toContain('Noch 6 kostenlose Anzeigen');
  });

  it('stops at 100 %: red, no „Ausblenden“, and a hidden warning does not hide it', async () => {
    storage.set(WARN_KEY, Date.now() + 3_600_000);
    hook.view = viewAt(100);
    await render();
    expect(host.textContent).toContain('Veröffentlichen angehalten: 100 von 100 kostenlosen Anzeigen in Waren genutzt. Neue Anzeigen kosten 1,99 €, der Bot bezahlt nicht.');
    expect(hideButton()).toBeUndefined();
    expect(button('Details')).toBeUndefined();
  });


  it('shows nothing for a bucket without a limit, however high the count', async () => {
    hook.view = buildQuotaView({ fetched_at: new Date().toISOString(), buckets: [{ bucket: 'CARS', newAds: 500, liveAds: null }] }, catalog);
    await render();
    expect(host.innerHTML).toBe('');
  });

  it('stops when goods and vehicle parts add up to the limit, naming both', async () => {
    hook.view = buildQuotaView({
      fetched_at: new Date().toISOString(),
      buckets: [{ bucket: 'VEHICLE_PARTS', newAds: 4, liveAds: null }, { bucket: 'CONSUMER_GOODS', newAds: 96, liveAds: null }],
    }, catalog);
    await render();
    expect(host.textContent).toContain('Veröffentlichen angehalten: 100 von 100 kostenlosen Anzeigen in Waren & Fahrzeugzubehör genutzt.');
  });
  it('carries the queue quota stop: when it goes on, „Jetzt prüfen“, „Warteschlange leeren“, and cannot be hidden', async () => {
    hook.view = viewAt(100);
    mocks.queue = quotaStop();
    await render();
    expect(host.textContent).toContain('Geht weiter ab 90 von 100 · geprüft am 14. Dezember um 10:19');
    expect(hideButton()).toBeUndefined();
    expect(button('Jetzt prüfen')).toBeDefined();
    expect(button('Warteschlange leeren')).toBeDefined();
  });

  it.each([[95], [85], [null]])('shows the queue stop in red with the queue numbers when the browser\'s own count is %s', async (used) => {
    hook.view = used === null ? null : viewAt(used);
    mocks.queue = quotaStop();
    await render();
    expect(host.textContent).toContain('Veröffentlichen angehalten: 100 von 100 kostenlosen Anzeigen');
    expect(host.textContent).toContain('Geht weiter ab 90 von 100');
    expect(hideButton()).toBeUndefined();
    expect(button('Jetzt prüfen')).toBeDefined();
  });

  it('a hidden warning does not hide the red stop; hiding the stop is stored on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: Date.parse('2026-11-26T10:00:00.000Z') });
    storage.set(WARN_KEY, Date.now() + 3_600_000);
    hook.view = viewAt(100);
    mocks.queue = quotaStop({ stop: undefined });
    await render();
    expect(host.textContent).toContain('Veröffentlichen angehalten');
    await act(async () => { hideButton()!.click(); });
    // The hidden stop gives way to the waiting ads (3 wait in this state).
    expect(host.textContent).toContain('3 Anzeigen warten');
    expect(host.textContent).not.toContain('Veröffentlichen angehalten');
    expect(storage.get(STOP_KEY)).toBe(Date.parse('2026-11-27T10:00:00.000Z'));
  });

  it('leaves nothing of the quota stop in the bar while a captcha holds the account', async () => {
    hook.view = viewAt(100);
    mocks.queue = quotaStop({ wait_reason: 'captcha' });
    await render();
    expect(button('Jetzt prüfen')).toBeUndefined();
    expect(host.textContent).not.toContain('Geht weiter');
  });

  it('without a queue stop the red bar has no queue line and can be hidden while the protection is on', async () => {
    hook.view = viewAt(100);
    mocks.queue = quotaStop({ stop: undefined });
    await render();
    expect(host.textContent).not.toContain('Geht weiter');
    expect(button('Jetzt prüfen')).toBeUndefined();
    expect(hideButton()).toBeDefined();
  });

  it('a captcha stop shows its own message with „Jetzt fortsetzen“ and cannot be hidden', async () => {
    hook.view = viewAt(100);
    mocks.queue = quotaStop({ stop: { reason: 'captcha', since: new Date().toISOString() } });
    await render();
    expect(host.textContent).toContain('Captcha erkannt – Warteschlange angehalten');
    expect(button('Jetzt prüfen')).toBeUndefined();
    expect(button('Jetzt fortsetzen')).toBeDefined();
    expect(hideButton()).toBeUndefined();

  });

  it('waiting ads without any quota hint: count, next start, clear and the admin\'s limit bypass, no „Ausblenden“, no glyph', async () => {
    mocks.role = 'admin';
    hook.view = null;
    mocks.queue = { enabled: true, waiting: 3, entries: [], next_start_at: new Date(2026, 11, 14, 14, 5).toISOString() };
    await render();
    expect(host.textContent).toContain('3 Anzeigen warten · nächster Start 14:05');
    expect(host.textContent).not.toContain('⏳');
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Warteschlange leeren', 'Alle jetzt (Limit ignorieren)']);

    expect(host.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('Veröffentlichen');
  });

  it('a user does not get „Alle jetzt (Limit ignorieren)“', async () => {
    hook.view = null;
    mocks.queue = { enabled: true, waiting: 1, entries: [] };
    await render();
    expect(button('Alle jetzt (Limit ignorieren)')).toBeUndefined();
    expect(host.textContent).toContain('1 Anzeige wartet');
  });

  it('the admin pause tells a user who paused, how many wait, and offers only „Warteschlange leeren“', async () => {
    hook.view = null;
    mocks.queue = { enabled: true, waiting: 3, entries: [], admin_paused: { since: new Date().toISOString() } };
    await render();
    expect(host.textContent).toContain('Vom Admin angehalten: Ein Admin hat das Veröffentlichen pausiert. 3 Anzeigen warten und starten, sobald er fortsetzt.');
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Warteschlange leeren']);

  });

  it('the admin pause without waiting ads and with one ad', async () => {
    hook.view = null;
    mocks.queue = { enabled: true, waiting: 0, entries: [], admin_paused: { since: new Date().toISOString() } };
    await render();
    expect(host.textContent).toContain('Neue Anzeigen warten, bis er fortsetzt.');

    mocks.queue = { enabled: true, waiting: 1, entries: [], admin_paused: { since: new Date().toISOString() } };
    await render();
    expect(host.textContent).toContain('1 Anzeige wartet und startet, sobald er fortsetzt.');
  });

  it('an admin sees their own pause and resumes it through the admin route', async () => {
    mocks.role = 'admin';
    hook.view = null;
    mocks.queue = { enabled: true, waiting: 3, entries: [], admin_paused: { since: new Date().toISOString() } };
    mocks.post.mockResolvedValue({ ok: true });
    await render();
    expect(host.textContent).toContain('Veröffentlichen angehalten: Du hast alle Konten pausiert. 3 Anzeigen warten.');

    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Fortsetzen', 'Warteschlange leeren']);
    await act(async () => { button('Fortsetzen')!.click(); });
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/publish-queues', { action: 'resume', workspace: 'u1' });
    expect(mocks.toast).toHaveBeenCalledWith('success', 'Warteschlange fortgesetzt');
  });

  it('with several accounts the admin\'s pause button reads „Alle fortsetzen“ and lifts every account', async () => {
    mocks.role = 'admin';
    hook.view = null;
    mocks.queue = { enabled: true, waiting: 3, entries: [], accounts: 3, admin_paused: { since: new Date().toISOString() } };
    mocks.post.mockResolvedValue({ ok: true });
    await render();
    expect(button('Fortsetzen')).toBeUndefined();
    await act(async () => { button('Alle fortsetzen')!.click(); });
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/publish-queues', { action: 'resume-all' });
    expect(mocks.toast).toHaveBeenCalledWith('success', 'Alle Warteschlangen fortgesetzt');
  });

  it('a quota stop on unknown numbers says the ads run on and offers „Jetzt prüfen“', async () => {
    hook.view = null;
    mocks.queue = quotaStop({ quota: { used: null, limit: null, free: null, checked_at: null, resume_at_percent: 100 } });
    await render();
    expect(host.textContent).toContain('Kontingent unbekannt – Anzeigen laufen weiter');
    expect(button('Jetzt prüfen')).toBeDefined();
  });

  it('„Jetzt fortsetzen“ posts the resume and toasts', async () => {
    hook.view = null;
    mocks.queue = { enabled: true, waiting: 2, entries: [], stop: { reason: 'cancelled', since: '2026-12-14T09:00:00.000Z' } };
    mocks.post.mockResolvedValue({ started: 2 });
    await render();
    await act(async () => { button('Jetzt fortsetzen')!.click(); });
    expect(mocks.post).toHaveBeenCalledWith('/api/publish-queue/resume');
    expect(mocks.toast).toHaveBeenCalledWith('success', 'Fortgesetzt – 2 Anzeigen gestartet');
  });

  it('shows nothing when nothing waits, nothing is stopped and the quota is low', async () => {
    hook.view = viewAt(10);
    mocks.queue = { enabled: true, waiting: 0, entries: [] };
    await render();
    expect(host.innerHTML).toBe('');
  });

  it('„Jetzt prüfen“ posts the check, toasts the result and reloads', async () => {
    hook.view = viewAt(100);
    mocks.queue = quotaStop();
    mocks.post.mockResolvedValue({ used: 100, limit: 100, quota_stop: true });
    await render();
    await act(async () => { button('Jetzt prüfen')!.click(); });
    expect(mocks.post).toHaveBeenCalledWith('/api/publish-queue/check');
    expect(mocks.toast).toHaveBeenCalledWith('info', 'Kontingent geprüft – 100 von 100 belegt');
  });

  it('„Warteschlange leeren“ asks first', async () => {
    hook.view = viewAt(100);
    mocks.queue = quotaStop();
    mocks.confirm.mockResolvedValue(true);
    mocks.del.mockResolvedValue({ removed: 3 });
    await render();
    await act(async () => { button('Warteschlange leeren')!.click(); });
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    expect(mocks.del).toHaveBeenCalledWith('/api/publish-queue');
  });
});
