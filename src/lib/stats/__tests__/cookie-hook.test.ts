import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/browser/login', () => ({
  detectLoginState: vi.fn(),
}));
vi.mock('@/lib/browser/cdp', () => ({
  sleep: vi.fn().mockResolvedValue(undefined),
  cdpHttpGet: vi.fn(),
  createCdpClient: vi.fn(),
  openTargetSocket: vi.fn(async () => ({ close: vi.fn() })),
}));
vi.mock('@/lib/messaging/gateway', () => ({
  fetchUserId: vi.fn(),
  isAccessTokenExpired: vi.fn(),
}));
vi.mock('@/lib/messaging/browser-fetch', () => ({
  fetchUserIdInBrowser: vi.fn(),
}));
vi.mock('@/lib/ka/management-api', () => ({
  writeSessionFile: vi.fn(),
}));

import { detectLoginState } from '@/lib/browser/login';
import { cdpHttpGet, createCdpClient } from '@/lib/browser/cdp';
import { fetchUserId, isAccessTokenExpired } from '@/lib/messaging/gateway';
import { fetchUserIdInBrowser } from '@/lib/messaging/browser-fetch';
import { writeSessionFile } from '@/lib/ka/management-api';
import { hookCookiesAfterLogin } from '../cookie-hook';

const PAGE_TARGETS = [{ type: 'page', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/page/1', id: '1' }];

function cookieClient(cookies: Array<{ name: string; value: string; domain: string }>) {
  return vi.fn().mockResolvedValue({ id: 1, result: { cookies } });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchUserIdInBrowser).mockResolvedValue(null);
});

describe('hookCookiesAfterLogin', () => {
  it('saves cookies when login succeeds', async () => {
    const mockSend = cookieClient([
      { name: 'KAAS', value: 'abc123', domain: 'kleinanzeigen.de' },
      { name: 'foo', value: 'bar', domain: 'kleinanzeigen.de' },
      { name: 'other', value: 'val', domain: 'example.com' },
    ]);
    vi.mocked(cdpHttpGet).mockResolvedValue(PAGE_TARGETS);
    vi.mocked(createCdpClient).mockReturnValue({ send: mockSend, evaluate: vi.fn() });
    vi.mocked(detectLoginState).mockResolvedValue('logged_in');
    vi.mocked(fetchUserId).mockResolvedValue(42);
    vi.mocked(isAccessTokenExpired).mockReturnValue(false);

    await hookCookiesAfterLogin(9222, '/workspace');

    expect(mockSend).toHaveBeenCalledWith('Network.getAllCookies');
    // The jar keeps every attribute so the fallback browser can get the cookies back unchanged.
    expect(writeSessionFile).toHaveBeenCalledWith('/workspace', 'KAAS=abc123; foo=bar', 42, [
      { name: 'KAAS', value: 'abc123', domain: 'kleinanzeigen.de' },
      { name: 'foo', value: 'bar', domain: 'kleinanzeigen.de' },
    ]);
  });

  // Node's own fetch can be blocked by the bot protection; the browser's fingerprint passes.
  it('resolves the user id in the browser first and only then falls back to Node', async () => {
    vi.mocked(cdpHttpGet).mockResolvedValue(PAGE_TARGETS);
    vi.mocked(createCdpClient).mockReturnValue({ send: cookieClient([{ name: 'a', value: 'b', domain: 'kleinanzeigen.de' }]), evaluate: vi.fn() });
    vi.mocked(detectLoginState).mockResolvedValue('logged_in');
    vi.mocked(isAccessTokenExpired).mockReturnValue(false);
    vi.mocked(fetchUserIdInBrowser).mockResolvedValue(99);
    vi.mocked(fetchUserId).mockResolvedValue(null);

    await hookCookiesAfterLogin(9222, '/workspace');

    expect(fetchUserIdInBrowser).toHaveBeenCalledWith(9222, { navigate: false });
    expect(fetchUserId).not.toHaveBeenCalled();
    expect(writeSessionFile).toHaveBeenCalledWith('/workspace', 'a=b', 99, [{ name: 'a', value: 'b', domain: 'kleinanzeigen.de' }]);
  });

  it('falls back to the Node lookup when the browser gives no user id', async () => {
    vi.mocked(cdpHttpGet).mockResolvedValue(PAGE_TARGETS);
    vi.mocked(createCdpClient).mockReturnValue({ send: cookieClient([{ name: 'a', value: 'b', domain: 'kleinanzeigen.de' }]), evaluate: vi.fn() });
    vi.mocked(detectLoginState).mockResolvedValue('logged_in');
    vi.mocked(isAccessTokenExpired).mockReturnValue(false);
    vi.mocked(fetchUserId).mockResolvedValue(5);

    await hookCookiesAfterLogin(9222, '/workspace');

    expect(writeSessionFile).toHaveBeenCalledWith('/workspace', 'a=b', 5, [{ name: 'a', value: 'b', domain: 'kleinanzeigen.de' }]);
  });

  it('does nothing when never reaches logged_in within timeout', async () => {
    vi.mocked(cdpHttpGet).mockResolvedValue(PAGE_TARGETS);
    vi.mocked(createCdpClient).mockReturnValue({ send: vi.fn(), evaluate: vi.fn() });
    vi.mocked(detectLoginState).mockResolvedValue('login_page');

    await hookCookiesAfterLogin(9222, '/workspace');

    expect(writeSessionFile).not.toHaveBeenCalled();
  });

  it('does nothing when cookies are expired', async () => {
    vi.mocked(cdpHttpGet).mockResolvedValue(PAGE_TARGETS);
    vi.mocked(createCdpClient).mockReturnValue({ send: cookieClient([{ name: 'access_token', value: 'expired', domain: 'kleinanzeigen.de' }]), evaluate: vi.fn() });
    vi.mocked(detectLoginState).mockResolvedValue('logged_in');
    vi.mocked(fetchUserId).mockResolvedValue(42);
    vi.mocked(isAccessTokenExpired).mockReturnValue(true);

    await hookCookiesAfterLogin(9222, '/workspace');

    expect(writeSessionFile).not.toHaveBeenCalled();
  });

  it('filters out non-kleinanzeigen cookies', async () => {
    vi.mocked(cdpHttpGet).mockResolvedValue(PAGE_TARGETS);
    vi.mocked(createCdpClient).mockReturnValue({
      send: cookieClient([
        { name: 'session', value: 'abc', domain: 'kleinanzeigen.de' },
        { name: 'tracker', value: 'xyz', domain: 'google.com' },
      ]),
      evaluate: vi.fn(),
    });
    vi.mocked(detectLoginState).mockResolvedValue('logged_in');
    vi.mocked(fetchUserId).mockResolvedValue(7);
    vi.mocked(isAccessTokenExpired).mockReturnValue(false);

    await hookCookiesAfterLogin(9222, '/workspace');

    expect(writeSessionFile).toHaveBeenCalledWith('/workspace', 'session=abc', 7, [{ name: 'session', value: 'abc', domain: 'kleinanzeigen.de' }]);
  });
});
