import { describe, it, expect, vi, beforeEach } from 'vitest';

const { cdp } = vi.hoisted(() => ({
  cdp: {
    targets: [] as Array<{ id: string; type: string; url: string }>,
    sent: [] as Array<{ method: string; params: Record<string, unknown> }>,
    evaluateValue: undefined as unknown,
    evaluateError: undefined as Error | undefined,
  },
}));

vi.mock('@/lib/browser/cdp', () => ({
  openTargetSocket: async () => ({ close() {} }),
  cdpHttpGet: async () => cdp.targets,
  sleep: async () => {},
  createCdpClient: () => ({
    send: async (method: string, params: Record<string, unknown> = {}) => {
      cdp.sent.push({ method, params });
      if (method === 'Runtime.evaluate') {
        const expr = String(params.expression);
        // The navigation wait asks for location.origin; answer as if the page arrived on KA.
        if (expr === 'location.origin') return { result: { result: { value: 'https://www.kleinanzeigen.de' } } };
        if (cdp.evaluateError) throw cdp.evaluateError;
        return { result: { result: { value: cdp.evaluateValue } } };
      }
      return { result: {} };
    },
  }),
}));

import { fetchInBrowser, fetchUserIdInBrowser, setBrowserCookies, pickKaPage, BrowserFetchOutcomeUnknownError } from '../browser-fetch';

beforeEach(() => {
  cdp.sent = [];
  cdp.targets = [];
  cdp.evaluateValue = undefined;
  cdp.evaluateError = undefined;
});

describe('pickKaPage', () => {
  it('only accepts a page on www.kleinanzeigen.de (the origin the gateway API accepts)', () => {
    expect(pickKaPage([
      { id: 'a', type: 'page', url: 'about:blank' },
      { id: 'b', type: 'page', url: 'https://login.kleinanzeigen.de/u/login' },
      { id: 'c', type: 'page', url: 'https://www.kleinanzeigen.de/m-meine-anzeigen.html' },
    ])?.id).toBe('c');
    expect(pickKaPage([{ id: 'a', type: 'page', url: 'about:blank' }])).toBeUndefined();
  });
});

describe('fetchInBrowser', () => {
  it('runs the request inside the Kleinanzeigen tab with the browser cookies', async () => {
    cdp.targets = [{ id: 'c', type: 'page', url: 'https://www.kleinanzeigen.de/' }];
    cdp.evaluateValue = { status: 200, statusText: 'OK', body: '{"ok":true}' };
    const res = await fetchInBrowser(9300, 'https://gateway.kleinanzeigen.de/x', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}' }, { navigate: false });
    expect(res).toEqual({ status: 200, statusText: 'OK', body: '{"ok":true}' });
    const evalCall = cdp.sent.find((c) => c.method === 'Runtime.evaluate' && String(c.params.expression).startsWith('fetch('));
    expect(evalCall?.params).toMatchObject({ awaitPromise: true, returnByValue: true });
    expect(String(evalCall?.params.expression)).toContain("credentials: 'include'");
  });

  // A user's VNC tab must never be navigated away from what they are doing.
  it('gives up without a Kleinanzeigen tab unless it may steer its own browser there', async () => {
    cdp.targets = [{ id: 'a', type: 'page', url: 'about:blank' }];
    expect(await fetchInBrowser(9300, 'https://gateway.kleinanzeigen.de/x', {}, { navigate: false })).toBeNull();
    expect(cdp.sent.some((c) => c.method === 'Page.navigate')).toBe(false);

    cdp.evaluateValue = { status: 200, statusText: 'OK', body: '{}' };
    expect(await fetchInBrowser(9300, 'https://gateway.kleinanzeigen.de/x', {}, { navigate: true })).not.toBeNull();
    expect(cdp.sent.find((c) => c.method === 'Page.navigate')?.params).toEqual({ url: 'https://www.kleinanzeigen.de/' });
  });

  describe('after the in-page fetch was dispatched', () => {
    const post = { method: 'POST', body: '{"a":1}' };
    const url = 'https://gateway.kleinanzeigen.de/x';

    it('throws "outcome unknown" when the evaluate fails (e.g. CDP timeout)', async () => {
      cdp.targets = [{ id: 'c', type: 'page', url: 'https://www.kleinanzeigen.de/' }];
      cdp.evaluateError = new Error('CDP timeout');
      await expect(fetchInBrowser(9300, url, post, { navigate: false })).rejects.toBeInstanceOf(BrowserFetchOutcomeUnknownError);
    });

    it('throws "outcome unknown" when the evaluate returns no valid value', async () => {
      cdp.targets = [{ id: 'c', type: 'page', url: 'https://www.kleinanzeigen.de/' }];
      cdp.evaluateValue = undefined;
      await expect(fetchInBrowser(9300, url, post, { navigate: false })).rejects.toBeInstanceOf(BrowserFetchOutcomeUnknownError);
    });

    it('still returns null for failures before dispatch', async () => {
      cdp.targets = [];
      expect(await fetchInBrowser(9300, url, post, { navigate: true })).toBeNull();
    });

    it('answers a user id lookup with null instead of throwing', async () => {
      cdp.targets = [{ id: 'c', type: 'page', url: 'https://www.kleinanzeigen.de/' }];
      cdp.evaluateError = new Error('CDP timeout');
      expect(await fetchUserIdInBrowser(9300, { navigate: false })).toBeNull();
    });
  });

  it('reads the user id from the profile endpoint', async () => {
    cdp.targets = [{ id: 'c', type: 'page', url: 'https://www.kleinanzeigen.de/' }];
    cdp.evaluateValue = { status: 200, statusText: 'OK', body: '{"userId":"12345"}' };
    expect(await fetchUserIdInBrowser(9300, { navigate: false })).toBe(12345);
    cdp.evaluateValue = { status: 401, statusText: 'Unauthorized', body: '' };
    expect(await fetchUserIdInBrowser(9300, { navigate: false })).toBeNull();
  });
});

describe('setBrowserCookies', () => {
  it('re-sets the saved cookies with their own host, path and flags (host-only stays host-only)', async () => {
    cdp.targets = [{ id: 'c', type: 'page', url: 'about:blank' }];
    const ok = await setBrowserCookies(9300, [
      { name: 'auth0', value: 'a', domain: 'login.kleinanzeigen.de', path: '/', secure: true, httpOnly: true },
      { name: 'KAAS', value: 'k', domain: '.kleinanzeigen.de', path: '/', secure: true },
    ]);
    expect(ok).toBe(true);
    const call = cdp.sent.find((s) => s.method === 'Network.setCookies');
    const cookies = call?.params.cookies as Array<Record<string, unknown>>;
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toMatchObject({ name: 'auth0', url: 'https://login.kleinanzeigen.de/', httpOnly: true });
    expect(cookies[0]).not.toHaveProperty('domain');
    expect(cookies[1]).toMatchObject({ name: 'KAAS', domain: '.kleinanzeigen.de' });
  });

  it('does nothing without cookies', async () => {
    expect(await setBrowserCookies(9300, [])).toBe(false);
    expect(cdp.sent).toHaveLength(0);
  });
});
