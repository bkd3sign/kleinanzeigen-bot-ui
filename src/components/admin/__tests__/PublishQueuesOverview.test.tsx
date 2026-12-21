import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublishQueueAccount } from '@/types/publish-queue';

const mocks = vi.hoisted(() => ({
  accounts: [] as unknown[],
  overview: {} as Record<string, unknown>,
  post: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock('@/hooks/usePublishQueue', () => ({
  useAdminPublishQueues: () => ({ data: { accounts: mocks.accounts, scope: 'shared', per_window: 20, window_hours: 2, ...mocks.overview }, isLoading: false }),
  invalidatePublishQueue: mocks.invalidate,
}));
vi.mock('@/lib/api/client', () => ({ api: { post: mocks.post } }));
vi.mock('@/components/ui', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  showConfirm: mocks.confirm,
  useToast: () => ({ toast: mocks.toast }),
}));

import { PublishQueuesOverview } from '../PublishQueuesOverview';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

const account = (over: Partial<PublishQueueAccount>): PublishQueueAccount => ({ user: 'Anna', user_id: 'u1', waiting: 2, ...over });
const render = (accounts: PublishQueueAccount[], overview: Record<string, unknown> = {}) => {
  mocks.accounts = accounts;
  mocks.overview = overview;
  return act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><PublishQueuesOverview /></QueryClientProvider>); });
};
const press = (label: string) => act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent === label)?.click(); });
/** Row menus of the table: one „⋮“ per resumable account. */
const rowMenus = () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-label="Aktionen"]')];
/** Opens the „⋮“ of row `index` and picks „Fortsetzen“ from its portal menu. */
const resumeRow = async (index = 0) => {
  await act(async () => { rowMenus()[index].click(); });
  await act(async () => { [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Fortsetzen')?.click(); });
};
const rows = () => [...host.querySelectorAll('tbody tr')].map((tr) => tr.textContent);

beforeEach(() => {
  mocks.post.mockReset().mockResolvedValue({ paused: 2 });
  mocks.confirm.mockReset().mockResolvedValue(true);
  mocks.toast.mockReset();
  mocks.invalidate.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('PublishQueuesOverview', () => {
  it('names a cancelled-job stop „Angehalten“ and a quota stop „Kontingent voll“', async () => {
    await render([account({ stop: 'cancelled' }), account({ user: 'Ben', user_id: 'u2', stop: 'quota' })]);
    const [first, second] = rows();
    expect(first).toContain('Angehalten');
    expect(second).toContain('Kontingent voll');
  });

  it('lists user, waiting count, next start and the stop label per account', async () => {
    await render([
      account({ user: 'Anna', waiting: 3, next_start_at: new Date(2026, 11, 13, 14, 5).toISOString() }),
      account({ user: 'Ben', user_id: 'u2', waiting: 1, stop: 'captcha' }),
    ]);
    const [anna, ben] = rows();
    expect(anna).toContain('Anna');
    expect(anna).toContain('3');
    expect(anna).toContain('13.12., 14:05');
    expect(anna).toContain('Wartet');
    expect(ben).toContain('Captcha');
  });

  it('a failed stop shows what it waits for', async () => {
    await render([account({ stop: 'failed', stop_detail: 'failures' }), account({ user: 'Ben', user_id: 'u2', stop: 'failed', stop_detail: 'payment' })]);
    const [first, second] = rows();
    expect(first).toContain('Läufe ohne Erfolg');
    expect(second).toContain('Zahlung nötig');
  });

  it('says so when no account waits and still offers „Alle anhalten“ for accounts with nothing queued', async () => {
    await render([]);
    expect(host.textContent).toContain('Keine wartenden Anzeigen');
    expect([...host.querySelectorAll('button')].find((b) => b.textContent === 'Alle anhalten')?.disabled).toBe(false);
  });

  it('„Fortsetzen“ only on a resumable stop (not on a running or quota-stopped account) and posts the account', async () => {
    await render([account({ user: 'Anna' }), account({ user: 'Ben', user_id: 'u2', stop: 'quota' }), account({ user: 'Cem', user_id: 'u3', stop: 'failed' })]);
    expect(rowMenus()).toHaveLength(1);
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Fortsetzen')).toBe(false);
    await resumeRow();
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/publish-queues', { action: 'resume', workspace: 'u3' });
    expect(mocks.toast).toHaveBeenCalledWith('success', 'Warteschlange von Cem fortgesetzt');
    expect(mocks.invalidate).toHaveBeenCalled();
  });

  it('an account without a user id cannot be resumed from here', async () => {
    await render([account({ user: 'Standard', user_id: null, stop: 'captcha' })]);
    expect(rowMenus()).toHaveLength(0);
  });

  it('„Alle anhalten“ asks first, then pauses every queue and toasts the count', async () => {
    await render([account({})]);
    mocks.confirm.mockResolvedValueOnce(false);
    await press('Alle anhalten');
    expect(mocks.post).not.toHaveBeenCalled();
    await press('Alle anhalten');
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/publish-queues', { action: 'pause-all' });
    expect(mocks.toast).toHaveBeenCalledWith('success', '2 Warteschlangen angehalten');
  });

  it('an account the admin paused shows the badge and „Fortsetzen“; „Alle fortsetzen“ lifts every pause', async () => {
    await render([account({ user: 'Anna', admin_paused: true }), account({ user: 'Ben', user_id: 'u2' })]);
    const [anna, ben] = rows();
    expect(anna).toContain('Vom Admin angehalten');
    expect(ben).toContain('Wartet');
    expect(rowMenus()).toHaveLength(1);
    await resumeRow();
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/publish-queues', { action: 'resume', workspace: 'u1' });
    await press('Alle fortsetzen');
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/publish-queues', { action: 'resume-all' });
    expect(mocks.toast).toHaveBeenCalledWith('success', 'Alle Warteschlangen fortgesetzt');
  });

  it('offers „Alle fortsetzen“ only while an admin pause exists', async () => {
    await render([account({})]);
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Alle fortsetzen')).toBe(false);
  });

  it('a failed action shows the error', async () => {
    mocks.post.mockRejectedValue(new Error('Konto nicht gefunden'));
    await render([account({ stop: 'cancelled' })]);
    await resumeRow();
    expect(mocks.toast).toHaveBeenCalledWith('error', 'Konto nicht gefunden');
  });

  it('shared scope: the summary names used slots and the free time only while full; the cell shows the plain count', async () => {
    await render([account({ window_used: 12 })], { window: { used: 12, limit: 20 } });
    expect(host.textContent).toContain('Zeitfenster: 12 von 20 genutzt');
    expect(host.textContent).not.toContain('frei ab');
    expect(rows()[0]).toContain('12');
    expect(rows()[0]).not.toContain('12 / 20');
    await render([account({ window_used: 20 })], { window: { used: 20, limit: 20, free_at: new Date(2026, 11, 14, 15, 30).toISOString() } });
    expect(host.textContent).toContain('Zeitfenster: 20 von 20 genutzt · frei ab 15:30');
  });

  it('per-account scope: the summary states the rule and each row shows „used / limit“', async () => {
    await render([account({ window_used: 12 })], { scope: 'account' });
    expect(host.textContent).toContain('Jedes Konto: bis zu 20 Anzeigen alle 2 h');
    expect(rows()[0]).toContain('12 / 20');
  });

  it('no summary without a limit', async () => {
    await render([account({})], { per_window: null });
    expect(host.textContent).not.toContain('Zeitfenster:');
    expect(host.textContent).not.toContain('Jedes Konto');
  });

  it('a running batch shows „Läuft (N)“, also with nothing waiting', async () => {
    await render([account({ waiting: 0, run_state: 'running', running_count: 4 })]);
    expect(rows()[0]).toContain('Läuft (4)');
  });

  it('a job still waiting in the bot queue shows „In Reihe (N)“, a job waiting for the code „Wartet auf MFA-Code“', async () => {
    await render([account({ run_state: 'queued', running_count: 3 }), account({ user: 'Ben', user_id: 'u2', run_state: 'mfa', running_count: 2 })]);
    const [anna, ben] = rows();
    expect(anna).toContain('In Reihe (3)');
    expect(anna).not.toContain('Läuft');
    expect(ben).toContain('Wartet auf MFA-Code');
  });

  it('reserved files without a live job do not read as running', async () => {
    await render([account({ running_count: 3 })]);
    expect(rows()[0]).not.toContain('Läuft');
  });

  it('the window column shows a dash without a limit', async () => {
    await render([account({ window_used: 4 })], { per_window: null });
    expect(rows()[0]).not.toContain('4');
  });

  it('a captcha stop names the automatic resume time while one is pending', async () => {
    await render([
      account({ stop: 'captcha', captcha_resume_at: new Date(2026, 11, 14, 18, 45).toISOString() }),
      account({ user: 'Ben', user_id: 'u2', stop: 'captcha' }),
    ]);
    const [anna, ben] = rows();
    expect(anna).toContain('Captcha · auto 18:45');
    expect(ben).not.toContain('auto');
  });

  it('shows the quota as „used / limit“ and a dash while it is unknown', async () => {
    await render([account({ quota: { used: 96, limit: 100 } }), account({ user: 'Ben', user_id: 'u2' })]);
    const [anna, ben] = rows();
    expect(anna).toContain('96 / 100');
    expect(ben).not.toContain('/');
  });
});
