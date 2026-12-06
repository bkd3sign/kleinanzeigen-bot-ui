import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';

let tmpDir: string;
const TOKEN = 'invite-token-1';

function writeUsers(users: Array<Record<string, unknown>>) {
  const data = {
    jwt_secret: 'test-secret',
    users,
    invites: [{
      token_hash: crypto.createHash('sha256').update(TOKEN).digest('hex'),
      created_by: 'admin',
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
    }],
  };
  fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump(data));
}

const owner = (email: string) => ({
  email,
  password_hash: 'x',
  role: 'admin',
  display_name: 'Admin',
  created_at: new Date().toISOString(),
});

function readUsers() {
  return yaml.load(fs.readFileSync(path.join(tmpDir, 'users.yaml'), 'utf-8')) as {
    users: Array<{ email: string }>;
    invites: unknown[];
  };
}

async function register(email: string, ip = '10.0.0.1', password = 'password123') {
  const { POST } = await import('../route');
  return POST(new NextRequest('http://localhost/api/auth/register', {
    method: 'POST',
    headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, invite_token: TOKEN }),
  }));
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'register-test-'));
  process.env.BOT_DIR = tmpDir;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('POST /api/auth/register — identity collisions', () => {
  it('rejects an email differing only in case (409) and keeps the invite', async () => {
    writeUsers([{ ...owner('admin@example.test'), id: 'admin_example.test' }]);
    const res = await register('ADMIN@example.test');
    expect(res.status).toBe(409);
    const after = readUsers();
    expect(after.users).toHaveLength(1);
    expect(after.invites).toHaveLength(1);
  });

  it('rejects a different email that maps to the same generated user id', async () => {
    writeUsers([{ ...owner('a_b@x.test'), id: 'a_b_x.test' }]);
    const res = await register('a+b@x.test');
    expect(res.status).toBe(409);
    expect(readUsers().users).toHaveLength(1);
  });

  it('still registers a genuinely new user', async () => {
    writeUsers([{ ...owner('admin@example.test'), id: 'admin_example.test' }]);
    const res = await register('other@example.test');
    expect(res.status).toBe(200);
    expect(readUsers().users).toHaveLength(2);
  });
});

describe('POST /api/auth/register — failing owner migration', () => {
  it('leaves no half-registered user and keeps the invite', async () => {
    writeUsers([{ ...owner('admin@example.test'), id: 'admin_example.test' }]);
    // A file where the owner workspace directory must go makes the migration throw
    fs.mkdirSync(path.join(tmpDir, 'users'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'users', 'admin_example.test'), 'blocked');

    const res = await register('other@example.test');
    expect(res.status).toBe(500);
    const after = readUsers();
    expect(after.users).toHaveLength(1);
    expect(after.invites).toHaveLength(1);

    // The shared in-memory cache must not contain the user either
    const { loadUsers } = await import('@/lib/yaml/users');
    expect(loadUsers()?.users).toHaveLength(1);
  });
});

describe('POST /api/auth/register — rate limit key', () => {
  it('cannot be bypassed by rotating the leftmost X-Forwarded-For value', async () => {
    writeUsers([{ ...owner('admin@example.test'), id: 'admin_example.test' }]);
    let last = 0;
    for (let i = 0; i < 6; i++) {
      const res = await register('ADMIN@example.test', `1.1.1.${i}, 9.9.9.9`);
      last = res.status;
    }
    expect(last).toBe(429);
  });
});

describe('POST /api/auth/register — password placeholder', () => {
  it('rejects a ${VAR} placeholder with a German 400 and keeps the invite', async () => {
    writeUsers([{ ...owner('admin@example.test'), id: 'admin_example.test' }]);
    const res = await register('other@example.test', '10.0.0.1', '${KLEINANZEIGEN_BOT_PASSWORD}');
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toMatch(/Platzhalter/);
    const after = readUsers();
    expect(after.users).toHaveLength(1);
    expect(after.invites).toHaveLength(1);
  });
});

describe('POST /api/auth/register — invite redemption and failed saves', () => {
  it('lets one invite be redeemed only once, even when requests overlap', async () => {
    writeUsers([{ ...owner('admin@example.test'), id: 'admin_example.test' }]);
    // Both requests pass the bcrypt await together; only one may win the invite
    const [a, b] = await Promise.all([
      register('first@example.test', '10.0.0.1'),
      register('second@example.test', '10.0.0.2'),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
    const after = readUsers();
    expect(after.users).toHaveLength(2);
    expect(after.invites).toHaveLength(0);
  });

  it('leaves the shared cache unchanged when saving users.yaml fails', async () => {
    writeUsers([{ ...owner('admin@example.test'), id: 'admin_example.test' }]);
    const { loadUsers } = await import('@/lib/yaml/users');
    expect(loadUsers()?.users).toHaveLength(1);

    const realWrite = fs.writeFileSync;
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation(((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(file).includes('users.yaml')) throw new Error('disk full');
      return (realWrite as (...a: unknown[]) => void)(file, ...rest);
    }) as typeof fs.writeFileSync);
    try {
      const res = await register('other@example.test');
      expect(res.status).toBe(500);
    } finally {
      spy.mockRestore();
    }

    expect(loadUsers()?.users).toHaveLength(1);
    expect(loadUsers()?.invites).toHaveLength(1);
    expect(readUsers().users).toHaveLength(1);
  });
});
