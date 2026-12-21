import fs from 'fs';
import path from 'path';
import { writePrivateFileSync } from '@/lib/security/private-file';
import type { CdpCookie } from '@/lib/browser/cookies';
import { parseRetryAfterSeconds } from '@/lib/ka/retry-after';
import { GatewayBlockedError } from '@/lib/messaging/protection';
import { STEALTH_UA } from '@/lib/browser/stealth';
import type { QuotaBucket, StatsQuota } from '@/types/stats';

const KA_MANAGE_URL = 'https://www.kleinanzeigen.de/m-meine-anzeigen-verwalten.json';
export const SESSION_FILE = '.temp/login-session.json';

/**
 * Persist the session cookies for the management API and messaging (owner-only: they grant account
 * access). `cookieJar` keeps each cookie's domain, path and flags for re-injecting into a browser.
 */
export function writeSessionFile(workspace: string, cookies: string, userId: number, cookieJar?: CdpCookie[]): void {
  const filePath = path.join(workspace, SESSION_FILE);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  writePrivateFileSync(filePath, JSON.stringify({ cookies, cookieJar, userId, savedAt: Date.now() }));
}

export interface KaManageAd {
  id: number;
  title: string;
  price: string;
  category: string;
  viewCount: number;
  watchCount: number;
  replies: number;
  imageCount: number;
  state: string;
  activationDate?: string;
  endDate?: string;
  adImage?: { url: string };
  seoUrl?: string;
  adPriceType?: string;
  l1CategoryName?: string;
  l2CategoryName?: string;
  creationDate?: string;
  adLifeTimeInSeconds?: number;
}

interface KaPaging {
  pageNum: number;
  pageSize: number;
  numFound: number;
  last: number;
}

interface KaManageResponse {
  ads?: KaManageAd[];
  paging?: KaPaging;
  bizJsonModel?: { quotaUsageAccounts?: { userAccount?: { usage?: { categories?: unknown } } } };
}

/**
 * Outcome of one fetch of the own ad list; only 'ok' carries data (a partial list never does).
 * `blocked` = Kleinanzeigen refused (`retryAfterMs` from its Retry-After); `deferred` = a bot job or the login
 * window holds the browser, so nothing was asked and nothing is wrong. `account_changed` = the session belongs to another
 * Kleinanzeigen account than the stored history; nothing is asked or written until the user chooses (`ka-account`).
 */
export type KaAdsResult =
  | { status: 'ok'; ads: KaManageAd[]; quota?: StatsQuota }
  | { status: 'blocked'; retryAfterMs?: number }
  | { status: 'no-session' | 'expired' | 'unreachable' | 'deferred' | 'account_changed' };

/**
 * Account usage per quota bucket from the management response (`bizJsonModel.quotaUsageAccounts.userAccount
 * .usage.categories[]`). Undefined when the response carries no usage list at all; entries that are not
 * `{ category: string, newAds: number }` are skipped so one odd bucket cannot fail the whole sync.
 */
function parseKaQuota(page: KaManageResponse, now: Date = new Date()): StatsQuota | undefined {
  const categories = page.bizJsonModel?.quotaUsageAccounts?.userAccount?.usage?.categories;
  if (!Array.isArray(categories)) return undefined;
  const buckets: QuotaBucket[] = [];
  for (const raw of categories) {
    const c = (raw ?? {}) as { category?: unknown; newAds?: unknown; liveAds?: unknown };
    if (typeof c.category !== 'string' || typeof c.newAds !== 'number') continue;
    buckets.push({ bucket: c.category, newAds: c.newAds, liveAds: typeof c.liveAds === 'number' ? c.liveAds : null });
  }
  return { buckets, fetched_at: now.toISOString() };
}

type PageResult = { status: 'ok'; page: KaManageResponse } | Exclude<KaAdsResult, { status: 'ok' }>;

export function loadSessionCookies(workspace: string): string | null {
  try {
    const data = JSON.parse(
      fs.readFileSync(path.join(workspace, SESSION_FILE), 'utf-8'),
    ) as { cookies: string };
    return data.cookies || null;
  } catch {
    return null;
  }
}

