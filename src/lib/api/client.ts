/**
 * Typed fetch wrapper with automatic auth token injection and silent refresh on 401.
 */

import { isTokenNearExpiry } from '@/lib/auth/token-utils';
import { deleteOwnedShares, rememberPendingShare, setShareViewer } from '@/lib/pwa/share-inbox';
import { PWA_USER_KEY } from '@/lib/pwa/draft-store';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface FetchOptions {
  method?: HttpMethod;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

class ApiError extends Error {
  constructor(
    public status: number,
    public detail: string,
    /** Parsed JSON body of the error answer (e.g. the numbers of a 409 `quota_full`); undefined when there was none. */
    public body?: unknown,
  ) {
    super(detail);
    this.name = 'ApiError';
  }
}

// Prevent multiple simultaneous redirects
let isRedirecting = false;

// Deduplicate concurrent refresh attempts — all 401s share one refresh call
let refreshPromise: Promise<RefreshResult> | null = null;

function forceLogout(): void {
  if (isRedirecting || typeof window === 'undefined') return;
  isRedirecting = true;
  rememberPendingShare();
  setShareViewer(null);
  void deleteOwnedShares();
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  localStorage.removeItem(PWA_USER_KEY);
  // Clear httpOnly refresh cookie before redirecting so it cannot be reused
  fetch('/api/auth/logout', { method: 'POST' })
    .catch(() => {})
    .finally(() => {
      fetch('/api/system/health')
        .then((r) => r.json())
        .then((data) => window.location.replace(data.setup_required ? '/setup' : '/login'))
        .catch(() => window.location.replace('/login'));
    });
}

export type RefreshResult = { token: string } | { error: 'network' | 'invalid' };

/**
 * Renews the access token. `network`: the server could not be reached or failed (offline, restart, 5xx) — the stored
 * session is still good. `invalid`: the refresh cookie is gone or rejected — the session is over.
 */
export async function tryRefreshTokenDetailed(): Promise<RefreshResult> {
  if (!refreshPromise) {
    refreshPromise = fetch('/api/auth/refresh', { method: 'POST' })
      .then(async (res): Promise<RefreshResult> => {
        if (!res.ok) return { error: res.status >= 500 ? 'network' : 'invalid' };
        const data = await res.json().catch(() => null);
        const newToken: string | null = data?.token ?? null;
        if (!newToken) return { error: 'invalid' };
        localStorage.setItem('token', newToken);
        // Notify AuthContext so its React state stays in sync
        window.dispatchEvent(new CustomEvent('kb:token-refreshed', { detail: newToken }));
        return { token: newToken };
      })
      .catch((): RefreshResult => ({ error: 'network' }))
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

export async function tryRefreshToken(): Promise<string | null> {
  const result = await tryRefreshTokenDetailed();
  return 'token' in result ? result.token : null;
}

function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('token');
}

const AUTH_ENDPOINTS = ['/api/auth/login', '/api/auth/register', '/api/auth/validate-reset', '/api/auth/reset', '/api/auth/refresh', '/api/auth/logout'];
const PUBLIC_ENDPOINTS = [...AUTH_ENDPOINTS, '/system/setup', '/system/locations', '/system/health'];

async function request<T>(url: string, options: FetchOptions = {}, isRetry = false): Promise<T> {
  const { method = 'GET', body, headers = {}, signal: callerSignal } = options;

  const isPublic = PUBLIC_ENDPOINTS.some((p) => url.includes(p));

  // Proactively refresh before sending if the token is expired or near expiry.
  // Avoids a round-trip 401 when navigating after long inactivity (the focusManager
  // only intercepts tab-focus events, not SPA navigation clicks).
  if (!isRetry && !isPublic) {
    const earlyToken = getToken();
    if (earlyToken && isTokenNearExpiry(earlyToken)) {
      await tryRefreshToken();
    }
  }

  const token = getToken();

  // No token and not a public endpoint → force logout immediately
  if (!token && !isPublic) {
    forceLogout();
    throw new ApiError(401, 'Nicht angemeldet');
  }

  const fetchHeaders: Record<string, string> = { ...headers };

  if (token) {
    fetchHeaders['Authorization'] = `Bearer ${token}`;
  }

  if (body && !(body instanceof FormData)) {
    fetchHeaders['Content-Type'] = 'application/json';
  }

  // A dead network (Wi-Fi without uplink) never answers: cap every request so the UI reports
  // the failure instead of spinning forever. Uploads of large photo batches get more headroom.
  // AbortSignal.any needs Safari 17.4+; older browsers run the plain caller signal (no deadline).
  const deadline = body instanceof FormData ? 120_000 : 30_000;
  let signal: AbortSignal | undefined = callerSignal;
  try {
    const timeoutSignal = AbortSignal.timeout(deadline);
    signal = callerSignal
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : timeoutSignal;
  } catch {
    // AbortSignal.timeout/any unavailable: request without a deadline, as before.
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: fetchHeaders,
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'TimeoutError') {
      throw new ApiError(0, 'Zeitüberschreitung – der Server antwortet nicht. Prüfe deine Verbindung und versuche es erneut.');
    }
    throw err;
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    let errBody: unknown;
    try {
      const err = await res.json();
      errBody = err;
      detail = err.detail || err.message || detail;
    } catch {
      // Ignore JSON parse errors
    }

    if (res.status === 401 && !isRetry && !AUTH_ENDPOINTS.some((p) => url.includes(p))) {
      // Attempt silent token refresh before giving up
      const newToken = await tryRefreshToken();
      if (newToken) {
        return request<T>(url, options, true);
      }
      forceLogout();
      throw new ApiError(res.status, detail, errBody);
    }

    if (res.status === 401 && !isPublic) {
      forceLogout();
    }

    throw new ApiError(res.status, detail, errBody);
  }

  if (res.status === 204) return undefined as T;

  return res.json();
}

export const api = {
  get: <T>(url: string, signal?: AbortSignal) =>
    request<T>(url, { method: 'GET', signal }),

  post: <T>(url: string, body?: unknown, signal?: AbortSignal) =>
    request<T>(url, { method: 'POST', body, signal }),

  put: <T>(url: string, body?: unknown) =>
    request<T>(url, { method: 'PUT', body }),

  patch: <T>(url: string, body?: unknown) =>
    request<T>(url, { method: 'PATCH', body }),

  delete: <T>(url: string, body?: unknown) =>
    request<T>(url, { method: 'DELETE', body }),

  upload: <T>(url: string, formData: FormData) =>
    request<T>(url, { method: 'POST', body: formData }),
};

export { ApiError };
