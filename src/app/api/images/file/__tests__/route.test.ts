import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { createJwt } from '@/lib/auth/jwt';
import { ACCESS_COOKIE } from '@/lib/auth/cookies';

const SECRET = 'image-test-secret';
let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'imgfile-test-'));
  process.env.BOT_DIR = tmpDir;
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

function writeUsers(users: Array<Record<string, unknown>>) {
  fs.writeFileSync(path.join(tmpDir, 'users.yaml'), yaml.dump({ jwt_secret: SECRET, invites: [], users }));
}

async function get(token: string) {
  const { GET } = await import('../route');
  return GET(new NextRequest('http://localhost/api/images/file?file=ads/a/ad.yaml&name=x.png', {
    headers: { cookie: `${ACCESS_COOKIE}=${token}` },
  }));
}

describe('GET /api/images/file — live user validation', () => {
  it('rejects a token with a stale token_version', async () => {
    const user = { id: 'b', email: 'b@example.test', role: 'user', password_hash: 'x', display_name: 'b', token_version: 2 };
    writeUsers([user]);
    const res = await get(createJwt({ ...user, token_version: 1 }, SECRET));
    expect(res.status).toBe(401);
  });

  it('rejects a token of a user that no longer exists', async () => {
    writeUsers([{ id: 'other', email: 'o@example.test', role: 'user', password_hash: 'x', display_name: 'o' }]);
    const res = await get(createJwt({ id: 'b', email: 'b@example.test', role: 'user' }, SECRET));
    expect(res.status).toBe(401);
  });

  it('serves the image for a valid live user', async () => {
    const user = { id: 'b', email: 'b@example.test', role: 'user', password_hash: 'x', display_name: 'b' };
    writeUsers([user]);
    const adDir = path.join(tmpDir, 'users', 'b', 'ads', 'a');
    fs.mkdirSync(adDir, { recursive: true });
    fs.writeFileSync(path.join(adDir, 'x.png'), 'png');
    const res = await get(createJwt(user, SECRET));
    expect(res.status).toBe(200);
  });
});