/** The account the stored session belongs to (`userId` of the login); null without a usable session file. */
export function loadSessionUserId(workspace: string): number | null {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(workspace, SESSION_FILE), 'utf-8')) as { userId?: unknown };
    return typeof data.userId === 'number' && data.userId > 0 ? data.userId : null;
  } catch {
    return null;
  }
}

/** Headers of a plain Node call to Kleinanzeigen's own endpoints with the stored session (no usable browser session). */
export function kaSessionHeaders(cookies: string): Record<string, string> {
  return {
    Cookie: cookies,
    Accept: 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'User-Agent': STEALTH_UA,
  };
}

// A user waits for this list (refresh button), so a hanging answer ends as „unreachable“ instead of after undici's 5 minutes.
const PAGE_TIMEOUT_MS = 15_000;

/**
 * One page through the messaging transport (`browserPort`: a browser that already runs, e.g. the bot job's own; else a running browser, a Node
 * 403 once more through a short-lived browser) with one token renewal on a 401; plain Node with the saved cookies only when there is no usable session.
 */
async function fetchPage(workspace: string, cookies: string, page: number, browserPort?: number): Promise<PageResult> {
  const url = `${KA_MANAGE_URL}?sort=DEFAULT&pageNum=${page}`;
  let res: Response;
  try {
    const { kaSessionFetch } = await import('@/lib/messaging/gateway'); // dynamic: the gateway imports this module
    res = await kaSessionFetch(workspace, url, { headers: { 'X-Requested-With': 'XMLHttpRequest' }, timeoutMs: PAGE_TIMEOUT_MS, browserPort })
      ?? await fetch(url, { headers: kaSessionHeaders(cookies), signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
  } catch (err) {
    if (!(err instanceof GatewayBlockedError)) return { status: 'unreachable' };
    // A bot job or the login window holds the browser: nothing was refused, the sync waits for it.
    return err.reason === 'profile-busy' ? { status: 'deferred' } : { status: 'blocked' };
  }
  if (res.status === 401) return { status: 'expired' };
  // 403/429: Kleinanzeigen refuses the request itself — a fresh login does not help, waiting does.
  if (res.status === 403 || res.status === 429) return blockedWithWait(res);
  if (!res.ok) return { status: 'unreachable' };
  // A logged-out session gets the login page (HTML) instead of JSON.
  if (!(res.headers.get('content-type') ?? '').includes('json')) return { status: 'expired' };
  try {
    return { status: 'ok', page: await res.json() as KaManageResponse };
  } catch {
    return { status: 'unreachable' };
  }
}

/** Kleinanzeigen's Retry-After (seconds) as ms; a missing or unreadable one adds no wait. */
function blockedWithWait(res: Response): PageResult {
  const seconds = parseRetryAfterSeconds(res.headers.get('retry-after'));
  return seconds ? { status: 'blocked', retryAfterMs: seconds * 1000 } : { status: 'blocked' };
}

export async function fetchKaAds(workspace: string, options: { browserPort?: number } = {}): Promise<KaAdsResult> {
  const cookies = loadSessionCookies(workspace);
  if (!cookies) return { status: 'no-session' };

  const first = await fetchPage(workspace, cookies, 1, options.browserPort);
  if (first.status !== 'ok') return first;
  const totalPages = first.page.paging?.last ?? 1;
  const rest = await Promise.all(Array.from({ length: Math.max(totalPages - 1, 0) }, (_, i) => fetchPage(workspace, cookies, i + 2, options.browserPort)));
  const ads = first.page.ads ?? [];
  for (const r of rest) {
    if (r.status !== 'ok') return r;
    // A later page without an ad list is a broken answer; a partial list must never count as complete.
    if (!Array.isArray(r.page.ads)) return { status: 'unreachable' };
    ads.push(...r.page.ads);
  }
  // The usage is account-wide, not per page; it is read from the first page's response.
  const quota = parseKaQuota(first.page);
  return quota ? { status: 'ok', ads, quota } : { status: 'ok', ads };
}
