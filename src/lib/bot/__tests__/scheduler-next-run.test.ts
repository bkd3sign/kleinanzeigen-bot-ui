import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('@/lib/bot/runner', () => ({ BOT_DIR: '/nonexistent-bot-dir' }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: vi.fn(), jobs: new Map() }));

import { getNextRun } from '../scheduler';

afterEach(() => {
  vi.useRealTimers();
});

describe('getNextRun', () => {
  it('handles hour steps (*/8) without "Invalid time value"', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 21, 9, 30));
    const next = new Date(getNextRun('0 */8 * * *')!);
    expect(next.getDate()).toBe(21);
    expect(next.getHours()).toBe(16);
    expect(next.getMinutes()).toBe(0);
  });

  it('handles day-of-month steps', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 21, 9, 30));
    const next = new Date(getNextRun('0 8 */3 * *')!);
    expect(next.getDate()).toBe(22); // */3 = 1, 4, …, 19, 22
    expect(next.getHours()).toBe(8);
  });

  it('returns undefined for invalid expressions', () => {
    expect(getNextRun('not a cron')).toBeUndefined();
  });
});