describe('GET /api/images/file — thumbnails (w)', () => {
  const userB = { id: 'b', email: 'b@example.test', role: 'user', password_hash: 'x', display_name: 'b' };

  async function seedJpeg(userId: string) {
    const adDir = path.join(tmpDir, 'users', userId, 'ads', 'a');
    fs.mkdirSync(adDir, { recursive: true });
    const buf = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#cc3333' } }).jpeg().toBuffer();
    fs.writeFileSync(path.join(adDir, 'x.jpg'), buf);
    return { adDir, size: buf.length };
  }

  async function getWith(query: string, token?: string) {
    const { GET } = await import('../route');
    return GET(new NextRequest(`http://localhost/api/images/file?file=ads/a/ad.yaml&name=x.jpg${query}`, {
      headers: token ? { cookie: `${ACCESS_COOKIE}=${token}` } : {},
    }));
  }

  it('w=320 returns thumbnail', async () => {
    writeUsers([userB]);
    const { size } = await seedJpeg('b');
    const res = await getWith('&w=320', createJwt(userB, SECRET));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('private, max-age=86400');
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.length).toBeLessThan(size);
    expect((await sharp(body).metadata()).width).toBe(320);
    expect(fs.existsSync(path.join(tmpDir, 'users', 'b', '.cache', 'thumbs'))).toBe(true);
    expect(fs.readdirSync(path.join(tmpDir, 'users', 'b', 'ads', 'a'))).toEqual(['x.jpg']);
  });

  it('answers 304 for a matching ETag without generating again', async () => {
    writeUsers([userB]);
    await seedJpeg('b');
    const token = createJwt(userB, SECRET);
    const first = await getWith('&w=160', token);
    const etag = first.headers.get('etag')!;
    const { GET } = await import('../route');
    const res = await GET(new NextRequest('http://localhost/api/images/file?file=ads/a/ad.yaml&name=x.jpg&w=160', {
      headers: { cookie: `${ACCESS_COOKIE}=${token}`, 'if-none-match': etag },
    }));
    expect(res.status).toBe(304);
    const full = await getWith('', token);
    expect(full.headers.get('etag')).not.toBe(etag);
  });

  it('w=999 → 400', async () => {
    writeUsers([userB]);
    await seedJpeg('b');
    expect((await getWith('&w=999', createJwt(userB, SECRET))).status).toBe(400);
    expect((await getWith('&w=abc', createJwt(userB, SECRET))).status).toBe(400);
  });

  it('no w returns original', async () => {
    writeUsers([userB]);
    const { size } = await seedJpeg('b');
    const res = await getWith('', createJwt(userB, SECRET));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
    expect(Buffer.from(await res.arrayBuffer()).length).toBe(size);
    expect(fs.existsSync(path.join(tmpDir, 'users', 'b', '.cache'))).toBe(false);
  });

  it('401 without user', async () => {
    writeUsers([userB]);
    await seedJpeg('b');
    expect((await getWith('&w=320')).status).toBe(401);
    expect(fs.existsSync(path.join(tmpDir, 'users', 'b', '.cache'))).toBe(false);
  });

  it('unauthenticated w=999 → 401, not 400', async () => {
    writeUsers([userB]);
    await seedJpeg('b');
    expect((await getWith('&w=999')).status).toBe(401);
  });

  it('failed generation serves the original without the thumbnail ETag or long cache', async () => {
    writeUsers([userB]);
    const adDir = path.join(tmpDir, 'users', 'b', 'ads', 'a');
    fs.mkdirSync(adDir, { recursive: true });
    fs.writeFileSync(path.join(adDir, 'x.jpg'), 'not an image');
    const token = createJwt(userB, SECRET);
    const res = await getWith('&w=320', token);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('not an image');
    expect(res.headers.get('etag')).not.toContain('-w');
    expect(res.headers.get('cache-control')).toBe('private, max-age=3600');
    // A client revalidating with that ETag must not get a 304 for the thumbnail URL.
    const { GET } = await import('../route');
    const again = await GET(new NextRequest('http://localhost/api/images/file?file=ads/a/ad.yaml&name=x.jpg&w=320', {
      headers: { cookie: `${ACCESS_COOKIE}=${token}`, 'if-none-match': res.headers.get('etag')! },
    }));
    expect(again.status).toBe(200);
  });

  it('a GIF with w answers 304 on revalidation (never resized, so one ETag)', async () => {
    writeUsers([userB]);
    const adDir = path.join(tmpDir, 'users', 'b', 'ads', 'a');
    fs.mkdirSync(adDir, { recursive: true });
    const gif = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#33cc33' } }).gif().toBuffer();
    fs.writeFileSync(path.join(adDir, 'x.gif'), gif);
    const token = createJwt(userB, SECRET);
    const { GET } = await import('../route');
    const url = 'http://localhost/api/images/file?file=ads/a/ad.yaml&name=x.gif&w=320';
    const first = await GET(new NextRequest(url, { headers: { cookie: `${ACCESS_COOKIE}=${token}` } }));
    expect(first.status).toBe(200);
    const etag = first.headers.get('etag')!;
    expect(etag).not.toContain('-w');
    const again = await GET(new NextRequest(url, { headers: { cookie: `${ACCESS_COOKIE}=${token}`, 'if-none-match': etag } }));
    expect(again.status).toBe(304);
  });

  it('other workspace → 404', async () => {
    const userC = { id: 'c', email: 'c@example.test', role: 'user', password_hash: 'x', display_name: 'c' };
    writeUsers([userB, userC]);
    await seedJpeg('b');
    const res = await getWith('&w=320', createJwt(userC, SECRET));
    expect(res.status).toBe(404);
    expect(fs.existsSync(path.join(tmpDir, 'users', 'c', '.cache'))).toBe(false);
  });
});
