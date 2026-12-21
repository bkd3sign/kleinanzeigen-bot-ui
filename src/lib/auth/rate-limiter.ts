import { ApiError } from '@/lib/security/validation';

/**
 * Simple in-memory rate limiter using a sliding window with automatic cleanup.
 */
export class RateLimiter {
  private readonly maxAttempts: number;
  private readonly windowSeconds: number;
  private readonly maxKeys: number = 10_000;
  private attempts: Map<string, number[]> = new Map();
  private callCount: number = 0;

  constructor(maxAttempts: number = 5, windowSeconds: number = 300) {
    this.maxAttempts = maxAttempts;
    this.windowSeconds = windowSeconds;
  }

  /**
   * Check rate limit for a given key. Throws 429 if exceeded.
   * Auto-cleans expired entries every 100 calls.
   */
  check(key: string): void {
    const now = Date.now() / 1000;
    this.callCount += 1;

    if (this.callCount % 100 === 0) {
      this.cleanup();
    }

    let timestamps = this.attempts.get(key) ?? [];
    // Filter to only timestamps within the window
    timestamps = timestamps.filter((t) => now - t < this.windowSeconds);

    if (timestamps.length >= this.maxAttempts) {
      throw new ApiError(
        429,
        `Zu viele Versuche. Bitte in ${Math.floor(this.windowSeconds / 60)} Minuten erneut versuchen.`,
      );
    }

    timestamps.push(now);
    this.attempts.set(key, timestamps);

    // Hard limit: evict oldest keys if too many
    if (this.attempts.size > this.maxKeys) {
      const entries = Array.from(this.attempts.entries());
      entries.sort((a, b) => Math.min(...a[1]) - Math.min(...b[1]));
      for (let i = 0; i < 100 && i < entries.length; i++) {
        this.attempts.delete(entries[i][0]);
      }
    }
  }

  /**
   * Forget a key's attempts after a verified success (login): legitimate traffic does not fill
   * the bucket; failed attempts stay counted and keep the brute-force protection intact.
   */
  reset(key: string): void {
    this.attempts.delete(key);
  }

  /**
   * Remove expired entries to prevent memory growth.
   */
  cleanup(): void {
    const now = Date.now() / 1000;
    for (const [key, timestamps] of this.attempts.entries()) {
      const valid = timestamps.filter((t) => now - t < this.windowSeconds);
      if (valid.length === 0) {
        this.attempts.delete(key);
      } else {
        this.attempts.set(key, valid);
      }
    }
  }
}

interface IpRequest {
  headers: { get(name: string): string | null };
  /** Present only where the runtime exposes the connection (not on every Next request). */
  socket?: { remoteAddress?: string };
  url?: string;
}

/** Key when no trusted forwarded address exists: the socket peer, else one bucket per route path. */
function untrustedClientKey(request: IpRequest): string {
  const peer = request.socket?.remoteAddress;
  if (peer) return peer;
  let route = '';
  try { route = request.url ? new URL(request.url).pathname : ''; } catch { /* keep empty */ }
  return `unknown:${route}`;
}

/**
 * Client IP for rate-limit keys: counts X-Forwarded-For from the right, since each trusted proxy appends the peer it saw. TRUSTED_PROXY_HOPS
 * is the number of trusted proxies (default 1 = bundled nginx; 0 = no proxy: the header is ignored in favour of the socket address).
 */
export function getClientIp(request: IpRequest): string {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
  if (raw === '0') return untrustedClientKey(request);
  const hops = Math.max(1, Number.parseInt(raw ?? '1', 10) || 1);
  const parts = (request.headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  return parts[Math.max(0, parts.length - hops)] ?? untrustedClientKey(request);
}

// Pre-configured limiter instances
// PLZ lookups go to Kleinanzeigen from the server's IP: 30 real lookups per minute per caller.
export const locationsLimiter = new RateLimiter(30, 60);
export const loginLimiter = new RateLimiter(10, 300);
export const registerLimiter = new RateLimiter(5, 600);
export const setupLimiter = new RateLimiter(5, 600);
// AI generation is expensive — limit to 10 requests per minute per user
export const aiLimiter = new RateLimiter(10, 60);
// Calls with the user's own Kleinanzeigen session (price comparison, category suggestions): the form debounces
// (one call per typing pause), so normal use stays far below 30 per minute.
export const KA_CALLS_PER_MINUTE = 30;
export const kaLimiter = new RateLimiter(KA_CALLS_PER_MINUTE, 60);
/** One call from the user's Kleinanzeigen budget if one is left; false instead of a 429 (the caller falls back to its rules). */
export function mayCallKleinanzeigen(userId: string): boolean {
  try {
    kaLimiter.check(userId);
    return true;
  } catch {
    return false;
  }
}
// Explicit „Aktualisieren“ of the live Kleinanzeigen data: one real sync per user and minute.
export const statsRefreshLimiter = new RateLimiter(1, 60);
// Test notifications hit the push services of the user's devices: 5 per minute per user.
export const pushTestLimiter = new RateLimiter(5, 60);
