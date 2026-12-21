import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { createJwt } from '@/lib/auth/jwt';
import { JWT_SECRET, makeTmpBotDir, rec, writeUsers } from '@/lib/push/__tests__/helpers';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...args),
  generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
}));

let dir: string;

beforeEach(async () => {
  dir = makeTmpBotDir();
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({ statusCode: 201 });
  vi.resetModules();
});

afterEach(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
  delete process.env.PUSH_DISABLED;
});

function req(id: string | null, body: unknown) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (id) headers.authorization = `Bearer ${createJwt({ id, email: `${id}@example.test`, role: 'x' }, JWT_SECRET)}`;
  return new NextRequest('http://127.0.0.1:3001/api/push/test', { method: 'POST', headers, body: JSON.stringify(body) });
}

async function setup() {
  writeUsers(dir, ['anna', 'ben']);
  const store = await import('@/lib/push/store');
  await store.upsertSubscription(path.join(dir, 'users', 'anna'), rec('https://fcm.googleapis.com/p/phone'));
  await store.upsertSubscription(path.join(dir, 'users', 'anna'), rec('https://fcm.googleapis.com/p/laptop'));
  await store.upsertSubscription(path.join(dir, 'users', 'ben'), rec('https://fcm.googleapis.com/p/ben'));
  return (await import('../test/route')).POST;
}

describe('POST /api/push/test', () => {
  it('401 without user', async () => {
    const POST = await setup();
    expect((await POST(req(null, { endpoint: 'https://fcm.googleapis.com/p/phone' }))).status).toBe(401);
  });

  it('sends the test message to that endpoint only', async () => {
    const POST = await setup();
    const res = await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/phone' }));
    expect(res.status).toBe(200);
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0][0].endpoint).toBe('https://fcm.googleapis.com/p/phone');
    const payload = JSON.parse(sendNotification.mock.calls[0][1] as string);
    expect(payload.notification).toMatchObject({
      title: 'Testbenachrichtigung',
      body: 'Push funktioniert – Mitteilungen kommen auf diesem Gerät an.',
      navigate: 'https://app.test/account',
      tag: 'test',
    });
    expect(payload.type).toBe('action_required');
  });

  it('400 on invalid body, 404 for another user\'s endpoint, nothing sent', async () => {
    const POST = await setup();
    expect((await POST(req('anna', {}))).status).toBe(400);
    expect((await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/ben' }))).status).toBe(404);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('403 when PUSH_DISABLED', async () => {
    const POST = await setup();
    process.env.PUSH_DISABLED = 'true';
    const res = await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/phone' }));
    expect(res.status).toBe(403);
    expect((await res.json()).detail).toBe('Push ist deaktiviert');
  });

  it('6th test push within a minute → 429', async () => {
    const POST = await setup();
    for (let i = 0; i < 5; i++) expect((await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/phone' }))).status).toBe(200);
    const res = await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/phone' }));
    expect(res.status).toBe(429);
    expect((await res.json()).detail).toBe('Zu viele Testbenachrichtigungen – bitte kurz warten');
    // another user has their own budget
    expect((await POST(req('ben', { endpoint: 'https://fcm.googleapis.com/p/ben' }))).status).toBe(200);
  });
});

describe('POST /api/push/test — delivery result', () => {
  const phone = path.join('users', 'anna');

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('ignores type preference and quiet hours (explicit self-test)', async () => {
    const POST = await setup();
    const store = await import('@/lib/push/store');
    const ws = path.join(dir, phone);
    await store.upsertSubscription(
      ws,
      rec('https://fcm.googleapis.com/p/quiet', {
        prefs: { ...rec('x').prefs, action_required: false },
        quiet: { enabled: true, from: '00:00', to: '23:59', tz: 'UTC' },
      }),
    );
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    const res = await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/quiet' }));
    expect(res.status).toBe(200);
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('410 with German detail when the push service says the subscription is gone, and removes it', async () => {
    const POST = await setup();
    sendNotification.mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 410 }));
    const res = await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/phone' }));
    expect(res.status).toBe(410);
    expect((await res.json()).detail).toMatch(/nicht mehr registriert/);
    const store = await import('@/lib/push/store');
    expect(store.readSubscriptions(path.join(dir, phone)).map((r) => r.endpoint)).toEqual(['https://fcm.googleapis.com/p/laptop']);
  });

  it('404 from the push service also counts as gone', async () => {
    const POST = await setup();
    sendNotification.mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 404 }));
    expect((await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/phone' }))).status).toBe(410);
  });

  it('502 with German detail on other send errors, subscription kept', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const POST = await setup();
    sendNotification.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 500 }));
    const res = await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/phone' }));
    expect(res.status).toBe(502);
    expect((await res.json()).detail).toMatch(/nicht angenommen/);
    const store = await import('@/lib/push/store');
    expect(store.readSubscriptions(path.join(dir, phone))).toHaveLength(2);
  });

  it('502 on a network error without status code', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const POST = await setup();
    sendNotification.mockRejectedValue(new Error('Socket timeout'));
    expect((await POST(req('anna', { endpoint: 'https://fcm.googleapis.com/p/phone' }))).status).toBe(502);
  });
});
