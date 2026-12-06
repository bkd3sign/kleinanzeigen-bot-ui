import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { GatewayBlockedError } from '@/lib/messaging/protection';

// The messaging transport: null = no usable session, so the page falls back to Node with the saved cookies.
const transport = vi.hoisted(() => ({ kaSessionFetch: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => transport);

import { fetchKaAds, writeSessionFile, SESSION_FILE } from '../management-api';

let ws: string;
const ad = (id: number) => ({ id, title: `Ad ${id}`, price: '', category: '', viewCount: 0, watchCount: 0, replies: 0, imageCount: 0, state: 'active', endDate: '20.01.2027' });
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-api-'));
  fs.mkdirSync(path.join(ws, '.temp'));
  fs.writeFileSync(path.join(ws, SESSION_FILE), JSON.stringify({ cookies: 'access_token=x', userId: 1 }));
  transport.kaSessionFetch.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('fetchKaAds through the session transport', () => {
  it('reads the list through the transport and asks Node directly only without a usable session', async () => {
    const nodeFetch = vi.fn();
    vi.stubGlobal('fetch', nodeFetch);
    transport.kaSessionFetch.mockResolvedValue(json({ ads: [ad(7)], paging: { pageNum: 1, pageSize: 1, numFound: 1, last: 1 } }));
    const result = await fetchKaAds(ws);
    expect(result.status === 'ok' && result.ads.map(a => a.id)).toEqual([7]);
    expect(transport.kaSessionFetch).toHaveBeenCalledWith(ws, expect.stringContaining('pageNum=1'), expect.objectContaining({ timeoutMs: expect.any(Number) }));
    expect(nodeFetch).not.toHaveBeenCalled();
  });

  it('reports a refusal that no browser could repeat as blocked', async () => {
    transport.kaSessionFetch.mockRejectedValue(new GatewayBlockedError('refused'));
    expect(await fetchKaAds(ws)).toEqual({ status: 'blocked' });
  });

  // Contention matrix of the sync path: bot running / login window (kiosk) hold the browser → deferred, never a refusal.
  it.each([['bot'], ['login-window']] as const)('a busy profile (%s) is deferred, not blocked', async (owner) => {
    transport.kaSessionFetch.mockRejectedValue(new GatewayBlockedError('profile-busy', owner));
    expect(await fetchKaAds(ws)).toEqual({ status: 'deferred' });
  });

  it('answers 429 with Retry-After as blocked and carries the wait', async () => {
    transport.kaSessionFetch.mockResolvedValue(new Response('', { status: 429, headers: { 'Retry-After': '120' } }));
    expect(await fetchKaAds(ws)).toEqual({ status: 'blocked', retryAfterMs: 120_000 });
  });

  it('hands the in-job browser port to the transport', async () => {
    transport.kaSessionFetch.mockResolvedValue(json({ ads: [], paging: { pageNum: 1, pageSize: 1, numFound: 0, last: 1 } }));
    await fetchKaAds(ws, { browserPort: 9333 });
    expect(transport.kaSessionFetch).toHaveBeenCalledWith(ws, expect.any(String), expect.objectContaining({ browserPort: 9333 }));
  });
});

describe('fetchKaAds', () => {
  it('reports a missing session instead of an empty list', async () => {
    fs.rmSync(path.join(ws, SESSION_FILE));
    expect(await fetchKaAds(ws)).toEqual({ status: 'no-session' });
  });

  it('returns all ads across pages', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('pageNum=1')
      ? json({ ads: [ad(1)], paging: { pageNum: 1, pageSize: 1, numFound: 2, last: 2 } })
      : json({ ads: [ad(2)], paging: { pageNum: 2, pageSize: 1, numFound: 2, last: 2 } }))));
    const result = await fetchKaAds(ws);
    expect(result.status).toBe('ok');
    expect(result.status === 'ok' && result.ads.map(a => a.id)).toEqual([1, 2]);
  });

  it('treats 401 and a login page instead of JSON as an expired session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
    expect(await fetchKaAds(ws)).toEqual({ status: 'expired' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Login</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })));
    expect(await fetchKaAds(ws)).toEqual({ status: 'expired' });
  });

  it('reports 403 and 429 as blocked, not as an expired session', async () => {
    for (const status of [403, 429]) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status })));
      expect(await fetchKaAds(ws)).toEqual({ status: 'blocked' });
    }
  });

  it('gives every page request a timeout so a hanging Kleinanzeigen ends as unreachable', async () => {
    const seen: Array<AbortSignal | null | undefined> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      seen.push(init?.signal);
      throw new DOMException('timed out', 'TimeoutError');
    }));
    expect(await fetchKaAds(ws)).toEqual({ status: 'unreachable' });
    expect(seen[0]).toBeInstanceOf(AbortSignal);
  });

  it('reports KA as unreachable on server errors and network failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    expect(await fetchKaAds(ws)).toEqual({ status: 'unreachable' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    expect(await fetchKaAds(ws)).toEqual({ status: 'unreachable' });
  });

  // A partial list would drop the missing ads from the stats as if they were gone from KA.
  it('fails the whole fetch when a later page fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('pageNum=1')
      ? json({ ads: [ad(1)], paging: { pageNum: 1, pageSize: 1, numFound: 2, last: 2 } })
      : new Response('', { status: 503 }))));
    expect(await fetchKaAds(ws)).toEqual({ status: 'unreachable' });
  });

  it('fails the whole fetch when a later page has no ad list', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.includes('pageNum=1')
      ? json({ ads: [ad(1)], paging: { pageNum: 1, pageSize: 1, numFound: 2, last: 2 } })
      : json({ paging: { pageNum: 2, pageSize: 1, numFound: 2, last: 2 } }))));
    expect(await fetchKaAds(ws)).toEqual({ status: 'unreachable' });
  });
});

