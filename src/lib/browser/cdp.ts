import net from 'net';
import WebSocket from 'ws';
import { kleinanzeigenCookies, type CdpCookie } from './cookies';

interface CdpResponse {
  id: number;
  result?: {
    result?: { value?: unknown };
    targetId?: string;
    /** `Page.navigate` answer when the navigation failed immediately (e.g. net::ERR_TOO_MANY_REDIRECTS). */
    errorText?: string;
    cookies?: CdpCookie[];
  };
  error?: { message: string };
}

export interface CdpClient {
  send(method: string, params?: Record<string, unknown>): Promise<CdpResponse>;
  evaluate(expression: string): Promise<unknown>;
}

const CDP_SEND_TIMEOUT_MS = 15000;
const CDP_HTTP_DEFAULT_TIMEOUT_MS = 20000;
const COOKIE_FETCH_TIMEOUT_MS = 10000;
const WS_OPEN_TIMEOUT_MS = 10000;

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Poll a condition function until it returns true or timeout expires.
 * Polls every 500ms; swallows thrown errors from the check function.
 */
export async function waitForCondition(check: () => Promise<boolean>, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await check()) return true;
    } catch {
      // transient errors are swallowed and retried
    }
    await sleep(500);
  }
  return false;
}

/**
 * Wrap a CDP WebSocket with a request/response client.
 */
export function createCdpClient(ws: WebSocket): CdpClient {
  let msgId = 0;
  const pending = new Map<number, { resolve: (v: CdpResponse) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();

  // A dead browser must fail every waiting request at once instead of after the send timeout.
  const failAll = (reason: string) => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error(reason));
      pending.delete(id);
    }
  };
  ws.on('close', () => failAll('Browser-Verbindung geschlossen'));
  ws.on('error', (err: Error) => failAll(`Browser-Verbindung fehlgeschlagen: ${err.message}`));

  ws.on('message', (data: WebSocket.RawData) => {
    try {
      const msg = JSON.parse(data.toString()) as CdpResponse;
      const entry = msg.id !== undefined ? pending.get(msg.id) : undefined;
      if (entry) {
        clearTimeout(entry.timer);
        entry.resolve(msg);
        pending.delete(msg.id);
      }
    } catch {
      // ignore malformed CDP messages
    }
  });

  const client: CdpClient = {
    send(method: string, params: Record<string, unknown> = {}): Promise<CdpResponse> {
      if (ws.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error('Browser-Verbindung geschlossen'));
      }
      return new Promise((resolve, reject) => {
        const id = ++msgId;
        const timer = setTimeout(() => {
          if (pending.delete(id)) reject(new Error(`CDP timeout: ${method}`));
        }, CDP_SEND_TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer });
        try {
          ws.send(JSON.stringify({ id, method, params }));
        } catch (err) {
          clearTimeout(timer);
          pending.delete(id);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    },
    async evaluate(expression: string): Promise<unknown> {
      const resp = await client.send('Runtime.evaluate', { expression, returnByValue: true });
      if (resp.error) throw new Error(resp.error.message);
      return resp.result?.result?.value;
    },
  };

  return client;
}

/** A TCP port on loopback that is free right now (the caller binds it immediately, e.g. as a Chromium debugging port). */
export function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error('Kein freier Port verfügbar'))));
    });
  });
}

/**
 * Wait until the Chromium DevTools HTTP endpoint is reachable.
 */
export async function waitForCdp(
  port: number,
  timeout: number = CDP_HTTP_DEFAULT_TIMEOUT_MS,
  shouldAbort?: () => Error | null,
): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    // Bail out early (e.g. a required binary failed to spawn) instead of polling until
    // the full timeout. If shouldAbort returns an Error, throw it.
    const abortErr = shouldAbort?.();
    if (abortErr) throw abortErr;
    try {
      await cdpHttpGet(port, '/json/version');
      return;
    } catch {
      await sleep(500);
    }
  }
  throw new Error('Chromium CDP nicht erreichbar');
}

/**
 * Fetch a JSON response from the Chromium DevTools HTTP endpoint.
 */
