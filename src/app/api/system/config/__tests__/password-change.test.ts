import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { seedDataset } from '@/lib/store/__tests__/seed';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { createJwt } from '@/lib/auth/jwt';
import { ACCESS_COOKIE, REFRESH_COOKIE } from '@/lib/auth/cookies';

const SECRET = 'cfg-secret';
let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfgpw-test-'));
  process.env.BOT_DIR = tmpDir;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

type TestUser = { id: string; email: string; role: 'admin' | 'user'; password_hash: string; display_name: string; token_version: number };

const user = (id: string, role: 'admin' | 'user'): TestUser => ({
  id, email: `${id}@example.test`, role, password_hash: 'old-hash', display_name: id, token_version: 0,
});

function writeUsers(users: Array<Record<string, unknown>>) {
  fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump({ jwt_secret: SECRET, invites: [], users }));
}

async function putPassword(u: TestUser, password: string) {
  const { PUT } = await import('../route');
  return PUT(new NextRequest('http://localhost/api/system/config', {
    method: 'PUT',
    headers: { authorization: `Bearer ${createJwt(u, SECRET)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ login: { username: u.email, password } }),
  }));
}

function readUser(id: string) {
  const data = yaml.load(fs.readFileSync(path.join(tmpDir, 'users.yaml'), 'utf-8')) as { users: Array<Record<string, unknown>> };
  return data.users.find((x) => x.id === id)!;
}

function seedSub(ws: string) {
  fs.mkdirSync(ws, { recursive: true });
  seedDataset(ws, 'push-subscriptions', [{ endpoint: 'https://p/phone' }]);
}

describe('PUT /api/system/config — password change revokes other sessions', () => {
  it('single-user (workspace === BOT_DIR): bumps token_version, drops push devices, re-issues cookies', async () => {
    const a = user('owner', 'admin');
    writeUsers([a]);
    seedSub(tmpDir);

    const res = await putPassword(a, 'a-brand-new-password');
    expect(res.status).toBe(200);
    expect(readUser('owner').token_version).toBe(1);
    expect(readUser('owner').password_hash).not.toBe('old-hash');
    const { readSubscriptions } = await import('@/lib/push/store');
    expect(readSubscriptions(tmpDir)).toEqual([]);
    // The caller stays signed in through fresh cookies
    expect(res.cookies.get(ACCESS_COOKIE)?.value).toBeTruthy();
    expect(res.cookies.get(REFRESH_COOKIE)?.value).toBeTruthy();
  });

  it('multi-user (workspace !== BOT_DIR): only the caller is revoked', async () => {
    const a = user('owner', 'admin');
    const b = user('max', 'user');
    writeUsers([a, b]);
    const maxWs = path.join(tmpDir, 'users', 'max');
    const ownerWs = path.join(tmpDir, 'users', 'owner');
    seedSub(maxWs);
    seedSub(ownerWs);

    const res = await putPassword(b, 'another-new-password');
    expect(res.status).toBe(200);
    expect(readUser('max').token_version).toBe(1);
    expect(readUser('owner').token_version).toBe(0);
    const { readSubscriptions } = await import('@/lib/push/store');
    expect(readSubscriptions(maxWs)).toEqual([]);
    expect(readSubscriptions(ownerWs)).toHaveLength(1);
  });

  it('a request without a password change keeps sessions and subscriptions', async () => {
    const a = user('owner', 'admin');
    writeUsers([a]);
    seedSub(tmpDir);
    const { PUT } = await import('../route');
    const res = await PUT(new NextRequest('http://localhost/api/system/config', {
      method: 'PUT',
      headers: { authorization: `Bearer ${createJwt(a, SECRET)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ad_defaults: { contact: { name: 'X' } } }),
    }));
    expect(res.status).toBe(200);
    expect(readUser('owner').token_version).toBe(0);
    const { readSubscriptions } = await import('@/lib/push/store');
    expect(readSubscriptions(tmpDir)).toHaveLength(1);
    expect(res.cookies.get(ACCESS_COOKIE)).toBeUndefined();
  });
});
