import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { cdp } = vi.hoisted(() => ({
  cdp: {
    targets: [] as Array<{ id: string; type: string; url: string; title?: string }>,
    sent: [] as Array<{ method: string; params: Record<string, unknown> }>,
    cookies: [] as Array<{ name: string; domain: string; path: string }>,
    navigateError: undefined as string | undefined,
    navigateErrors: undefined as Array<string | undefined> | undefined,
    openGate: undefined as Promise<void> | undefined,
    sockets: [] as Array<{ handlers: Array<(d: Buffer) => void>; sent: string[]; readyState: number; close: () => void; emit: (m: object) => void }>,
  },
}));

vi.mock('../cdp', () => ({
  cdpHttpGet: async () => cdp.targets,
  openPageSocket: async () => ({ close() {} }),
  openTargetSocket: async () => {
    await cdp.openGate;
    const sock = {
      handlers: [] as Array<(d: Buffer) => void>,
      sent: [] as string[],
      readyState: 1,
      on(_e: string, h: (d: Buffer) => void) { sock.handlers.push(h); },
      send(s: string) { sock.sent.push(s); },
      close() { sock.readyState = 3; },
      emit(m: object) { for (const h of sock.handlers) h(Buffer.from(JSON.stringify(m))); },
    };
    cdp.sockets.push(sock);
    return sock;
  },
  createCdpClient: () => ({
    send: async (method: string, params: Record<string, unknown> = {}) => {
      cdp.sent.push({ method, params });
      if (method === 'Network.getAllCookies') return { result: { cookies: cdp.cookies } };
      if (method === 'Page.navigate') return { result: { errorText: cdp.navigateErrors ? cdp.navigateErrors.shift() : cdp.navigateError } };
      return { result: {} };
    },
  }),
}));

import { LoginLoopDetector, clearKleinanzeigenSiteData, resetLoginAfterLoop, watchLoginLoop } from '../login-loop';

const START = 'https://www.kleinanzeigen.de/m-einloggen-sso.html';

beforeEach(() => {
  cdp.targets = [];
  cdp.sent = [];
  cdp.cookies = [];
  cdp.navigateError = undefined;
  cdp.navigateErrors = undefined;
  cdp.sockets = [];
});

describe('LoginLoopDetector', () => {
  it('recognises the redirect error from the network layer', () => {
    expect(new LoginLoopDetector().onLoadingFailed('net::ERR_TOO_MANY_REDIRECTS')).toBe('redirects');
    expect(new LoginLoopDetector().onLoadingFailed('net::ERR_INTERNET_DISCONNECTED')).toBeNull();
  });

  it('reports a Chrome error page titled with the Kleinanzeigen host once as a possible loop (needs a probe)', () => {
    const d = new LoginLoopDetector();
    expect(d.onTarget('chrome-error://chromewebdata/', 'login.kleinanzeigen.de')).toBe('error-page');
    // Still the same error page: nothing new to probe.
    expect(d.onTarget('chrome-error://chromewebdata/', 'login.kleinanzeigen.de')).toBeNull();
    // Left it, failed again: reported again.
    expect(d.onTarget('https://login.kleinanzeigen.de/u/login', 'Anmelden')).toBeNull();
    expect(d.onTarget('chrome-error://chromewebdata/', 'login.kleinanzeigen.de')).toBe('error-page');
    expect(new LoginLoopDetector().onTarget('chrome-error://chromewebdata/', 'example.org')).toBeNull();
  });

  it('counts repeated navigations to the login host inside a short window', () => {
    let now = 0;
    const d = new LoginLoopDetector(() => now);
    const login = 'https://login.kleinanzeigen.de/authorize?x=1';
    for (let i = 0; i < 7; i++) { now += 1000; expect(d.onNavigated(login)).toBeNull(); }
    now += 1000;
    expect(d.onNavigated(login)).toBe('redirects');
  });

  it('forgets the navigation history on resetNavigations(), keeping only the error-page state', () => {
    let now = 0;
    const d = new LoginLoopDetector(() => now);
    const login = 'https://login.kleinanzeigen.de/authorize?x=1';
    for (let i = 0; i < 7; i++) { now += 1000; d.onNavigated(login); }
    expect(d.onTarget('chrome-error://chromewebdata/', 'login.kleinanzeigen.de')).toBe('error-page');
    d.resetNavigations();
    now += 1000;
    expect(d.onNavigated(login)).toBeNull(); // 7 before + 1 after the reset is no loop
    expect(d.onTarget('chrome-error://chromewebdata/', 'login.kleinanzeigen.de')).toBeNull(); // still the same error page
  });

  it('does not count a slow, normal login (steps far apart) or other hosts', () => {
    let now = 0;
    const d = new LoginLoopDetector(() => now);
    for (let i = 0; i < 20; i++) { now += 10_000; expect(d.onNavigated('https://login.kleinanzeigen.de/u/login')).toBeNull(); }
    for (let i = 0; i < 20; i++) expect(d.onNavigated('https://www.kleinanzeigen.de/')).toBeNull();
  });
});