export async function cdpHttpGet<T>(port: number, urlPath: string): Promise<T> {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`);
  if (!res.ok) throw new Error(`CDP HTTP ${res.status}`);
  return res.json() as Promise<T>;
}

/**
 * Open a CDP WebSocket to one page target. The open timeout is cleared on success/error and the
 * half-open socket is terminated when it fires, so nothing leaks.
 */
export async function openTargetSocket(
  port: number,
  target: { id: string; webSocketDebuggerUrl?: string },
): Promise<WebSocket> {
  const ws = new WebSocket(target.webSocketDebuggerUrl || `ws://127.0.0.1:${port}/devtools/page/${target.id}`);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error('WS timeout'));
    }, WS_OPEN_TIMEOUT_MS);
    ws.once('open', () => { clearTimeout(timer); resolve(); });
    ws.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
  return ws;
}

/**
 * Open a CDP WebSocket to the first page target of a running Chromium.
 * Shared by cookie extraction, credential insertion, and the messaging gateway.
 * Throws 'No browser tab found' if the browser has no page target.
 */
export async function openPageSocket(port: number): Promise<WebSocket> {
  const targets = await cdpHttpGet<Array<{ id: string; type: string; webSocketDebuggerUrl?: string }>>(port, '/json');
  const page = targets.find(t => t.type === 'page');
  if (!page) throw new Error('No browser tab found');
  return openTargetSocket(port, page);
}

/**
 * Type text into the currently focused input of a running Chromium via CDP.
 * Used by the VNC login flow so the user can paste credentials (Cmd/Ctrl+V or
 * the fallback field) into the remote browser — the clipboard never touches KA.
 */
export async function insertTextIntoBrowser(port: number, text: string): Promise<void> {
  const ws = await openPageSocket(port);
  try {
    const client = createCdpClient(ws);
    const resp = await client.send('Input.insertText', { text });
    if (resp.error) throw new Error(resp.error.message);
  } finally {
    try { ws.close(); } catch { /* fine */ }
  }
}

/**
 * Leave the browser with exactly one tab: a new one opened on `url` by this call. The VNC profile restores the previous run's tabs on start;
 * the opened tab is identified by its target id (the start page redirects, so a URL match would miss it). Closing the others keeps the session
 * cookies. Throws when the tab cannot be opened.
 */
export async function openOnlyTab(port: number, url: string): Promise<void> {
  const endpoint = `http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`;
  // Chromium >= 111 only accepts PUT here; older builds only GET.
  let res = await fetch(endpoint, { method: 'PUT' });
  if (!res.ok) res = await fetch(endpoint);
  if (!res.ok) throw new Error(`CDP /json/new: HTTP ${res.status}`);
  const { id } = await res.json() as { id: string };
  const targets = await cdpHttpGet<Array<{ id: string; type: string }>>(port, '/json');
  for (const tab of targets) {
    if (tab.type === 'page' && tab.id !== id) await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`).catch(() => {});
  }
}

/**
 * Connect to a running Chromium via CDP and read the Kleinanzeigen cookies with all attributes
 * (domain, path, flags), so they can be put back unchanged.
 */
export async function extractCookieObjectsFromCDP(port: number): Promise<CdpCookie[]> {
  const ws = await openPageSocket(port);

  try {
    const cookieResponse = await new Promise<CdpResponse>((resolve, reject) => {
      const id = 1;
      const handler = (data: WebSocket.RawData): void => {
        try {
          const msg = JSON.parse(data.toString()) as CdpResponse;
          if (msg.id === id) {
            ws.off('message', handler);
            resolve(msg);
          }
        } catch {
          // ignore malformed messages
        }
      };
      ws.on('message', handler);
      ws.send(JSON.stringify({ id, method: 'Network.getAllCookies' }));
      setTimeout(() => reject(new Error('Cookie timeout')), COOKIE_FETCH_TIMEOUT_MS);
    });

    return kleinanzeigenCookies(cookieResponse.result?.cookies ?? []);
  } finally {
    try { ws.close(); } catch { /* fine */ }
  }
}
