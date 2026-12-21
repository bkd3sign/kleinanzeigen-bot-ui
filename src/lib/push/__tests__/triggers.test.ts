import { describe, it, expect, beforeEach, vi } from 'vitest';
import type * as QuotaWarning from '../quota-warning';

const { schedule, initMessaging, startMessagingWatch, checkExpiringAds, checkGuiUpdate } = vi.hoisted(() => ({
  schedule: vi.fn(),
  initMessaging: vi.fn(),
  startMessagingWatch: vi.fn(),
  checkExpiringAds: vi.fn(async () => {}),
  checkGuiUpdate: vi.fn(async () => {}),
}));

vi.mock('node-cron', () => ({ default: { schedule } }));
vi.mock('@/lib/messaging/gateway', () => ({ initMessaging }));
vi.mock('../messaging-watch', () => ({ startMessagingWatch }));
vi.mock('../expiry-check', () => ({ checkExpiringAds }));
vi.mock('../gui-update-check', () => ({ checkGuiUpdate }));

const queue = vi.hoisted(() => ({ stop: undefined as undefined | { reason: string } }));
const usage = vi.hoisted(() => ({ value: null as null | { used: number; limit: number; price: string | null } }));
vi.mock('@/lib/publish-throttle/store', () => ({ readQueue: () => ({ stop: queue.stop }) }));
vi.mock('../quota-warning', async (importOriginal) => ({ ...(await importOriginal<typeof QuotaWarning>()), quotaUsageOf: () => usage.value }));

beforeEach(() => {
  for (const fn of [schedule, initMessaging, startMessagingWatch, checkExpiringAds, checkGuiUpdate]) fn.mockClear();
  delete (globalThis as { __pushTriggersStarted?: unknown }).__pushTriggersStarted;
  vi.resetModules();
});

describe('startPushTriggers', () => {
  it('starts messaging, the watch and both crons in Europe/Berlin', async () => {
    const { startPushTriggers } = await import('../triggers');
    startPushTriggers();
    expect(initMessaging).toHaveBeenCalledTimes(1);
    expect(startMessagingWatch).toHaveBeenCalledTimes(1);
    expect(initMessaging.mock.invocationCallOrder[0]).toBeLessThan(startMessagingWatch.mock.invocationCallOrder[0]);
    expect(schedule.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ['0 9 * * *', { timezone: 'Europe/Berlin' }],
      ['0 10 * * *', { timezone: 'Europe/Berlin' }],
      ['* * * * *', { timezone: 'Europe/Berlin' }],
    ]);
    schedule.mock.calls[0][1]();
    schedule.mock.calls[1][1]();
    expect(checkExpiringAds).toHaveBeenCalledTimes(1);
    expect(checkGuiUpdate).toHaveBeenCalledTimes(1);
  });

  it('starts once per process, also across separately loaded bundles', async () => {
    const first = await import('../triggers');
    first.startPushTriggers();
    first.startPushTriggers();
    vi.resetModules();
    const second = await import('../triggers');
    second.startPushTriggers();
    expect(initMessaging).toHaveBeenCalledTimes(1);
    expect(startMessagingWatch).toHaveBeenCalledTimes(1);
    expect(schedule).toHaveBeenCalledTimes(3);
  });

  it('a failing check never escapes the cron callback', async () => {
    checkExpiringAds.mockRejectedValueOnce(new Error('boom'));
    const { startPushTriggers } = await import('../triggers');
    startPushTriggers();
    expect(() => schedule.mock.calls[0][1]()).not.toThrow();
  });
});

