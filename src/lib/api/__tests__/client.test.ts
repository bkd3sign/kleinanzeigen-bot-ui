import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installMemoryStorage } from '@/lib/pwa/__tests__/push-fakes';
import { tryRefreshToken, tryRefreshTokenDetailed } from '../client';

const answer = (status: number, body: unknown = {}) =>
  vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));

beforeEach(() => {
  installMemoryStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('tryRefreshTokenDetailed', () => {
  it('returns the new token, stores it and tells the app', async () => {
    vi.stubGlobal('fetch', answer(200, { token: 'fresh' }));
    const seen: string[] = [];
    const listener = (e: Event) => { seen.push((e as CustomEvent<string>).detail); };
    window.addEventListener('kb:token-refreshed', listener);
    expect(await tryRefreshTokenDetailed()).toEqual({ token: 'fresh' });
    window.removeEventListener('kb:token-refreshed', listener);
    expect(localStorage.getItem('token')).toBe('fresh');
    expect(seen).toEqual(['fresh']);
  });

  it('network error → { error: network }', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    expect(await tryRefreshTokenDetailed()).toEqual({ error: 'network' });
  });

  it('server error (restart, 5xx) → { error: network }', async () => {
    for (const status of [500, 502, 503]) {
      vi.stubGlobal('fetch', answer(status));
      expect(await tryRefreshTokenDetailed()).toEqual({ error: 'network' });
    }
  });

  it('401 → { error: invalid }', async () => {
    vi.stubGlobal('fetch', answer(401, { error: 'no cookie' }));
    expect(await tryRefreshTokenDetailed()).toEqual({ error: 'invalid' });
    vi.stubGlobal('fetch', answer(400));
    expect(await tryRefreshTokenDetailed()).toEqual({ error: 'invalid' });
  });

  it('an ok answer without a token is invalid', async () => {
    vi.stubGlobal('fetch', answer(200, {}));
    expect(await tryRefreshTokenDetailed()).toEqual({ error: 'invalid' });
  });

  it('concurrent callers share one request', async () => {
    const fetchFn = answer(200, { token: 'shared' });
    vi.stubGlobal('fetch', fetchFn);
    const [a, b, c] = await Promise.all([tryRefreshTokenDetailed(), tryRefreshToken(), tryRefreshTokenDetailed()]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ token: 'shared' });
    expect(b).toBe('shared');
    expect(c).toEqual({ token: 'shared' });
  });

  it('a failed refresh does not block the next one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await tryRefreshTokenDetailed()).toEqual({ error: 'network' });
    vi.stubGlobal('fetch', answer(200, { token: 'back' }));
    expect(await tryRefreshTokenDetailed()).toEqual({ token: 'back' });
  });
});

describe('tryRefreshToken', () => {
  it('tryRefreshToken wrapper still returns string | null', async () => {
    vi.stubGlobal('fetch', answer(200, { token: 'abc' }));
    expect(await tryRefreshToken()).toBe('abc');
    vi.stubGlobal('fetch', answer(401));
    expect(await tryRefreshToken()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await tryRefreshToken()).toBeNull();
  });
});
