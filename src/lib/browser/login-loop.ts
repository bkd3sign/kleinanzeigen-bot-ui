import type WebSocket from 'ws';
import { cdpHttpGet, createCdpClient, openPageSocket, openTargetSocket, type CdpClient } from './cdp';
import { kleinanzeigenCookies, KA_ORIGINS } from './cookies';

/**
 * Self-heal for the VNC login browser: Kleinanzeigen's Auth0 login can send the browser in a redirect circle when the profile holds a half
 * login (cookies of two Auth0 sessions), shown as "zu oft weitergeleitet" (ERR_TOO_MANY_REDIRECTS). Detects that state, clears only
 * Kleinanzeigen/Auth0 site data and reloads.
 */

/** 'redirects' = the network layer reported it (certain); 'error-page' = a Chrome error page for a Kleinanzeigen host (needs a probe). */
export type LoginLoopReason = 'redirects' | 'error-page';

const LOGIN_HOST = /^https?:\/\/login\.kleinanzeigen\.de\//i;
// A manual login passes the login host ~4-6 times, seconds apart; a loop does it many times a second.
const NAVIGATION_WINDOW_MS = 30_000;
const NAVIGATION_LIMIT = 8;

export class LoginLoopDetector {
  private loginNavigations: number[] = [];
  private inErrorPage = false;

  constructor(private readonly now: () => number = Date.now) {}

  /** The network layer gave up on a load. */
  onLoadingFailed(errorText: string): LoginLoopReason | null {
    return /ERR_TOO_MANY_REDIRECTS/.test(errorText) ? 'redirects' : null;
  }

  /**
   * The page the browser currently shows (from the DevTools target list). Reports an error page once;
   * a lasting one is not reported again until the tab has left it.
   */
  onTarget(url: string, title = ''): LoginLoopReason | null {
    const errorPage = url.startsWith('chrome-error://') && /kleinanzeigen\.de/i.test(title);
    const fresh = errorPage && !this.inErrorPage;
    this.inErrorPage = errorPage;
    return fresh ? 'error-page' : null;
  }

  /** A main-frame navigation; many to the login host in a short time is a loop even without an error page. */
  onNavigated(url: string): LoginLoopReason | null {
    if (!LOGIN_HOST.test(url)) return null;
    const now = this.now();
    this.loginNavigations = this.loginNavigations.filter((t) => now - t < NAVIGATION_WINDOW_MS);
    this.loginNavigations.push(now);
    return this.loginNavigations.length >= NAVIGATION_LIMIT ? 'redirects' : null;
  }

  /** Forget the counted navigations (after a reset the old ones say nothing about the new attempt); the error-page state stays. */
  resetNavigations(): void {
    this.loginNavigations = [];
  }
}

