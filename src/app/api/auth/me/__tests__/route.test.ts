import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { createJwt } from '@/lib/auth/jwt';
import { JWT_SECRET, makeTmpBotDir, writeUsers } from '@/lib/push/__tests__/helpers';

vi.mock('@/lib/messaging/gateway', () => ({ initMessaging: vi.fn() }));

let dir: string;

beforeEach(() => {
  dir = makeTmpBotDir();
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

async function get(id: string, tokenVersion = 0) {
  const token = createJwt({ id, email: `${id}@example.test`, role: 'x', token_version: tokenVersion }, JWT_SECRET);
  const { GET } = await import('../route');
  return GET(new NextRequest('http://localhost/api/auth/me', { headers: { authorization: `Bearer ${token}` } }));
}

describe('GET /api/auth/me', () => {
  it('returns the live profile of a signed-in user (multi-user)', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const res = await get('anna');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: 'anna', email: 'anna@example.test' });
  });

  it('answers 401 after the session was revoked by a password change', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const file = path.join(dir, 'users.yaml');
    const data = yaml.load(fs.readFileSync(file, 'utf-8')) as { users: Array<{ id: string; token_version?: number }> };
    data.users.find((u) => u.id === 'anna')!.token_version = 1;
    fs.writeFileSync(file, yaml.dump(data));
    expect((await get('anna', 0)).status).toBe(401);
    expect((await get('anna', 1)).status).toBe(200);
  });
});
