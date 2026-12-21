import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { createJwt } from '@/lib/auth/jwt';
import { JWT_SECRET, makeTmpBotDir, rec, writeUsers } from '@/lib/push/__tests__/helpers';

vi.mock('web-push', () => ({
  sendNotification: vi.fn(),
  generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
}));

let dir: string;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';
const KEYS = { p256dh: 'p256', auth: 'auth' };

beforeEach(async () => {
  dir = makeTmpBotDir();
  vi.resetModules();
});

afterEach(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
  delete process.env.PUSH_DISABLED;
});

function req(method: string, id: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { 'content-type': 'application/json', ...headers };
  if (id) h.authorization = `Bearer ${createJwt({ id, email: `${id}@example.test`, role: 'x' }, JWT_SECRET)}`;
  return new NextRequest('http://127.0.0.1:3001/api/push/subscriptions', {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const route = () => import('../subscriptions/route');
const store = () => import('@/lib/push/store');
const ws = (id: string) => path.join(dir, 'users', id);
const ORIGIN = { origin: 'https://app.example.test' };

describe('/api/push/subscriptions', () => {
  it('401 without user', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const { GET, POST, PATCH, DELETE } = await route();
    for (const handler of [GET, POST, PATCH, DELETE]) {
      expect((await handler(req('GET', null))).status).toBe(401);
    }
  });

  it('400 on invalid body', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const { POST, PATCH } = await route();
    expect((await POST(req('POST', 'anna', { endpoint: 'nope' }, ORIGIN))).status).toBe(400);
    expect((await POST(req('POST', 'anna', { endpoint: 'http://fcm.googleapis.com/x', keys: KEYS, label: 'x' }, ORIGIN))).status).toBe(400);
    expect((await PATCH(req('PATCH', 'anna', { endpoint: ENDPOINT, prefs: { bogus: true } }))).status).toBe(400);
  });

  it('400 when Origin header missing or not https', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const { POST } = await route();
    const body = { endpoint: ENDPOINT, keys: KEYS, label: 'iPhone' };
    const variants: Record<string, string>[] = [{}, { origin: 'http://app.example.test' }, { origin: 'not a url' }];
    for (const headers of variants) {
      const res = await POST(req('POST', 'anna', body, headers));
      expect(res.status).toBe(400);
      expect((await res.json()).detail).toBe('Benachrichtigungen brauchen HTTPS');
    }
    expect((await store()).readSubscriptions(ws('anna'))).toEqual([]);
  });

  it('accepts http://localhost and http://127.0.0.1 for local dev', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const { POST } = await route();
    const body = { endpoint: ENDPOINT, keys: KEYS, label: 'Dev' };
    expect((await POST(req('POST', 'anna', body, { origin: 'http://localhost:3000' }))).status).toBe(200);
    expect((await POST(req('POST', 'anna', body, { origin: 'http://127.0.0.1:3000' }))).status).toBe(200);
  });

  it('stores Origin header as origin, ignores request.url', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const { POST } = await route();
    const res = await POST(req('POST', 'anna', { endpoint: ENDPOINT, keys: KEYS, label: 'iPhone' }, ORIGIN));
    expect(res.status).toBe(200);
    const saved = (await store()).readSubscriptions(ws('anna'));
    expect(saved).toHaveLength(1);
    expect(saved[0].origin).toBe('https://app.example.test');
    expect(saved[0].keys).toEqual(KEYS);
    expect(await res.json()).not.toHaveProperty('keys');
  });

  it('GET returns this user\'s records without keys but with endpoint', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/a'));
    await s.upsertSubscription(ws('ben'), rec('https://fcm.googleapis.com/b'));
    const { GET } = await route();
    const list = await (await GET(req('GET', 'anna'))).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ endpoint: 'https://fcm.googleapis.com/a', label: 'Gerät', origin: 'https://app.test' });
    expect(list[0]).toHaveProperty('prefs');
    expect(list[0]).toHaveProperty('quiet');
    expect(list[0]).toHaveProperty('badge');
    expect(list[0]).not.toHaveProperty('keys');
  });

  it('subscribing removes the endpoint from other workspaces and keeps prefs on re-subscribe', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    await s.upsertSubscription(ws('anna'), rec(ENDPOINT));
    const { POST, PATCH } = await route();
    await POST(req('POST', 'ben', { endpoint: ENDPOINT, keys: KEYS, label: 'Gerät' }, ORIGIN));
    expect(s.readSubscriptions(ws('anna'))).toEqual([]);
    await PATCH(req('PATCH', 'ben', { endpoint: ENDPOINT, prefs: { job_completed: true } }));
    await POST(req('POST', 'ben', { endpoint: ENDPOINT, keys: KEYS, label: 'Neu' }, ORIGIN));
    const [saved] = s.readSubscriptions(ws('ben'));
    expect(saved.label).toBe('Neu');
    expect(saved.prefs.job_completed).toBe(true);
  });

  it('rejects endpoints outside the known push services (SSRF guard)', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const { POST, PATCH } = await route();
    for (const endpoint of ['https://127.0.0.1/x', 'https://localhost/x', 'https://10.0.0.1/x', 'https://169.254.169.254/x', 'https://internal.lan/hook', 'https://fcm.googleapis.com.evil.test/x']) {
      const res = await POST(req('POST', 'anna', { endpoint, keys: KEYS, label: 'x' }, ORIGIN));
      expect(res.status).toBe(400);
      expect((await PATCH(req('PATCH', 'anna', { endpoint, prefs: { job_completed: true } }))).status).toBe(400);
    }
    expect((await store()).readSubscriptions(ws('anna'))).toEqual([]);
  });

  it('renewal: replaces carries prefs, quiet hours and badge over and removes the old record', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    const OLD = 'https://fcm.googleapis.com/old';
    const old = rec(OLD, {
      label: 'Alt',
      created_at: '2026-01-01T00:00:00.000Z',
      quiet: { enabled: true, from: '23:00', to: '06:00', tz: 'Europe/Berlin' },
      badge: { messages: false, reviews: true, actions: false },
    });
    old.prefs.job_completed = true;
    old.prefs.new_message = false;
    await s.upsertSubscription(ws('anna'), old);
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/other'));
    const { POST } = await route();
    const res = await POST(req('POST', 'anna', { endpoint: ENDPOINT, keys: KEYS, label: 'Neu', replaces: OLD }, ORIGIN));
    expect(res.status).toBe(200);
    const list = s.readSubscriptions(ws('anna'));
    expect(list.map((r) => r.endpoint).sort()).toEqual(['https://fcm.googleapis.com/other', ENDPOINT].sort());
    const renewed = list.find((r) => r.endpoint === ENDPOINT)!;
    expect(renewed).toMatchObject({ label: 'Neu', created_at: old.created_at, quiet: old.quiet, badge: old.badge });
    expect(renewed.prefs).toEqual(old.prefs);
  });

  it('renewal: replaces keeps the quota warning of the old device', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    const OLD = 'https://fcm.googleapis.com/old';
    await s.upsertSubscription(ws('anna'), rec(OLD, { quota_warn: { enabled: true, percent: 95 } }));
    const { POST } = await route();
    expect((await POST(req('POST', 'anna', { endpoint: ENDPOINT, keys: KEYS, label: 'Neu', replaces: OLD }, ORIGIN))).status).toBe(200);
    expect(s.readSubscriptions(ws('anna')).find((r) => r.endpoint === ENDPOINT)?.quota_warn).toEqual({ enabled: true, percent: 95 });
  });

  it('renewal: replaces of another user\'s device copies nothing and removes nothing', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    const bens = rec('https://fcm.googleapis.com/bens', { quiet: { enabled: true, from: '01:00', to: '02:00', tz: 'UTC' } });
    await s.upsertSubscription(ws('ben'), bens);
    const { POST } = await route();
    await POST(req('POST', 'anna', { endpoint: ENDPOINT, keys: KEYS, label: 'x', replaces: bens.endpoint }, ORIGIN));
    expect(s.readSubscriptions(ws('ben'))).toHaveLength(1);
    expect(s.readSubscriptions(ws('anna'))[0].quiet.enabled).toBe(false);
  });

  it('non-admin gets admin-only types off by default', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const { POST } = await route();
    await POST(req('POST', 'ben', { endpoint: ENDPOINT, keys: KEYS, label: 'x' }, ORIGIN));
    const [saved] = (await store()).readSubscriptions(ws('ben'));
    expect(saved.prefs.gui_update).toBe(false);
    expect(saved.prefs.others_alerts).toBe(false);
    expect(saved.prefs.new_message).toBe(true);
  });

  it('403 when PUSH_DISABLED', async () => {
    writeUsers(dir, ['anna', 'ben']);
    process.env.PUSH_DISABLED = 'true';
    const { GET, POST, PATCH, DELETE } = await route();
    const res = await GET(req('GET', 'anna'));
    expect(res.status).toBe(403);
    expect((await res.json()).detail).toBe('Push ist deaktiviert');
    expect((await POST(req('POST', 'anna', { endpoint: ENDPOINT, keys: KEYS, label: 'x' }, ORIGIN))).status).toBe(403);
    expect((await PATCH(req('PATCH', 'anna', { endpoint: ENDPOINT, prefs: {} }))).status).toBe(403);
    expect((await DELETE(req('DELETE', 'anna', { endpoint: ENDPOINT }))).status).toBe(403);
  });

  it('PATCH only touches own workspace', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/a'));
    const { PATCH } = await route();
    const res = await PATCH(req('PATCH', 'ben', { endpoint: 'https://fcm.googleapis.com/a', prefs: { new_message: false } }));
    expect(res.status).toBe(404);
    expect(s.readSubscriptions(ws('anna'))[0].prefs.new_message).toBe(true);
  });

  it('PATCH updates prefs, quiet and badge of one device', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/a'));
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/b'));
    const { PATCH } = await route();
    const quiet = { enabled: true, from: '23:00', to: '06:30', tz: 'Europe/Berlin' };
    const badge = { messages: false, reviews: true, actions: true };
    const res = await PATCH(req('PATCH', 'anna', { endpoint: 'https://fcm.googleapis.com/a', prefs: { job_completed: true }, quiet, badge }));
    expect(res.status).toBe(200);
    const [a, b] = s.readSubscriptions(ws('anna'));
    expect(a.prefs.job_completed).toBe(true);
    expect(a.quiet).toEqual(quiet);
    expect(a.badge).toEqual(badge);
    expect(b.prefs.job_completed).toBe(false);
  });

  it('PATCH with admin-only type is rejected for non-admin (403)', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    await s.upsertSubscription(ws('ben'), rec('https://fcm.googleapis.com/b'));
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/a'));
    const { PATCH } = await route();
    expect((await PATCH(req('PATCH', 'ben', { endpoint: 'https://fcm.googleapis.com/b', prefs: { gui_update: true } }))).status).toBe(403);
    expect((await PATCH(req('PATCH', 'ben', { endpoint: 'https://fcm.googleapis.com/b', prefs: { others_alerts: false } }))).status).toBe(403);
    expect((await PATCH(req('PATCH', 'anna', { endpoint: 'https://fcm.googleapis.com/a', prefs: { others_alerts: true } }))).status).toBe(200);
  });

  it('PATCH quiet validates HH:MM and tz', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/a'));
    const { PATCH } = await route();
    const bad = [
      { enabled: true, from: '25:00', to: '06:00', tz: 'UTC' },
      { enabled: true, from: '22:00', to: '6:00', tz: 'UTC' },
      { enabled: true, from: '22:00', to: '06:00', tz: 'Mars/Olympus' },
    ];
    for (const quiet of bad) {
      expect((await PATCH(req('PATCH', 'anna', { endpoint: 'https://fcm.googleapis.com/a', quiet }))).status).toBe(400);
    }
    expect(s.readSubscriptions(ws('anna'))[0].quiet.enabled).toBe(false);
  });

  it('PATCH stores quota_warn for one device and rejects other shares and extra keys', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/a'));
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/b'));
    const { PATCH } = await route();
    const patch = (quota_warn: unknown) => PATCH(req('PATCH', 'anna', { endpoint: 'https://fcm.googleapis.com/a', quota_warn }));
    expect((await patch({ enabled: true, percent: 95 })).status).toBe(200);
    const [a, b] = s.readSubscriptions(ws('anna'));
    expect(a.quota_warn).toEqual({ enabled: true, percent: 95 });
    expect(b.quota_warn).not.toEqual({ enabled: true, percent: 95 });
    for (const bad of [{ enabled: true, percent: 85 }, { enabled: 'yes', percent: 90 }, { enabled: true, percent: 90, extra: 1 }, { percent: 90 }]) {
      expect((await patch(bad)).status).toBe(400);
    }
    expect(s.readSubscriptions(ws('anna'))[0].quota_warn).toEqual({ enabled: true, percent: 95 });
  });

  it('DELETE removes only own device', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const s = await store();
    await s.upsertSubscription(ws('anna'), rec('https://fcm.googleapis.com/a'));
    const { DELETE } = await route();
    expect(await (await DELETE(req('DELETE', 'ben', { endpoint: 'https://fcm.googleapis.com/a' }))).json()).toEqual({ removed: false });
    expect(s.readSubscriptions(ws('anna'))).toHaveLength(1);
    expect(await (await DELETE(req('DELETE', 'anna', { endpoint: 'https://fcm.googleapis.com/a' }))).json()).toEqual({ removed: true });
    expect(s.readSubscriptions(ws('anna'))).toEqual([]);
  });

  it('single-user workspace is BOT_DIR, multi-user is users/<id>', async () => {
    writeUsers(dir, ['solo'], {}, { workspaces: false });
    let handlers = await route();
    await handlers.POST(req('POST', 'solo', { endpoint: ENDPOINT, keys: KEYS, label: 'x' }, ORIGIN));
    expect(fs.existsSync(path.join(dir, '.data', 'push-subscriptions.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'users', 'solo', '.data', 'push-subscriptions.json'))).toBe(false);

    fs.rmSync(path.join(dir, '.data', 'push-subscriptions.json'));
    vi.resetModules();
    writeUsers(dir, ['anna', 'ben']);
    handlers = await route();
    await handlers.POST(req('POST', 'ben', { endpoint: ENDPOINT, keys: KEYS, label: 'x' }, ORIGIN));
    expect(fs.existsSync(path.join(dir, 'users', 'ben', '.data', 'push-subscriptions.json'))).toBe(true);
    expect(fs.existsSync(path.join(dir, '.data', 'push-subscriptions.json'))).toBe(false);
  });
});

describe('/api/push/vapid-public', () => {
  it('returns the public key, 401 without user, disabled flag when off', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const { GET } = await import('../vapid-public/route');
    expect((await GET(req('GET', null))).status).toBe(401);
    const ok = await (await GET(req('GET', 'anna'))).json();
    expect(ok).toEqual({ publicKey: 'pub', disabled: false, multiUser: true });
    process.env.PUSH_DISABLED = '1';
    expect(await (await GET(req('GET', 'anna'))).json()).toMatchObject({ disabled: true });
  });
});
