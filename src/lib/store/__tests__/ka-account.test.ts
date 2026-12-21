// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KaAdsResult } from '@/lib/ka/management-api';

const h = vi.hoisted(() => ({
  fetchKaAds: vi.fn<() => Promise<KaAdsResult>>(),
  sessionUser: { id: 1 as number | null },
  kaSessionFetch: vi.fn(),
  gatewayFetch: vi.fn(),
}));
vi.mock('@/lib/ka/management-api', () => ({ fetchKaAds: h.fetchKaAds, loadSessionUserId: () => h.sessionUser.id }));
vi.mock('@/lib/messaging/gateway', () => ({ kaSessionFetch: h.kaSessionFetch, gatewayFetch: h.gatewayFetch }));

import { ACCOUNT_CHANGED_PROMPT } from '@/lib/ka/account-prompt';
import { storeMessageCounts } from '@/lib/messaging/message-counts';
import { kaProfileSummary } from '@/lib/messaging/ka-profile';
import { fetchAdStats, kaSyncMessage, loadStats } from '@/lib/stats/stats-fetcher';
import { refreshFailureMessage } from '@/lib/stats/sync-labels';
import { dataset } from '../dataset';
import { recordReputation } from '../history';
import { checkKaAccount, kaAccountPending, resolveKaAccount } from '../ka-account';
import { getSetting } from '../settings';
import { readReputation } from '../views/reputation';

