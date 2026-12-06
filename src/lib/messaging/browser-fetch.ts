import type WebSocket from 'ws';
import { type CdpClient, cdpHttpGet, createCdpClient, openTargetSocket, sleep } from '@/lib/browser/cdp';
import { toCookieParams, type CdpCookie } from '@/lib/browser/cookies';

// Kleinanzeigen's own pages call the gateway API from this origin, so only a tab there gets the
// cookies sent and may read the answer (an about:blank tab would hit CORS/SameSite walls).
const KA_ORIGIN = 'https://www.kleinanzeigen.de';
const PROFILE_URL = `${KA_ORIGIN}/m-mein-profil.json`;
const NAVIGATION_TIMEOUT_MS = 15_000;
const RENEW_SETTLE_MS = 3_000;

interface PageTarget { id: string; type: string; url: string; webSocketDebuggerUrl?: string }

export interface BrowserFetchResult { status: number; statusText: string; body: string; contentType?: string }

export interface BrowserFetchInit { method?: string; headers?: Record<string, string>; body?: string }

/** The first page already on www.kleinanzeigen.de, if any. */
export function pickKaPage<T extends { type: string; url: string }>(targets: readonly T[]): T | undefined {
  return targets.find((t) => {
    if (t.type !== 'page') return false;
    try { return new URL(t.url).origin === KA_ORIGIN; } catch { return false; }
  });
}

/** The in-page fetch was dispatched but its outcome is unknown; the request may have reached the server. */
export class BrowserFetchOutcomeUnknownError extends Error {
  constructor() {
    super('Browser fetch dispatched, outcome unknown');
    this.name = 'BrowserFetchOutcomeUnknownError';
  }
}

/**
 * Run fetch() inside a browser tab on www.kleinanzeigen.de, so the request carries the real browser's fingerprint and cookie jar.
 * `navigate`: our own headless browser may be steered to the start page when no such tab exists; a user's VNC tab is never touched.
 * Returns null when the request was never dispatched; throws BrowserFetchOutcomeUnknownError when it was sent but its result is unknown.
 */
export async function fetchInBrowser(
  port: number,
  url: string,
  init: BrowserFetchInit,
  opts: { navigate: boolean },
): Promise<BrowserFetchResult | null> {
  let ws: WebSocket | undefined;
  let dispatched = false;
  try {
    const targets = await cdpHttpGet<PageTarget[]>(port, '/json');
    let target = pickKaPage(targets);
    if (!target) {
      if (!opts.navigate) return null;
      target = targets.find((t) => t.type === 'page');
      if (!target) return null;
    }
    ws = await openTargetSocket(port, target);
    const cdp = createCdpClient(ws);
    if (!pickKaPage([target]) && !await navigateToKa(cdp)) return null;
    const request = { method: init.method ?? 'GET', headers: { Accept: 'application/json', ...init.headers }, body: init.body };
    const expression = `fetch(${JSON.stringify(url)}, { ...${JSON.stringify(request)}, credentials: 'include' })`
      + '.then(r => r.text().then(body => ({ status: r.status, statusText: r.statusText, contentType: r.headers.get("content-type") ?? "", body })))';
    dispatched = true;
    const resp = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    const value = resp.result?.result?.value as BrowserFetchResult | undefined;
    if (value && typeof value.status === 'number') return value;
    throw new BrowserFetchOutcomeUnknownError();
  } catch (err) {
    if (err instanceof BrowserFetchOutcomeUnknownError) throw err;
    if (dispatched) throw new BrowserFetchOutcomeUnknownError();
    return null;  // never dispatched (browser gone, CDP error) — the caller falls back to its normal path
  } finally {
    try { ws?.close(); } catch { /* fine */ }
  }
}

/** Steer a tab to Kleinanzeigen's start page; true once it arrived within the timeout. */
async function navigateToKa(cdp: CdpClient): Promise<boolean> {
  await cdp.send('Page.navigate', { url: `${KA_ORIGIN}/` });
  const deadline = Date.now() + NAVIGATION_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(500);
    const origin = await cdp.send('Runtime.evaluate', { expression: 'location.origin', returnByValue: true });
    if (origin.result?.result?.value === KA_ORIGIN) return true;
  }
  return false;
}

/**
 * Load Kleinanzeigen's start page so the browser renews its short-lived access token with the
 * profile's login cookies (never a password login). `navigate`: our own headless browser loads it in
 * a tab; a user's VNC browser only requests it from an existing Kleinanzeigen tab, the visible page stays.
 */
export async function renewKaSession(port: number, opts: { navigate: boolean }): Promise<boolean> {
  if (!opts.navigate) {
    try {
      const res = await fetchInBrowser(port, `${KA_ORIGIN}/`, { headers: { Accept: 'text/html' } }, { navigate: false });
      return res !== null && res.status < 400;
    } catch {
      return false;  // GET of the start page: an unknown outcome is simply "not renewed"
    }
  }
  let ws: WebSocket | undefined;
  try {
    const targets = await cdpHttpGet<PageTarget[]>(port, '/json');
    const target = pickKaPage(targets) ?? targets.find((t) => t.type === 'page');
    if (!target) return false;
    ws = await openTargetSocket(port, target);
    if (!await navigateToKa(createCdpClient(ws))) return false;
    // A tab already on Kleinanzeigen matches the origin before the reload commits: give it time to land.
    await sleep(RENEW_SETTLE_MS);
    return true;
  } catch {
    return false;
  } finally {
    try { ws?.close(); } catch { /* fine */ }
  }
}

/** Kleinanzeigen user id of the browser's session, or null when not logged in / unreachable. */
export async function fetchUserIdInBrowser(port: number, opts: { navigate: boolean }): Promise<number | null> {
  let res: BrowserFetchResult | null;
  try {
    res = await fetchInBrowser(port, PROFILE_URL, {}, opts);
  } catch {
    return null;  // read-only GET: an unknown outcome is simply "no answer"
  }
  if (!res || res.status !== 200) return null;
  try {
    const userId = (JSON.parse(res.body) as { userId?: string | number }).userId;
    const id = userId === undefined ? NaN : parseInt(String(userId), 10);
    return Number.isFinite(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * Put the session's cookies into a browser exactly as they were saved (own domain, path and flags),
 * so a freshly started fallback browser runs as the same session even if its profile lost the login.
 */
export async function setBrowserCookies(port: number, cookies: CdpCookie[]): Promise<boolean> {
  if (cookies.length === 0) return false;
  let ws: WebSocket | undefined;
  try {
    const target = (await cdpHttpGet<PageTarget[]>(port, '/json')).find((t) => t.type === 'page');
    if (!target) return false;
    ws = await openTargetSocket(port, target);
    const resp = await createCdpClient(ws).send('Network.setCookies', { cookies: toCookieParams(cookies) });
    return !resp.error;
  } catch {
    return false;
  } finally {
    try { ws?.close(); } catch { /* fine */ }
  }
}