const usage = (categories: unknown) => ({ bizJsonModel: { quotaUsageAccounts: { userAccount: { usage: { categories } } } } });

describe('fetchKaAds quota', () => {
  // Same response as the ad list: no extra request. Shape from docs/ka-api-examples.md.
  it('reads the usage per bucket from the first page', async () => {
    const fetchMock = vi.fn(async () => json({
      ads: [ad(1)],
      paging: { pageNum: 1, pageSize: 1, numFound: 1, last: 1 },
      ...usage([
        { category: 'VEHICLE_PARTS', liveAds: 3, newAds: 3, viewableAds: 3 },
        { category: 'CONSUMER_GOODS', liveAds: 50, newAds: 48 },
      ]),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchKaAds(ws);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.status === 'ok' && result.quota?.buckets).toEqual([
      { bucket: 'VEHICLE_PARTS', newAds: 3, liveAds: 3 },
      { bucket: 'CONSUMER_GOODS', newAds: 48, liveAds: 50 },
    ]);
    expect(result.status === 'ok' && Number.isNaN(Date.parse(result.quota?.fetched_at ?? ''))).toBe(false);
  });

  it('has no quota when the response carries none (old shape, partial answer)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ads: [ad(1)], paging: { pageNum: 1, pageSize: 1, numFound: 1, last: 1 } })));
    const result = await fetchKaAds(ws);
    expect(result.status).toBe('ok');
    expect(result.status === 'ok' && 'quota' in result).toBe(false);
  });

  it('keeps an empty usage list (nothing published in 30 days) and a bucket without liveAds as null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ads: [ad(1)], ...usage([]) })));
    const empty = await fetchKaAds(ws);
    expect(empty.status === 'ok' && empty.quota?.buckets).toEqual([]);
    vi.stubGlobal('fetch', vi.fn(async () => json({ ads: [ad(1)], ...usage([{ category: 'X', newAds: 2 }]) })));
    const noLive = await fetchKaAds(ws);
    expect(noLive.status === 'ok' && noLive.quota?.buckets).toEqual([{ bucket: 'X', newAds: 2, liveAds: null }]);
  });

  it('skips malformed bucket entries instead of failing the sync', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ads: [ad(1)], ...usage([null, { category: 5, newAds: 1 }, { category: 'OK', newAds: 'x' }, { category: 'GOOD', newAds: 4, liveAds: 4 }]) })));
    const result = await fetchKaAds(ws);
    expect(result.status === 'ok' && result.quota?.buckets).toEqual([{ bucket: 'GOOD', newAds: 4, liveAds: 4 }]);
  });
});

describe('writeSessionFile', () => {
  // The file holds a bearer token: owner-only, even when an older copy was world-readable.
  it('writes the session readable by the owner only', () => {
    const file = path.join(ws, SESSION_FILE);
    fs.chmodSync(file, 0o644);
    writeSessionFile(ws, 'access_token=y', 7);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toMatchObject({ cookies: 'access_token=y', userId: 7 });
  });

  it('creates the .temp directory when missing', () => {
    fs.rmSync(path.join(ws, '.temp'), { recursive: true });
    writeSessionFile(ws, 'c=1', 1);
    expect(fs.existsSync(path.join(ws, SESSION_FILE))).toBe(true);
  });
});