const ad = { id: 1, title: 'A', price: '', category: '', viewCount: 1, watchCount: 0, replies: 0, imageCount: 0, state: 'active' };
const quota = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 48, liveAds: 50 }], fetched_at: '2026-12-16T10:00:00.000Z' };
const json = (body: unknown) => ({ ok: true, json: async () => body }) as Response;
const profile = (userId: string) => json({ userId, postedAds: 4, historicalPostedAds: 9, followersCounter: 7, userBadges: [] });

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-account-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  h.fetchKaAds.mockReset().mockResolvedValue({ status: 'ok', ads: [ad], quota });
  h.kaSessionFetch.mockReset();
  h.gatewayFetch.mockReset().mockResolvedValue(json({ total: { averageRating: 4.5, ratingReviewCount: 20 } }));
  h.sessionUser.id = 1;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('Kleinanzeigen account guard, %s', (_layout, workspaceOf) => {
  let ws: string;
  beforeEach(() => {
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
  });

  const historyFiles = () => (fs.existsSync(path.join(ws, '.data')) ? fs.readdirSync(path.join(ws, '.data')).filter(f => !f.startsWith('settings') && !f.startsWith('migration')) : []);

  it('stores the first account once and never shows it', async () => {
    expect(await checkKaAccount(ws, 4711)).toBe('ok');
    expect(getSetting(ws, 'ka.userId')).toBe('4711');
    expect(await checkKaAccount(ws, '4711')).toBe('ok');
    expect(kaAccountPending(ws)).toBe(false);
    // an id that is not there never blocks a collector
    expect(await checkKaAccount(ws, null)).toBe('ok');
    expect(await checkKaAccount(ws, undefined)).toBe('ok');
    expect(getSetting(ws, 'ka.userId')).toBe('4711');
  });

  it('logs once per workspace that the session has no account id, and never blocks', async () => {
    const warn = vi.spyOn(console, 'warn');
    expect(await checkKaAccount(ws, null)).toBe('ok');
    expect(await checkKaAccount(ws, undefined)).toBe('ok');
    expect(warn.mock.calls.filter(c => String(c[0]).includes('keine Konto-ID in der Sitzung, Prüfung ausgesetzt'))).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(`[Kleinanzeigen-Konto] ${ws}: keine Konto-ID in der Sitzung, Prüfung ausgesetzt`);
  });

  describe('another account is seen', () => {
    beforeEach(async () => {
      await fetchAdStats(ws); // account 1 becomes the stored one and its first day is recorded
      await recordReputation(ws, { ratingCount: 10 }, new Date('2026-12-16T08:00:00.000Z'));
      h.fetchKaAds.mockClear();
    });

    it('the stats sync asks nothing and writes nothing, and says why', async () => {
      h.sessionUser.id = 2;
      const before = JSON.stringify(dataset('ad-stats', ws).read());
      const result = await fetchAdStats(ws);
      expect(result).toEqual({ status: 'account_changed' });
      expect(h.fetchKaAds).not.toHaveBeenCalled();
      expect(JSON.stringify(dataset('ad-stats', ws).read())).toBe(before);
      expect(getSetting(ws, 'ka.userId')).toBe('1');
      expect(kaAccountPending(ws)).toBe(true);
      expect(kaSyncMessage(result)).toBe(`Status-Abgleich angehalten: ${ACCOUNT_CHANGED_PROMPT}`);
      expect(refreshFailureMessage('account_changed')).toBe('Anderes Kleinanzeigen-Konto erkannt. Verlauf fortsetzen oder neu beginnen?');
    });

    it('the profile fetch answers account_changed and caches and records nothing', async () => {
      h.kaSessionFetch.mockResolvedValue(profile('2'));
      expect(await kaProfileSummary(ws)).toEqual({ status: 'account_changed', message: ACCOUNT_CHANGED_PROMPT });
      expect(dataset('ka-profile', ws).read()).toBeNull();
      expect(readReputation(ws, 30, new Date('2026-12-16T12:00:00.000Z')).map(e => e.ratingCount)).toEqual([10]);
      expect(h.gatewayFetch).not.toHaveBeenCalled();
    });

    it('message counts of the other account are not stored', async () => {
      await storeMessageCounts(ws, 2, { numUnreadMessages: 5, _meta: { numFound: 9 } as never });
      expect(dataset('messages-counts', ws).read()).toBeNull();
      await storeMessageCounts(ws, 1, { numUnreadMessages: 5, _meta: { numFound: 9 } as never });
      expect(dataset('messages-counts', ws).read()).toMatchObject({ unread: 5, conversations: 9 });
    });

    it('seeing the stored account again ends the pending decision without a choice', async () => {
      h.sessionUser.id = 2;
      await fetchAdStats(ws);
      h.sessionUser.id = 1;
      expect((await fetchAdStats(ws)).status).toBe('ok');
      expect(kaAccountPending(ws)).toBe(false);
    });

    it('"Fortsetzen" keeps the history, stores the new account and collectors write again', async () => {
      h.sessionUser.id = 2;
      await fetchAdStats(ws);
      expect(await resolveKaAccount(ws, 'continue')).toBe(true);
      expect(getSetting(ws, 'ka.userId')).toBe('2');
      expect(kaAccountPending(ws)).toBe(false);
      expect((await fetchAdStats(ws)).status).toBe('ok');
      expect(h.fetchKaAds).toHaveBeenCalledTimes(1);
      expect(readReputation(ws, 30, new Date('2026-12-16T12:00:00.000Z')).map(e => e.ratingCount)).toEqual([10]);
      expect(Object.keys(loadStats(ws).ads)).toEqual(['1']);
    });

    it('"Neu beginnen" deletes the history first, stores the new account and drops the cached profile', async () => {
      await dataset('ka-profile', ws).write({ fetchedAt: '2026-12-16T08:00:00.000Z', badges: [], totalAds: 99 });
      h.sessionUser.id = 2;
      await fetchAdStats(ws);
      expect(await resolveKaAccount(ws, 'restart')).toBe(true);
      expect(getSetting(ws, 'ka.userId')).toBe('2');
      expect(kaAccountPending(ws)).toBe(false);
      expect(loadStats(ws)).toEqual({ last_updated: '', ads: {} });
      expect(readReputation(ws, 365, new Date('2026-12-16T12:00:00.000Z'))).toEqual([]);
      expect(dataset('quota', ws).read()).toBeNull();
      expect(dataset('ka-profile', ws).read()).toBeNull();
      expect((await fetchAdStats(ws)).status).toBe('ok');
      expect(Object.keys(loadStats(ws).ads)).toEqual(['1']);
    });

    it('a choice without a pending decision changes nothing', async () => {
      expect(await resolveKaAccount(ws, 'restart')).toBe(false);
      expect(Object.keys(loadStats(ws).ads)).toEqual(['1']);
      expect(historyFiles().length).toBeGreaterThan(0);
    });
  });
});