/** Delete the storage and cookies of Kleinanzeigen and its Auth0 login host; returns the number of cookies removed. */
async function clearSiteData(client: CdpClient): Promise<number> {
  for (const origin of KA_ORIGINS) {
    await client.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
  }
  const all = await client.send('Network.getAllCookies');
  const cookies = kleinanzeigenCookies(all.result?.cookies ?? []);
  for (const c of cookies) {
    await client.send('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path });
  }
  return cookies.length;
}

export async function clearKleinanzeigenSiteData(port: number): Promise<number> {
  const ws = await openPageSocket(port);
  try {
    return await clearSiteData(createCdpClient(ws));
  } finally {
    try { ws.close(); } catch { /* fine */ }
  }
}

/** What a reset did: nothing (`skipped`), cleared and reloaded fine (`reset`), or the reload looped again (`still-looping`). */
export type ResetOutcome = 'skipped' | 'reset' | 'still-looping';

/**
 * Reset the login after a detected loop and reload the start page once. A Chrome error page alone may be an outage, so only a redirect error on
 * the start page confirms the loop (else `skipped`, nothing cleared). A redirect error after the reload answers `still-looping`.
 */
export async function resetLoginAfterLoop(port: number, startUrl: string, reason: LoginLoopReason): Promise<ResetOutcome> {
  const ws = await openPageSocket(port);
  try {
    const client = createCdpClient(ws);
    if (reason === 'error-page') {
      const probe = await client.send('Page.navigate', { url: startUrl });
      if (!/ERR_TOO_MANY_REDIRECTS/.test(probe.result?.errorText ?? '')) return 'skipped';
    }
    await clearSiteData(client);
    const reload = await client.send('Page.navigate', { url: startUrl });
    return /ERR_TOO_MANY_REDIRECTS/.test(reload.result?.errorText ?? '') ? 'still-looping' : 'reset';
  } finally {
    try { ws.close(); } catch { /* fine */ }
  }
}

interface PageTarget { id: string; type: string; url: string; title?: string; webSocketDebuggerUrl?: string }

export interface WatchLoginLoopOptions {
  intervalMs?: number;
  /** Reuse a detector across re-armed watchers, so an error page that was already reported is not reported again. */
  detector?: LoginLoopDetector;
}

interface CdpEvent {
  id?: number;
  method?: string;
  result?: { frameTree?: { frame?: { id?: string } } };
  params?: { errorText?: string; requestId?: string; frameId?: string; type?: string; frame?: { id?: string; url?: string; parentId?: string } };
}

/**
 * Watch the first tab of a browser for a login redirect loop: polls the target list (a loop from before the watcher attached ends on an error
 * page) and listens to the tab's navigation/network events. Calls `onLoop` once, then stops. Returns the stop function.
 */
export function watchLoginLoop(port: number, onLoop: (reason: LoginLoopReason) => void, opts: WatchLoginLoopOptions = {}): () => void {
  const { intervalMs = 1500, detector = new LoginLoopDetector() } = opts;
  let ws: WebSocket | undefined;
  let wsTarget: string | undefined;
  let stopped = false;
  let ticking = false;
  // Only a failed load of the main frame's document counts: images, scripts and third-party frames fail with
  // redirect errors now and then without any login loop.
  let mainFrameId: string | undefined;
  const documentFrames = new Map<string, string>(); // requestId -> frameId of Document requests

  const stop = (): void => {
    stopped = true;
    clearInterval(timer);
    try { ws?.close(); } catch { /* fine */ }
  };
  const fire = (reason: LoginLoopReason | null): boolean => {
    if (!reason || stopped) return false;
    stop();
    onLoop(reason);
    return true;
  };

  const onEvent = (msg: CdpEvent): void => {
    if (msg.id === 3) mainFrameId = msg.result?.frameTree?.frame?.id;
    else if (msg.method === 'Page.frameNavigated' && !msg.params?.frame?.parentId) {
      mainFrameId = msg.params?.frame?.id ?? mainFrameId;
      fire(detector.onNavigated(msg.params?.frame?.url ?? ''));
    } else if (msg.method === 'Network.requestWillBeSent' && msg.params?.type === 'Document' && msg.params.requestId && msg.params.frameId) {
      documentFrames.set(msg.params.requestId, msg.params.frameId);
    } else if (msg.method === 'Network.loadingFailed') {
      const frameId = documentFrames.get(msg.params?.requestId ?? '');
      if (frameId !== undefined && frameId === mainFrameId) fire(detector.onLoadingFailed(msg.params?.errorText ?? ''));
    }
  };

  const attach = async (page: PageTarget): Promise<void> => {
    try { ws?.close(); } catch { /* fine */ }
    const socket = await openTargetSocket(port, page);
    if (stopped) {
      // stop() ran while the connection was still being made: do not leave it open with events on.
      try { socket.close(); } catch { /* fine */ }
      return;
    }
    ws = socket;
    wsTarget = page.id;
    documentFrames.clear();
    socket.on('message', (raw: WebSocket.RawData) => {
      try { onEvent(JSON.parse(raw.toString()) as CdpEvent); } catch { /* ignore malformed events */ }
    });
    socket.send(JSON.stringify({ id: 1, method: 'Page.enable' }));
    socket.send(JSON.stringify({ id: 2, method: 'Network.enable' }));
    socket.send(JSON.stringify({ id: 3, method: 'Page.getFrameTree' }));
  };

  const tick = async (): Promise<void> => {
    if (ticking || stopped) return;
    ticking = true;
    try {
      const page = (await cdpHttpGet<PageTarget[]>(port, '/json')).find((t) => t.type === 'page');
      if (!page || stopped) return;
      if (fire(detector.onTarget(page.url, page.title))) return;
      if (wsTarget !== page.id || ws?.readyState !== 1) await attach(page);
    } catch { /* browser gone or not ready: try again next tick */ } finally {
      ticking = false;
    }
  };

  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref?.();
  return stop;
}
