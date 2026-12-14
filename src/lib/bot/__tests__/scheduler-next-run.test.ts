import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { protectionOn } from '@/lib/publish-throttle/__tests__/protection';

vi.mock('@/lib/bot/runner', () => ({ BOT_DIR: '/nonexistent-bot-dir' }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: vi.fn(), jobs: new Map() }));

import { getNextRun } from '../scheduler';
import { APP_TIMEZONE } from '@/lib/time-zone';

let dir: string;
const prevBotDir = process.env.BOT_DIR;
const prevTz = process.env.TZ;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'next-run-'));
  process.env.BOT_DIR = dir;
  protectionOn(dir);
});

afterEach(() => {
  vi.useRealTimers();
  if (prevBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = prevBotDir;
  if (prevTz === undefined) delete process.env.TZ;
  else process.env.TZ = prevTz;
  fs.rmSync(dir, { recursive: true, force: true });
});

// Wall-clock parts of an instant in the app's zone, whatever the machine's own zone is.
function berlinParts(iso: string): { day: number; hour: number; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: APP_TIMEZONE, day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, Number(p.value)]),
  );
  return { day: parts.day, hour: parts.hour, minute: parts.minute };
}

describe('getNextRun', () => {
  // 21.11.2026 09:30 in Europe/Berlin (CET)
  const NOW = new Date('2026-11-21T08:30:00Z');

  it('handles hour steps (*/8) without "Invalid time value"', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    expect(berlinParts(getNextRun('0 */8 * * *')!)).toEqual({ day: 21, hour: 16, minute: 0 });
  });

  it('handles day-of-month steps', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    // */3 = 1, 4, …, 19, 22
    expect(berlinParts(getNextRun('0 8 */3 * *')!)).toMatchObject({ day: 22, hour: 8 });
  });

  it('returns undefined for invalid expressions', () => {
    expect(getNextRun('not a cron')).toBeUndefined();
  });
});

describe('getNextRun and the time zone of the schedules', () => {
  const NOW = new Date('2026-11-21T08:30:00Z');

  it('reads the cron in Europe/Berlin while the protection is on and in the server zone while it is off', () => {
    process.env.TZ = 'Pacific/Auckland';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    // 06:00 Berlin (CET) = 05:00 UTC, 06:00 Auckland (NZDT) = 17:00 UTC the day before.
    expect(getNextRun('0 6 * * *')).toBe('2026-11-22T05:00:00.000Z');
    protectionOn(dir, { enabled: false });
    expect(getNextRun('0 6 * * *')).toBe('2026-11-21T17:00:00.000Z');
  });
});
