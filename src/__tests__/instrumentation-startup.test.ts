// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

// The scheduler, push triggers and cleanup read the datasets, so the migration has to be finished (or failed) first.

const calls = vi.hoisted(() => ({ order: [] as string[], migrate: undefined as undefined | (() => Promise<unknown>), lockReliable: true }));

const crashGuards = globalThis as { __crashGuardsRegistered?: unknown };
let warn: MockInstance;
let rejection: ((...args: never[]) => void)[];
let exception: ((...args: never[]) => void)[];

beforeEach(() => {
  calls.order = [];
  calls.lockReliable = true;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.resetModules();
  vi.doMock('@/lib/push/triggers', () => ({ startPushTriggers: () => calls.order.push('triggers') }));
  vi.doMock('@/lib/bot/scheduler', () => ({ initScheduler: () => calls.order.push('scheduler') }));
  vi.doMock('@/lib/maintenance/cleanup', () => ({ startDailyCleanup: () => calls.order.push('cleanup') }));
  vi.doMock('@/lib/bot/auto-update', () => ({ updateBotAfterAppUpdate: vi.fn(async () => 'ok') }));
  vi.doMock('@/lib/bot/bot-update', () => ({ BOT_DIR: '/bot', BOT_CMD: 'bot' }));
  vi.doMock('@/lib/push/workspaces', () => ({ allWorkspaces: () => [] }));
  vi.doMock('@/lib/store/file', () => ({ botDir: () => '/bot' }));
  vi.doMock('@/lib/store/lock', () => ({ lockReliable: () => calls.lockReliable }));
  vi.doMock('@/lib/store/migrate', () => ({
    removeLeftoverTmpEverywhere: () => calls.order.push('tmp-cleanup'),
    migrateAll: async () => {
      calls.order.push('migrate-start');
      await calls.migrate?.();
      calls.order.push('migrate-end');
    },
  }));
  delete crashGuards.__crashGuardsRegistered;
  rejection = process.listeners('unhandledRejection') as never;
  exception = process.listeners('uncaughtException') as never;
});

afterEach(() => {
  for (const l of process.listeners('unhandledRejection')) if (!rejection.includes(l as never)) process.off('unhandledRejection', l);
  for (const l of process.listeners('uncaughtException')) if (!exception.includes(l as never)) process.off('uncaughtException', l);
  delete crashGuards.__crashGuardsRegistered;
  calls.migrate = undefined;
  warn.mockRestore();
  for (const m of ['@/lib/push/triggers', '@/lib/bot/scheduler', '@/lib/maintenance/cleanup', '@/lib/store/migrate', '@/lib/store/lock', '@/lib/store/file', '@/lib/push/workspaces', '@/lib/bot/auto-update', '@/lib/bot/bot-update']) {
    vi.doUnmock(m);
  }
});

describe('registerNode startup order', () => {
  it('starts nothing that reads datasets until the migration has finished', async () => {
    let finish!: () => void;
    calls.migrate = () => new Promise<void>((resolve) => (finish = resolve));
    const { registerNode } = await import('@/instrumentation-node');
    const started = registerNode();
    await vi.waitFor(() => expect(calls.order).toContain('migrate-start'));
    // Let anything wrongly started in the meantime show up.
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    expect(calls.order).toEqual(['tmp-cleanup', 'migrate-start']);
    finish();
    await started;
    await vi.waitFor(() => expect(calls.order).toEqual(expect.arrayContaining(['triggers', 'scheduler', 'cleanup'])));
    expect(calls.order.indexOf('migrate-end')).toBeLessThan(calls.order.indexOf('triggers'));
    expect(calls.order.indexOf('migrate-end')).toBeLessThan(calls.order.indexOf('scheduler'));
    expect(calls.order.indexOf('migrate-end')).toBeLessThan(calls.order.indexOf('cleanup'));
  });

  it('a migration that rejects only logs; the other parts still start', async () => {
    calls.migrate = () => Promise.reject(Object.assign(new Error('boom'), { name: 'TypeError' }));
    const { registerNode } = await import('@/instrumentation-node');
    await registerNode();
    await vi.waitFor(() => expect(calls.order).toEqual(expect.arrayContaining(['triggers', 'scheduler', 'cleanup'])));
    expect(warn).toHaveBeenCalledWith('[Kompatibilität] Datenübernahme nicht ausgeführt:', 'TypeError');
  });

  it('warns once at start when directory locks are unreliable, and still migrates', async () => {
    calls.lockReliable = false;
    const { registerNode } = await import('@/instrumentation-node');
    await registerNode();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Dateisperren auf dem Datenordner unzuverlässig'));
    expect(calls.order).toContain('migrate-end');
  });
});