describe('instrumentation-node', () => {
  it('starts the push triggers outside production too (before the production-only early return)', async () => {
    const start = vi.fn();
    const initScheduler = vi.fn();
    const update = vi.fn(async () => 'ok');
    vi.doMock('../triggers', () => ({ startPushTriggers: start }));
    vi.doMock('@/lib/bot/scheduler', () => ({ initScheduler }));
    vi.doMock('@/lib/maintenance/cleanup', () => ({ startDailyCleanup: vi.fn() }));
    vi.doMock('@/lib/bot/auto-update', () => ({ updateBotAfterAppUpdate: update }));
    vi.doMock('@/lib/bot/bot-update', () => ({ BOT_DIR: '/bot', BOT_CMD: 'bot' }));
    vi.doMock('@/lib/store/migrate', () => ({ migrateAll: vi.fn(async () => ({})), removeLeftoverTmpEverywhere: vi.fn() }));
    vi.doMock('@/lib/store/lock', () => ({ lockReliable: () => true }));
    vi.doMock('@/lib/store/file', () => ({ botDir: () => '/bot' }));
    vi.doMock('@/lib/push/workspaces', () => ({ allWorkspaces: () => [] }));
    delete (globalThis as { __crashGuardsRegistered?: unknown }).__crashGuardsRegistered;
    const rejection = process.listeners('unhandledRejection');
    const exception = process.listeners('uncaughtException');
    try {
      const { registerNode } = await import('@/instrumentation-node');
      await registerNode();
      await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
      // Cron schedules register at boot, not on the first /api/schedules request
      await vi.waitFor(() => expect(initScheduler).toHaveBeenCalledTimes(1));
      expect(process.env.NODE_ENV).not.toBe('production');
      expect(update).not.toHaveBeenCalled();
    } finally {
      for (const l of process.listeners('unhandledRejection')) if (!rejection.includes(l)) process.off('unhandledRejection', l);
      for (const l of process.listeners('uncaughtException')) if (!exception.includes(l)) process.off('uncaughtException', l);
      delete (globalThis as { __crashGuardsRegistered?: unknown }).__crashGuardsRegistered;
      vi.doUnmock('../triggers');
      vi.doUnmock('@/lib/bot/scheduler');
      vi.doUnmock('@/lib/maintenance/cleanup');
    }
  });

  it('logs a failing start by reason class only (no message, no stack, no paths)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = Object.assign(new Error('EACCES: /srv/bot/users/anna@example.test/.push-state.json'), { code: 'EACCES', stack: 'at /srv/bot/secret.ts:1' });
    vi.doMock('../triggers', () => ({ startPushTriggers: () => { throw failure; } }));
    vi.doMock('@/lib/bot/scheduler', () => ({ initScheduler: vi.fn() }));
    vi.doMock('@/lib/maintenance/cleanup', () => ({ startDailyCleanup: () => { throw Object.assign(new Error('/srv/bot/x'), { name: 'TypeError' }); } }));
    vi.doMock('@/lib/bot/auto-update', () => ({ updateBotAfterAppUpdate: vi.fn(async () => 'ok') }));
    vi.doMock('@/lib/bot/bot-update', () => ({ BOT_DIR: '/bot', BOT_CMD: 'bot' }));
    vi.doMock('@/lib/store/migrate', () => ({ migrateAll: vi.fn(async () => ({})), removeLeftoverTmpEverywhere: vi.fn() }));
    vi.doMock('@/lib/store/lock', () => ({ lockReliable: () => true }));
    vi.doMock('@/lib/store/file', () => ({ botDir: () => '/bot' }));
    vi.doMock('@/lib/push/workspaces', () => ({ allWorkspaces: () => [] }));
    delete (globalThis as { __crashGuardsRegistered?: unknown }).__crashGuardsRegistered;
    const rejection = process.listeners('unhandledRejection');
    const exception = process.listeners('uncaughtException');
    try {
      const { registerNode } = await import('@/instrumentation-node');
      await registerNode();
      await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
      expect(warn).toHaveBeenCalledWith('[push] triggers not started:', 'EACCES');
      expect(warn).toHaveBeenCalledWith('[cleanup] not scheduled:', 'TypeError');
    } finally {
      for (const l of process.listeners('unhandledRejection')) if (!rejection.includes(l)) process.off('unhandledRejection', l);
      for (const l of process.listeners('uncaughtException')) if (!exception.includes(l)) process.off('uncaughtException', l);
      delete (globalThis as { __crashGuardsRegistered?: unknown }).__crashGuardsRegistered;
      vi.doUnmock('../triggers');
      vi.doUnmock('@/lib/bot/scheduler');
      vi.doUnmock('@/lib/maintenance/cleanup');
      vi.doUnmock('@/lib/store/migrate');
      vi.doUnmock('@/lib/push/workspaces');
      warn.mockRestore();
    }
  });
});

describe('stopStillHolds', () => {
  it('a quota stop holds only while the account queue still has a quota stop', async () => {
    const { stopStillHolds } = await import('../triggers');
    const check = { kind: 'quota-stop', workspace: '/ws' } as const;
    queue.stop = { reason: 'quota' };
    expect(stopStillHolds(check)).toBe(true);
    queue.stop = { reason: 'captcha' };
    expect(stopStillHolds(check)).toBe(false);
    queue.stop = undefined;
    expect(stopStillHolds(check)).toBe(false);
  });

  it('a quota warning holds while the usage still reaches its threshold, and not for unknown numbers', async () => {
    const { stopStillHolds } = await import('../triggers');
    const check = { kind: 'quota-warn', workspace: '/ws', threshold: 90 } as const;
    usage.value = { used: 90, limit: 100, price: null };
    expect(stopStillHolds(check)).toBe(true);
    usage.value = { used: 89, limit: 100, price: null };
    expect(stopStillHolds(check)).toBe(false);
    usage.value = null;
    expect(stopStillHolds(check)).toBe(false);
  });
});