describe('clearKleinanzeigenSiteData', () => {
  it('clears storage of both origins and deletes only Kleinanzeigen/Auth0 cookies', async () => {
    cdp.cookies = [
      { name: 'auth0', domain: 'login.kleinanzeigen.de', path: '/' },
      { name: 'KAAS', domain: '.kleinanzeigen.de', path: '/' },
      { name: 'other', domain: '.example.com', path: '/' },
    ];
    const n = await clearKleinanzeigenSiteData(9300);
    expect(n).toBe(2);
    const origins = cdp.sent.filter((s) => s.method === 'Storage.clearDataForOrigin').map((s) => s.params.origin);
    expect(origins).toEqual(['https://www.kleinanzeigen.de', 'https://login.kleinanzeigen.de']);
    const deleted = cdp.sent.filter((s) => s.method === 'Network.deleteCookies').map((s) => s.params);
    expect(deleted).toEqual([
      { name: 'auth0', domain: 'login.kleinanzeigen.de', path: '/' },
      { name: 'KAAS', domain: '.kleinanzeigen.de', path: '/' },
    ]);
  });
});

describe('resetLoginAfterLoop', () => {
  it('clears the site data and reloads the start page once for a certain loop', async () => {
    expect(await resetLoginAfterLoop(9300, START, 'redirects')).toBe('reset');
    const methods = cdp.sent.map((s) => s.method);
    expect(methods).toContain('Storage.clearDataForOrigin');
    expect(cdp.sent.filter((s) => s.method === 'Page.navigate')).toEqual([{ method: 'Page.navigate', params: { url: START } }]);
  });

  it('probes an error page first and leaves the login alone when it is not a redirect loop (e.g. offline)', async () => {
    cdp.navigateError = 'net::ERR_INTERNET_DISCONNECTED';
    expect(await resetLoginAfterLoop(9300, START, 'error-page')).toBe('skipped');
    expect(cdp.sent.map((s) => s.method)).not.toContain('Storage.clearDataForOrigin');
  });

  it('confirms an error page by the probe and then resets', async () => {
    // The probe loops; after the reset the reload works.
    cdp.navigateErrors = ['net::ERR_TOO_MANY_REDIRECTS', undefined];
    expect(await resetLoginAfterLoop(9300, START, 'error-page')).toBe('reset');
    expect(cdp.sent.map((s) => s.method)).toContain('Storage.clearDataForOrigin');
  });

  // The reset did not cure it: the answer says so, so the caller does not have to wait for another event.
  it('reports when the reload after the reset fails with the redirect error again', async () => {
    cdp.navigateError = 'net::ERR_TOO_MANY_REDIRECTS';
    expect(await resetLoginAfterLoop(9300, START, 'redirects')).toBe('still-looping');
  });
});

