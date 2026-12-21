import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { makeTmpBotDir, rec, writeUsers } from './helpers';

vi.mock('web-push', () => ({ sendNotification: vi.fn(), generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }) }));

type Item = { id: number | null; title?: string; active?: boolean; is_orphaned?: boolean; is_archived?: boolean };
const ads: { list: Item[]; stats: Record<string, { state: string; expires_at: string }> } = { list: [], stats: {} };

vi.mock('@/lib/ads/ad-list', () => ({ buildAdList: () => ({ ads: ads.list.map((item) => ({ item })), legacyNotes: [] }) }));
vi.mock('@/lib/stats/stats-fetcher', () => ({
  loadStats: () => ({ last_updated: '2026-11-28T08:00:00Z', ads: Object.fromEntries(Object.entries(ads.stats).map(([id, current]) => [id, { current }])) }),
}));

const NOW = new Date(2026, 10, 28, 9, 0, 0); // 28.11.2026 09:00 local
const SOON = '2.12.2026'; // within the 7-day window
const LATER = '31.12.2026';

let dir: string;
const notify = vi.fn();

beforeEach(async () => {
  dir = makeTmpBotDir();
  ads.list = [];
  ads.stats = {};
  notify.mockReset();
  vi.resetModules();
  vi.doMock('../send', () => ({ notify }));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.doUnmock('../send');
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

async function setup(subscribe = true) {
  if (subscribe) await (await import('../store')).upsertSubscription(dir, rec('https://fcm.googleapis.com/a'));
  return { check: (await import('../expiry-check')).checkExpiringAds, state: await import('../state') };
}

const online = (id: number, expires = SOON) => {
  ads.list.push({ id, active: true });
  ads.stats[String(id)] = { state: 'active', expires_at: expires };
};

describe('checkExpiringAds', () => {
  it('sends one aggregated push per workspace', async () => {
    online(1);
    online(2);
    online(3);
    online(4, LATER);
    const { check } = await setup();
    await check(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(dir, expect.objectContaining({ type: 'ad_expiring', title: 'Anzeigen laufen ab', body: '3 Anzeigen laufen bald ab – Laufzeit unter „Anzeigen“ verlängern' }));
  });

  it('uses the singular for one ad', async () => {
    online(1);
    const { check } = await setup();
    await check(NOW);
    expect(notify.mock.calls[0][1].body).toBe('1 Anzeige läuft bald ab – Laufzeit unter „Anzeigen“ verlängern');
  });

  it('notifies once per ad per day', async () => {
    online(1);
    const { check, state } = await setup();
    await check(NOW);
    await check(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(state.readPushState(dir).expiryNotified).toEqual({ '1': '2026-11-28' });
    // A new ad joins the next push on the same day; the already announced one is not counted again.
    online(2);
    await check(NOW);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1][1].body).toBe('1 Anzeige läuft bald ab – Laufzeit unter „Anzeigen“ verlängern');
  });

  it('notifies again the next day and drops older day entries', async () => {
    online(1);
    const { check, state } = await setup();
    await check(NOW);
    const tomorrow = new Date(2026, 10, 29, 9, 0, 0);
    vi.setSystemTime(tomorrow);
    await check(tomorrow);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(state.readPushState(dir).expiryNotified).toEqual({ '1': '2026-11-29' });
  });

  it('skips workspaces without subscriptions', async () => {
    online(1);
    const { check, state } = await setup(false);
    await check(NOW);
    expect(notify).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, '.push-state.json'))).toBe(false);
    expect(state.readPushState(dir)).toEqual({});
  });

  it('ignores ads without id', async () => {
    ads.list.push({ id: null, active: true });
    const { check } = await setup();
    await check(NOW);
    expect(notify).not.toHaveBeenCalled();
  });

  it('ignores reserved, inactive, archived and orphaned ads', async () => {
    online(1);
    ads.stats['1'].state = 'paused';
    online(2);
    ads.list[1].active = false;
    online(3);
    ads.list[2].is_archived = true;
    online(4);
    ads.list[3].is_orphaned = true;
    const { check } = await setup();
    await check(NOW);
    expect(notify).not.toHaveBeenCalled();
  });

  it('checks every workspace with its own subscriptions (multi-user)', async () => {
    writeUsers(dir, ['a', 'b']);
    const store = await import('../store');
    await store.upsertSubscription(path.join(dir, 'users', 'a'), rec('https://fcm.googleapis.com/a'));
    online(1);
    const { check } = await setup(false);
    await check(NOW);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toBe(path.join(dir, 'users', 'a'));
  });

  it('skips a workspace whose directory is gone', async () => {
    writeUsers(dir, ['a'], {}, { workspaces: false });
    online(1);
    const { check } = await setup(false);
    await expect(check(NOW)).resolves.toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('PUSH_DISABLED', () => {
  afterEach(() => { delete process.env.PUSH_DISABLED; });

  it('checks nothing and writes no push state', async () => {
    online(1);
    const { check } = await setup();
    process.env.PUSH_DISABLED = 'true';
    await check(NOW);
    expect(notify).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, '.push-state.json'))).toBe(false);
  });
});

describe('log sweep', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('a broken users.yaml (e-mail, hash) is logged by reason class only', async () => {
    fs.writeFileSync(path.join(dir, 'users.yaml'), 'users:\n  - email: anna@example.test\n    password_hash: "$2b$10$abcdefghijklmnopqrstuv"\n   broken: [unclosed\n');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { check } = await setup(false);
    await expect(check(NOW)).resolves.toBeUndefined();
    const logged = warn.mock.calls.flat().join(' ');
    expect(warn).toHaveBeenCalled();
    expect(logged).toContain('YAMLException');
    expect(logged).not.toContain('anna@example.test');
    expect(logged).not.toContain('$2b$10$');
  });
});
