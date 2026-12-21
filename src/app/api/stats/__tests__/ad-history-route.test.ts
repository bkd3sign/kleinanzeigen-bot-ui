// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { AdStatsEntry } from '@/types/stats';

const currentUser = vi.hoisted(() => ({ workspace: '' }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'u1', email: 'u1@example.com', role: 'admin', display_name: 'U1', workspace: currentUser.workspace }),
}));

import { recordRepost, recordSync } from '@/lib/store/ad-stats';
import { GET } from '../[adId]/route';

const entry = (views: number): AdStatsEntry => ({ views, watchlist: 0, replies: 0, state: 'active', activated_at: null, expires_at: '1.1.2027', title: 'Rad', url: null });
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`;

let root: string;
const sync = (iso: string, ads: Record<number, AdStatsEntry>) =>
  recordSync(currentUser.workspace, Object.entries(ads).map(([id, e]) => ({ id: Number(id), entry: e })), new Date(iso));
const get = (adId: string) => GET(new NextRequest(`http://localhost/api/stats/${adId}`), { params: Promise.resolve({ adId }) });

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-history-route-'));
  vi.stubEnv('BOT_DIR', root);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('GET /api/stats/<adId>, %s', (_layout, workspaceOf) => {
  beforeEach(() => {
    currentUser.workspace = workspaceOf(root);
    fs.mkdirSync(currentUser.workspace, { recursive: true });
  });

  it('answers the days of every id of the chain in date order with the repost days', async () => {
    await sync(day(1), { 1: entry(40) });
    await sync(day(2), { 1: entry(50) });
    await recordRepost(currentUser.workspace, 1, 2, new Date(day(3)));
    await sync(day(3), { 2: entry(0) });
    await sync(day(4), { 2: entry(30) });
    await recordRepost(currentUser.workspace, 2, 3, new Date(day(5)));
    await sync(day(5), { 3: entry(0) });
    await sync(day(6), { 3: entry(12) });
    const body = await (await get('3')).json();
    const views = (series: Record<string, { views: number }>) => Object.entries(series).map(([d, v]) => [d, v.views]);
    // each id's own counters in date order
    expect(views(body.history)).toEqual([
      ['2026-12-01', 40], ['2026-12-02', 50], ['2026-12-03', 0], ['2026-12-04', 30], ['2026-12-05', 0], ['2026-12-06', 12],
    ]);
    expect(body.reposts).toEqual(['2026-12-03', '2026-12-05']);
    expect(body.current.views).toBe(12);
  });

  it('an ad that was never reposted has its own days and no repost day', async () => {
    await sync(day(1), { 7: entry(1) });
    await sync(day(2), { 7: entry(2) });
    const body = await (await get('7')).json();
    expect(Object.keys(body.history)).toEqual(['2026-12-01', '2026-12-02']);
    expect(body.reposts).toEqual([]);
  });

  it('an id that is not online any more answers 404', async () => {
    await sync(day(1), { 1: entry(40) });
    await recordRepost(currentUser.workspace, 1, 2, new Date(day(2)));
    await sync(day(2), { 2: entry(0) });
    expect((await get('1')).status).toBe(404);
  });
});
