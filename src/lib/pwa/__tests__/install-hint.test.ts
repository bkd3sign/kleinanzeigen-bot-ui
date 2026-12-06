import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installMemoryStorage } from './push-fakes';
import { dismissInstallHint, recordVisit, shouldShowInstallHint, snoozeInstallHint } from '../install-hint';

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
  installMemoryStorage();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-28T10:00:00'));
});

afterEach(() => vi.useRealTimers());

describe('install hint rules', () => {
  it('hidden on first visit, shown on the second day', () => {
    recordVisit();
    expect(shouldShowInstallHint()).toBe(false);
    vi.setSystemTime(Date.now() + DAY);
    recordVisit();
    expect(shouldShowInstallHint()).toBe(true);
  });

  it('counts a visit once per day', () => {
    expect(recordVisit()).toBe(1);
    expect(recordVisit()).toBe(1);
    vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);
    expect(recordVisit()).toBe(1);
    vi.setSystemTime(Date.now() + DAY);
    expect(recordVisit()).toBe(2);
  });

  it('Später hides for 14 days, shows again on day 15', () => {
    recordVisit();
    vi.setSystemTime(Date.now() + DAY);
    recordVisit();
    snoozeInstallHint();
    expect(shouldShowInstallHint()).toBe(false);
    vi.setSystemTime(Date.now() + 13 * DAY);
    expect(shouldShowInstallHint()).toBe(false);
    vi.setSystemTime(Date.now() + DAY + 1);
    expect(shouldShowInstallHint()).toBe(true);
  });

  it('Nicht mehr anzeigen hides forever', () => {
    recordVisit();
    vi.setSystemTime(Date.now() + DAY);
    recordVisit();
    dismissInstallHint();
    vi.setSystemTime(Date.now() + 400 * DAY);
    recordVisit();
    expect(shouldShowInstallHint()).toBe(false);
  });

  it('survives a corrupt visit counter', () => {
    localStorage.setItem('pwa-visits', 'garbage');
    expect(shouldShowInstallHint()).toBe(false);
    expect(recordVisit()).toBe(1);
  });
});
