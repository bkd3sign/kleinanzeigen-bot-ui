import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { createJwt } from '@/lib/auth/jwt';

const SECRET = 'loc-secret';
let tmpDir: string;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loc-test-'));
  process.env.BOT_DIR = tmpDir;
  fetchMock = vi.fn(async () => new Response(JSON.stringify([{ id: 1, name: 'Berlin', lat: 1, lng: 2, zipCode: '10115' }])));
  vi.stubGlobal('fetch', fetchMock);
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

type U = { id: string; email: string; role: string; password_hash: string; display_name: string };
const user = (id: string): U => ({ id, email: `${id}@example.test`, role: 'user', password_hash: 'x', display_name: id });

function writeUsers(users: U[]) {
  fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump({ jwt_secret: SECRET, invites: [], users }));
}

async function lookup(zip: string, who?: U, ip = '203.0.113.7') {
  const { GET } = await import('../route');
  const headers: Record<string, string> = { 'x-forwarded-for': ip };
  if (who) headers.authorization = `Bearer ${createJwt(who, SECRET)}`;
  return GET(new NextRequest(`http://localhost/api/system/locations?zipCode=${zip}`, { headers }));
}

describe('GET /api/system/locations', () => {
  it('refuses anonymous callers once users exist and never contacts Kleinanzeigen', async () => {
    writeUsers([user('owner')]);
    const res = await lookup('10115');
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('single-user: serves a signed-in user', async () => {
    const owner = user('owner');
    writeUsers([owner]);
    const res = await lookup('10115', owner);
    expect(res.status).toBe(200);
    expect((await res.json()).locations).toEqual([{ id: 1, name: 'Berlin', zipCode: '10115' }]);
  });

  it('multi-user: serves each signed-in user', async () => {
    const a = user('a');
    const b = user('b');
    writeUsers([a, b]);
    expect((await lookup('10115', b)).status).toBe(200);
    expect((await lookup('10117', a)).status).toBe(200);
  });

  it('stays open for the setup page while no user exists', async () => {
    const res = await lookup('10115');
    expect(res.status).toBe(200);
  });

  it('limits the Kleinanzeigen calls per caller', async () => {
    const owner = user('owner');
    writeUsers([owner]);
    let status = 200;
    let calls = 0;
    for (let zip = 10000; zip < 10100 && status === 200; zip++) {
      status = (await lookup(String(zip), owner)).status;
      calls++;
    }
    expect(status).toBe(429);
    expect(calls).toBeLessThanOrEqual(31);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(30);
  });

  it('remembers an empty answer for a while instead of asking again', async () => {
    const owner = user('owner');
    writeUsers([owner]);
    fetchMock.mockResolvedValue(new Response('[]'));
    await lookup('99999', owner);
    await lookup('99999', owner);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed zip code before any lookup', async () => {
    const res = await lookup('12ab5');
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
