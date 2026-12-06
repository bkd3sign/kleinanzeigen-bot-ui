import { describe, it, expect } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { localClock } from '@/lib/format-date';
import { readBlocked, describeBlocked } from '../blocked';
import { BLOCKED_MESSAGES } from '../blocked-messages';

describe('readBlocked', () => {
  it('reads the block of a 503 answer', () => {
    const blocked = { reason: 'profile-busy', owner: 'bot' };
    expect(readBlocked(new ApiError(503, 'x', { detail: 'x', blocked }))).toEqual(blocked);
  });

  it.each([
    ['a plain Error', new Error('x')],
    ['null', null],
    ['another status', new ApiError(500, 'x', { blocked: { reason: 'refused' } })],
    ['no body', new ApiError(503, 'x')],
    ['a body without blocked', new ApiError(503, 'x', { detail: 'x' })],
    ['an unknown reason', new ApiError(503, 'x', { blocked: { reason: 'other' } })],
    ['a non-object blocked', new ApiError(503, 'x', { blocked: 'refused' })],
  ])('returns null for %s', (_name, error) => {
    expect(readBlocked(error)).toBeNull();
  });
});

describe('describeBlocked', () => {
  it('names the owner of a busy browser, bot by default', () => {
    expect(describeBlocked({ reason: 'profile-busy', owner: 'login-window' }, 'd')).toBe(BLOCKED_MESSAGES['login-window']);
    expect(describeBlocked({ reason: 'profile-busy' }, 'd')).toBe(BLOCKED_MESSAGES.bot);
  });

  it('a refusal names the next attempt when known, else the server detail', () => {
    const retryAt = new Date(2026, 10, 27, 9, 7).getTime();
    expect(describeBlocked({ reason: 'refused', retryAt }, 'd')).toBe(`Kleinanzeigen lehnt den Abruf gerade ab. Neuer Versuch automatisch um ${localClock(retryAt)}.`);
    expect(describeBlocked({ reason: 'refused' }, 'server detail')).toBe('server detail');
  });
});
