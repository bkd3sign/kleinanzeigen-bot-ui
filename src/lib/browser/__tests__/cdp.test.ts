import { describe, it, expect, vi, afterEach } from 'vitest';
import { sleep, waitForCondition, cdpHttpGet, waitForCdp, openOnlyTab } from '../cdp';

afterEach(() => vi.restoreAllMocks());

describe('sleep', () => {
  it('resolves after delay', async () => {
    const start = Date.now();
    await sleep(50);
    expect(Date.now() - start).toBeGreaterThanOrEqual(40);
  });
});

describe('waitForCondition', () => {
  it('returns true when condition met', async () => {
    let count = 0;
    const result = await waitForCondition(async () => ++count >= 2, 2000);
    expect(result).toBe(true);
  });
  it('returns false on timeout', async () => {
    const result = await waitForCondition(async () => false, 200);
    expect(result).toBe(false);
  });
  it('handles check() throwing without crashing', async () => {
    let calls = 0;
    const result = await waitForCondition(async () => {
      calls++;
      if (calls < 3) throw new Error('transient');
      return true;
    }, 2000);
    expect(result).toBe(true);
  });
});

describe('cdpHttpGet', () => {
  it('returns parsed JSON on success', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools' }),
    } as Response);
    const result = await cdpHttpGet<{ webSocketDebuggerUrl: string }>(9222, '/json/version');
    expect(result.webSocketDebuggerUrl).toContain('devtools');
  });

  it('throws on non-ok HTTP response', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      status: 404,
    } as Response);
    await expect(cdpHttpGet(9222, '/json/version')).rejects.toThrow('CDP HTTP 404');
  });

  it('constructs the correct URL', async () => {
    const spy = vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({}),
    } as Response);
    await cdpHttpGet(9223, '/json');
    expect(spy).toHaveBeenCalledWith('http://127.0.0.1:9223/json');
  });
});

describe('waitForCdp', () => {
  it('resolves immediately when CDP is ready', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => ({}) } as Response);
    await expect(waitForCdp(9222, 5000)).resolves.toBeUndefined();
  });

  it('retries on failure and resolves when ready', async () => {
    let calls = 0;
    vi.spyOn(global, 'fetch').mockImplementation(async () => {
      calls++;
      if (calls < 3) throw new Error('not ready');
      return { ok: true, json: async () => ({}) } as Response;
    });
    await expect(waitForCdp(9222, 5000)).resolves.toBeUndefined();
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it('throws when timeout expires', async () => {
    vi.spyOn(global, 'fetch').mockRejectedValue(new Error('refused'));
    await expect(waitForCdp(9999, 200)).rejects.toThrow('Chromium CDP nicht erreichbar');
  }, 3000);
});

describe('openOnlyTab', () => {
  const START = 'https://www.kleinanzeigen.de/m-einloggen-sso.html';
  // The restored tabs of the last run, the blank start tab and the tab we opened — whose URL has ALREADY
  // changed by a redirect (the case a URL match on the start page misses).
  const tabs = [
    { id: 'restored-1', type: 'page', url: 'https://login.kleinanzeigen.de/u/login?state=old' },
    { id: 'blank', type: 'page', url: 'about:blank' },
    { id: 'ours', type: 'page', url: 'https://login.kleinanzeigen.de/u/login?state=fresh' },
    { id: 'worker', type: 'service_worker', url: 'https://www.kleinanzeigen.de/sw.js' },
  ];

  function mockCdp(opts: { putOk?: boolean; list?: typeof tabs } = {}) {
    const calls: Array<{ method: string; url: string }> = [];
    vi.spyOn(global, 'fetch').mockImplementation((async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      if (url.includes('/json/new')) {
        const ok = method === 'PUT' ? opts.putOk !== false : true;
        return { ok, status: ok ? 200 : 405, json: async () => ({ id: 'ours', type: 'page', url: START }) } as Response;
      }
      if (url.endsWith('/json')) return { ok: true, json: async () => opts.list ?? tabs } as Response;
      return { ok: true } as Response;
    }) as typeof fetch);
    return calls;
  }
  const closed = (calls: Array<{ url: string }>) => calls.map((c) => c.url.match(/\/json\/close\/(.+)$/)?.[1]).filter(Boolean);

  it('opens the start URL once and closes every other tab, whatever the tab URLs are by now', async () => {
    const calls = mockCdp();
    await openOnlyTab(9300, START);
    const opened = calls.filter((c) => c.url.includes('/json/new'));
    expect(opened).toHaveLength(1);
    expect(opened[0].method).toBe('PUT');
    expect(decodeURIComponent(opened[0].url)).toContain(START);
    expect(closed(calls)).toEqual(['restored-1', 'blank']);
  });

  it('falls back to GET when this Chromium does not accept PUT on /json/new', async () => {
    const calls = mockCdp({ putOk: false });
    await openOnlyTab(9300, START);
    expect(calls.filter((c) => c.url.includes('/json/new')).map((c) => c.method)).toEqual(['PUT', 'GET']);
    expect(closed(calls)).toEqual(['restored-1', 'blank']);
  });

  it('throws when the start tab cannot be opened (the kiosk must not show the wrong page)', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 500, json: async () => ({}) } as Response);
    await expect(openOnlyTab(9300, START)).rejects.toThrow();
  });
});
