import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import jwt from 'jsonwebtoken';
import { NextRequest } from 'next/server';
import { createJwt } from '@/lib/auth/jwt';
import { ACCESS_COOKIE } from '@/lib/auth/cookies';

const SECRET = 'msgimg-secret';
const IMAGE_URL = 'https://img.kleinanzeigen.de/api/v1/prod-ads/images/a.jpg';
let tmpDir: string;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msgimg-test-'));
  process.env.BOT_DIR = tmpDir;
  fetchMock = vi.fn(async () => new Response(Buffer.from([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }));
  vi.stubGlobal('fetch', fetchMock);
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

type U = { id: string; email: string; role: string; password_hash: string; display_name: string; token_version?: number };
const user = (id: string, extra: Partial<U> = {}): U => ({ id, email: `${id}@example.test`, role: 'user', password_hash: 'x', display_name: id, ...extra });

function writeUsers(users: U[]) {
  fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump({ jwt_secret: SECRET, invites: [], users }));
}

async function get(token: string | null, url = IMAGE_URL) {
  const { GET } = await import('../route');
  const headers: Record<string, string> = token ? { cookie: `${ACCESS_COOKIE}=${token}` } : {};
  return GET(new NextRequest(`http://localhost/api/messages/image?url=${encodeURIComponent(url)}`, { headers }));
}

describe('GET /api/messages/image — auth', () => {
  it('serves a live single user (workspace === BOT_DIR)', async () => {
    const owner = user('owner');
    writeUsers([owner]);
    const res = await get(createJwt(owner, SECRET));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
  });

  it('serves a live user of a multi-user setup (workspace !== BOT_DIR)', async () => {
    const a = user('a');
    writeUsers([a, user('b')]);
    expect((await get(createJwt(a, SECRET))).status).toBe(200);
  });

  it('answers 401, not 500, for an expired token', async () => {
    const owner = user('owner');
    writeUsers([owner]);
    const expired = jwt.sign({ sub: 'owner', email: owner.email, role: 'user', tv: 0, exp: Math.floor(Date.now() / 1000) - 60 }, SECRET, { algorithm: 'HS256' });
    expect((await get(expired)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a revoked session (stale token_version) and a deleted user', async () => {
    const owner = user('owner', { token_version: 0 });
    writeUsers([{ ...owner, token_version: 2 }]);
    expect((await get(createJwt(owner, SECRET))).status).toBe(401);
    writeUsers([user('someone-else')]);
    expect((await get(createJwt(owner, SECRET))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a request without a token', async () => {
    writeUsers([user('owner')]);
    expect((await get(null)).status).toBe(401);
  });
});

describe('GET /api/messages/image — upstream answer', () => {
  const owner = user('owner');

  it.each(['image/svg+xml', 'text/html', 'application/octet-stream'])('replaces a %s answer by the placeholder', async (type) => {
    writeUsers([owner]);
    fetchMock.mockResolvedValue(new Response('<script>alert(1)</script>', { headers: { 'content-type': type } }));
    const res = await get(createJwt(owner, SECRET));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect((await res.arrayBuffer()).byteLength).toBeLessThan(200);
  });

  it('passes a png through and drops content-type parameters', async () => {
    writeUsers([owner]);
    fetchMock.mockResolvedValue(new Response(Buffer.from([9]), { headers: { 'content-type': 'image/png; charset=binary' } }));
    const res = await get(createJwt(owner, SECRET));
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it('still refuses hosts outside kleinanzeigen.de', async () => {
    writeUsers([owner]);
    expect((await get(createJwt(owner, SECRET), 'https://evil.example.test/a.jpg')).status).toBe(400);
  });
});

describe('GET /api/messages/image — URL and redirect guards', () => {
  const owner = user('owner');

  it('rejects plain http even on the kleinanzeigen host', async () => {
    writeUsers([owner]);
    const res = await get(createJwt(owner, SECRET), 'http://img.kleinanzeigen.de/api/v1/x.jpg');
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never follows redirects and serves the placeholder for a 302', async () => {
    writeUsers([owner]);
    fetchMock.mockResolvedValue(new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }));
    const res = await get(createJwt(owner, SECRET), 'https://img.kleinanzeigen.de/x.jpg');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://img.kleinanzeigen.de/x.jpg',
      expect.objectContaining({ redirect: 'manual', signal: expect.any(AbortSignal) }),
    );
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it.each([
    'https://internal.kleinanzeigen.de/a.jpg',
    'https://www.kleinanzeigen.de/a.jpg',
    'https://img.kleinanzeigen.de:8443/a.jpg',
    'https://img.kleinanzeigen.de.example.com/a.jpg',
  ])('rejects %s without contacting it', async (url) => {
    writeUsers([owner]);
    const res = await get(createJwt(owner, SECRET), url);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fetches the ad image URL rebuilt from the allowed host, keeping path and query', async () => {
    writeUsers([owner]);
    const url = 'https://img.kleinanzeigen.de/api/v1/prod-ads/images/ab/abc?rule=$_2.JPG';
    expect((await get(createJwt(owner, SECRET), url)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: 'manual' }));
  });
});
