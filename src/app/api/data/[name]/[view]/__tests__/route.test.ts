// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({ user: { workspace: '' } as { workspace: string } | null }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => {
    if (!h.user) throw new Error('Anmeldung erforderlich');
    return { id: 'u', role: 'user', workspace: h.user.workspace };
  },
}));

import { recordQuota, recordReputation } from '@/lib/store/history';
import { GET } from '../route';

let root: string;
let anna: string;
let ben: string;

const get = (name: string, view: string, query = '') =>
  GET(new NextRequest(`http://localhost/api/data/${name}/${view}${query}`), { params: Promise.resolve({ name, view }) });

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'data-route-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  anna = path.join(root, 'users', 'anna');
  ben = path.join(root, 'users', 'ben');
  fs.mkdirSync(anna, { recursive: true });
  fs.mkdirSync(ben, { recursive: true });
  const now = new Date();
  await recordReputation(anna, { ratingCount: 10 }, now);
  await recordReputation(ben, { ratingCount: 77 }, now);
  h.user = { workspace: anna };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('GET /api/data/:name/:view', () => {
  it('answers with the signed-in user\'s own data, whatever the request says', async () => {
    const res = await get('reputation', 'series', '?range=30d&workspace=' + encodeURIComponent(ben));
    expect(res.status).toBe(200);
    expect((await res.json()).ratingCount.at(-1)).toBe(10);
    h.user = { workspace: ben };
    expect((await (await get('reputation', 'series', '?range=1y')).json()).ratingCount.at(-1)).toBe(77);
  });

  it('is not answered without a signed-in user', async () => {
    h.user = null;
    expect((await get('reputation', 'series')).status).not.toBe(200);
  });

  it.each([
    ['unknown dataset', 'nope', 'history'],
    ['unknown view', 'reputation', 'raw'],
    ['a dataset only the server reads', 'publish-log', 'history'],
    ['an inherited property', 'constructor', 'history'],
  ])('404 for %s', async (_label, name, view) => {
    expect((await get(name, view)).status).toBe(404);
  });

  it('400 for a range that is not offered', async () => {
    expect((await get('reputation', 'series', '?range=7d')).status).toBe(400);
  });

  it('defaults to 90 days', async () => {
    expect((await (await get('reputation', 'series')).json()).ratingCount).toHaveLength(90);
  });

  it('serves the other views from the signed-in user\'s own files', async () => {
    await recordQuota(anna, { fetched_at: new Date().toISOString(), buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 3, liveAds: null }] });
    await recordQuota(ben, { fetched_at: new Date().toISOString(), buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 9, liveAds: null }] });
    expect((await (await get('quota', 'current')).json()).buckets[0].newAds).toBe(3);
    h.user = { workspace: ben };
    expect((await (await get('quota', 'current')).json()).buckets[0].newAds).toBe(9);
    const daily = await (await get('ad-stats', 'daily')).json();
    expect(daily.views).toHaveLength(30);
    expect(daily.recorded.every((r: boolean) => r === false)).toBe(true);
    expect((await (await get('jobs', 'summary', '?range=1y')).json()).perDay).toHaveLength(365);
  });

  it('ignores a range for a view that has none', async () => {
    expect((await get('quota', 'current', '?range=7d')).status).toBe(200);
  });

  it('is never cached by the browser', async () => {
    expect((await get('reputation', 'series')).headers.get('Cache-Control')).toBe('no-store');
  });
});
