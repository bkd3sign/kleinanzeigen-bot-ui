import { describe, it, expect, beforeEach } from 'vitest';
import { installMemoryStorage } from './push-fakes';
import { computeBadgeCount, pendingActions, readBadgeSources, writeBadgeSources, BADGE_SOURCES_KEY } from '../badge';
import type { BadgeSources } from '@/lib/push/types';

const ALL: BadgeSources = { messages: true, reviews: true, actions: true };

beforeEach(() => { installMemoryStorage(); });

describe('pendingActions (stale action badge)', () => {
  it('counts waiting_for_user jobs always', () => {
    expect(pendingActions([
      { status: 'waiting_for_user', started_at: '2026-11-28T08:00:00Z' },
      { status: 'completed', started_at: '2026-11-28T09:00:00Z' },
    ])).toBe(1);
  });

  it('counts a terminal mfa_required/login_required only for the latest job', () => {
    expect(pendingActions([
      { status: 'mfa_required', started_at: '2026-11-28T08:00:00Z' },
      { status: 'completed', started_at: '2026-11-28T09:00:00Z' },
    ])).toBe(0);
    expect(pendingActions([
      { status: 'completed', started_at: '2026-11-28T08:00:00Z' },
      { status: 'login_required', started_at: '2026-11-28T09:00:00Z' },
    ])).toBe(1);
  });

  it('is 0 without jobs', () => {
    expect(pendingActions([])).toBe(0);
  });
});

describe('computeBadgeCount', () => {
  const input = {
    unread: 3,
    reviews: 2,
    jobs: [{ status: 'waiting_for_user' as const, started_at: '2026-11-28T09:00:00Z' }],
  };

  it('client badge equals the server formula for the same data', () => {
    // Server: messages (unread) + reviews (pending) + actions (waiting + ended latest).
    expect(computeBadgeCount(input, ALL)).toBe(3 + 2 + 1);
  });

  it('unchecking a source lowers the number immediately', () => {
    expect(computeBadgeCount(input, { ...ALL, messages: false })).toBe(3);
    expect(computeBadgeCount(input, { ...ALL, reviews: false })).toBe(4);
    expect(computeBadgeCount(input, { ...ALL, actions: false })).toBe(5);
    expect(computeBadgeCount(input, { messages: false, reviews: false, actions: false })).toBe(0);
  });

  it('ignores negative and non-finite counts', () => {
    expect(computeBadgeCount({ unread: -2, reviews: Number.NaN, jobs: [] }, ALL)).toBe(0);
    expect(computeBadgeCount({ unread: 2.9, reviews: 0, jobs: [] }, ALL)).toBe(2);
  });
});

describe('badge sources storage', () => {
  it('defaults to everything and survives corrupt storage', () => {
    expect(readBadgeSources()).toEqual(ALL);
    localStorage.setItem(BADGE_SOURCES_KEY, '{nope');
    expect(readBadgeSources()).toEqual(ALL);
    localStorage.setItem(BADGE_SOURCES_KEY, JSON.stringify({ messages: 1 }));
    expect(readBadgeSources()).toEqual(ALL);
  });

  it('writes and reads the choice', () => {
    writeBadgeSources({ messages: false, reviews: true, actions: false });
    expect(readBadgeSources()).toEqual({ messages: false, reviews: true, actions: false });
  });
});