describe('watchLoginLoop', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const normal = [{ id: 'p1', type: 'page', url: 'https://login.kleinanzeigen.de/u/login', title: 'Anmelden' }];
  const errorPage = [{ id: 'p1', type: 'page', url: 'chrome-error://chromewebdata/', title: 'login.kleinanzeigen.de' }];

  /** Attach the watcher to a normal page and answer its frame-tree request, so the main frame is known. */
  async function attached(onLoop: (r: string) => void) {
    cdp.targets = normal;
    const stop = watchLoginLoop(9300, onLoop, { intervalMs: 100 });
    await vi.advanceTimersByTimeAsync(150);
    expect(cdp.sockets).toHaveLength(1);
    cdp.sockets[0].emit({ id: 3, result: { frameTree: { frame: { id: 'main' } } } });
    return stop;
  }
  const documentRequest = (requestId: string, frameId: string, type = 'Document') =>
    ({ method: 'Network.requestWillBeSent', params: { requestId, frameId, type } });
  const failed = (requestId: string) =>
    ({ method: 'Network.loadingFailed', params: { requestId, errorText: 'net::ERR_TOO_MANY_REDIRECTS' } });

  it('fires once with the reason when the page ends on a Chrome error page', async () => {
    const onLoop = vi.fn();
    cdp.targets = errorPage;
    const stop = watchLoginLoop(9300, onLoop, { intervalMs: 100 });
    await vi.advanceTimersByTimeAsync(350);
    expect(onLoop).toHaveBeenCalledTimes(1);
    expect(onLoop).toHaveBeenCalledWith('error-page');
    stop();
  });

  // A lasting error page (offline, blocked) must not be probed again and again: the caller re-arms the
  // watcher with the same detector after the probe, which only reports a NEW error page.
  it('reports a persistent error page once, even when the watcher is armed again after the probe', async () => {
    const onLoop = vi.fn();
    const detector = new LoginLoopDetector();
    cdp.targets = errorPage;
    watchLoginLoop(9300, onLoop, { intervalMs: 100, detector });
    await vi.advanceTimersByTimeAsync(250);
    expect(onLoop).toHaveBeenCalledTimes(1);

    const stop = watchLoginLoop(9300, onLoop, { intervalMs: 100, detector });
    await vi.advanceTimersByTimeAsync(2000);
    expect(onLoop).toHaveBeenCalledTimes(1);

    // The tab leaves the error page and later fails again: a new error page is reported.
    cdp.targets = normal;
    await vi.advanceTimersByTimeAsync(300);
    cdp.targets = errorPage;
    await vi.advanceTimersByTimeAsync(300);
    expect(onLoop).toHaveBeenCalledTimes(2);
    stop();
  });

  it('fires when the MAIN frame document fails with ERR_TOO_MANY_REDIRECTS', async () => {
    const onLoop = vi.fn();
    const stop = await attached(onLoop);
    expect(cdp.sockets[0].sent.join('')).toContain('Network.enable');
    cdp.sockets[0].emit(documentRequest('r1', 'main'));
    cdp.sockets[0].emit(failed('r1'));
    expect(onLoop).toHaveBeenCalledWith('redirects');
    stop();
  });

  // Images, scripts and third-party iframes fail with redirect errors now and then: no loop, no reset.
  it('ignores a redirect failure of a sub-request or of another frame', async () => {
    const onLoop = vi.fn();
    const stop = await attached(onLoop);
    cdp.sockets[0].emit(documentRequest('img', 'main', 'Image'));
    cdp.sockets[0].emit(failed('img'));
    cdp.sockets[0].emit(documentRequest('ad', 'ad-frame'));
    cdp.sockets[0].emit(failed('ad'));
    cdp.sockets[0].emit(failed('never-seen'));
    expect(onLoop).not.toHaveBeenCalled();
    stop();
  });

  it('stays quiet on a normal page and stops watching on stop()', async () => {
    const onLoop = vi.fn();
    cdp.targets = [{ id: 'p1', type: 'page', url: 'https://www.kleinanzeigen.de/', title: 'Kleinanzeigen' }];
    const stop = watchLoginLoop(9300, onLoop, { intervalMs: 100 });
    await vi.advanceTimersByTimeAsync(500);
    expect(onLoop).not.toHaveBeenCalled();
    stop();
    cdp.targets = errorPage;
    await vi.advanceTimersByTimeAsync(500);
    expect(onLoop).not.toHaveBeenCalled();
  });

  it('closes a socket that finished connecting after stop()', async () => {
    const gate = Promise.withResolvers<void>();
    cdp.openGate = gate.promise;
    cdp.targets = normal;
    const stop = watchLoginLoop(9300, vi.fn(), { intervalMs: 100 });
    await vi.advanceTimersByTimeAsync(150); // attach is waiting for the connection
    stop();
    gate.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(cdp.sockets).toHaveLength(1);
    expect(cdp.sockets[0].readyState).toBe(3);
  });
});
