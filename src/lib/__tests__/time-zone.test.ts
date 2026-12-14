import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { protectionOn } from '@/lib/publish-throttle/__tests__/protection';

const { schedule, createTask } = vi.hoisted(() => ({
  schedule: vi.fn(() => ({ stop: vi.fn() })),
  createTask: vi.fn(() => ({ getNextRuns: () => [new Date('2026-12-14T08:00:00Z')], destroy: vi.fn() })),
}));

// A zone that is none of the app's defaults: anything still hard-coded would show up as Berlin or the system zone.
vi.mock('@/lib/time-zone', () => ({ APP_TIMEZONE: 'Asia/Tokyo' }));
vi.mock('node-cron', () => ({ default: { schedule, createTask, validate: () => true } }));
vi.mock('@/lib/bot/runner', () => ({ BOT_DIR: '/nonexistent-bot-dir' }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: vi.fn(), jobs: new Map() }));
vi.mock('@/lib/messaging/gateway', () => ({ initMessaging: vi.fn() }));
vi.mock('@/lib/push/messaging-watch', () => ({ startMessagingWatch: vi.fn() }));
vi.mock('@/lib/push/expiry-check', () => ({ checkExpiringAds: vi.fn(async () => {}) }));
vi.mock('@/lib/push/gui-update-check', () => ({ checkGuiUpdate: vi.fn(async () => {}) }));

let dir: string;
const prevBotDir = process.env.BOT_DIR;

beforeEach(() => {
  schedule.mockClear();
  createTask.mockClear();
  delete (globalThis as { __pushTriggersStarted?: unknown }).__pushTriggersStarted;
  delete (globalThis as { __cleanupCronStarted?: unknown }).__cleanupCronStarted;
  // The schedules read their cron in the app's zone only while the publish protection is on.
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'time-zone-'));
  process.env.BOT_DIR = dir;
  protectionOn(dir);
});

afterEach(() => {
  if (prevBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = prevBotDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('one app time zone', () => {
  it('the scheduler, the push triggers, the cleanup and the time formatter all use APP_TIMEZONE', async () => {
    const { getNextRun } = await import('@/lib/bot/scheduler');
    getNextRun('0 6 * * *');
    expect(createTask.mock.calls[0]).toEqual(['0 6 * * *', expect.any(Function), { timezone: 'Asia/Tokyo' }]);

    const { startPushTriggers } = await import('@/lib/push/triggers');
    startPushTriggers();
    const { startDailyCleanup } = await import('@/lib/maintenance/cleanup');
    startDailyCleanup();
    expect(schedule.mock.calls.map((c) => (c as unknown[])[2])).toEqual([
      { timezone: 'Asia/Tokyo' },
      { timezone: 'Asia/Tokyo' },
      { timezone: 'Asia/Tokyo' },
      { timezone: 'Asia/Tokyo' },
    ]);

    const { formatTimeBerlin } = await import('@/lib/format-date');
    expect(formatTimeBerlin(new Date('2026-12-14T08:00:00Z'))).toBe('17:00');
  });
});

describe('the schedules\' time zone with the publish protection off', () => {
  it('reads the cron in the server\'s own zone', async () => {
    protectionOn(dir, { enabled: false });
    const { getNextRun } = await import('@/lib/bot/scheduler');
    getNextRun('0 6 * * *');
    expect((createTask.mock.calls[0] as unknown[])[2]).toEqual({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  });
});
