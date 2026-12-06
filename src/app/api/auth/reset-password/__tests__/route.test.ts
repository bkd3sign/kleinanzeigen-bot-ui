import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';

let tmpDir: string;
const TOKEN = 'reset-token-1';
const PLACEHOLDER = '${KLEINANZEIGEN_BOT_PASSWORD}';

function writeUsers(role: 'admin' | 'user') {
  fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump({
    jwt_secret: 'test-secret',
    invites: [],
    users: [{
      id: 'max_example.test',
      email: 'max@example.test',
      password_hash: 'x',
      role,
      display_name: 'Max',
      created_at: new Date().toISOString(),
      reset_token_hash: crypto.createHash('sha256').update(TOKEN).digest('hex'),
      reset_token_expires: new Date(Date.now() + 3600_000).toISOString(),
    }],
  }));
}

async function reset(password: string) {
  const { POST } = await import('../route');
  return POST(new NextRequest('http://localhost/api/auth/reset-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: TOKEN, password }),
  }));
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-test-'));
  process.env.BOT_DIR = tmpDir;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('POST /api/auth/reset-password — ${VAR} placeholder', () => {
  it('rejects a placeholder for a non-admin with a German 400 and keeps the token', async () => {
    writeUsers('user');
    const res = await reset(PLACEHOLDER);
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toMatch(/Platzhalter/);
    const after = yaml.load(fs.readFileSync(path.join(tmpDir, 'users.yaml'), 'utf-8')) as {
      users: Array<{ password_hash: string; reset_token_hash?: string }>;
    };
    expect(after.users[0].password_hash).toBe('x');
    expect(after.users[0].reset_token_hash).toBeDefined();
  });

  it('accepts a placeholder for an admin', async () => {
    writeUsers('admin');
    const res = await reset(PLACEHOLDER);
    expect(res.status).toBe(200);
  });

  it('accepts a normal password for a non-admin', async () => {
    writeUsers('user');
    const res = await reset('a-normal-password');
    expect(res.status).toBe(200);
  });
});

describe('POST /api/auth/reset-password — push lost-phone protection (token-based reset)', () => {
  it('admin reset removes the target user\'s subscriptions only', async () => {
    fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump({
      jwt_secret: 'test-secret',
      invites: [],
      users: [
        {
          id: 'max_example.test', email: 'max@example.test', password_hash: 'x', role: 'user', display_name: 'Max',
          created_at: new Date().toISOString(),
          reset_token_hash: crypto.createHash('sha256').update(TOKEN).digest('hex'),
          reset_token_expires: new Date(Date.now() + 3600_000).toISOString(),
        },
        { id: 'eva_example.test', email: 'eva@example.test', password_hash: 'y', role: 'admin', display_name: 'Eva', created_at: new Date().toISOString() },
      ],
    }));
    const maxWs = path.join(tmpDir, 'users', 'max_example.test');
    const evaWs = path.join(tmpDir, 'users', 'eva_example.test');
    fs.mkdirSync(maxWs, { recursive: true });
    fs.mkdirSync(evaWs, { recursive: true });
    const sub = (endpoint: string) => JSON.stringify([{ endpoint }]);
    fs.writeFileSync(path.join(maxWs, '.push-subscriptions.json'), sub('https://p/max-phone'));
    fs.writeFileSync(path.join(evaWs, '.push-subscriptions.json'), sub('https://p/eva-phone'));

    const res = await reset('a-normal-password');
    expect(res.status).toBe(200);
    const { readSubscriptions } = await import('@/lib/push/store');
    expect(readSubscriptions(maxWs)).toEqual([]);
    expect(readSubscriptions(evaWs)).toHaveLength(1);
  });
});
