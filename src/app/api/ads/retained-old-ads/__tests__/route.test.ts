import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';

const m = vi.hoisted(() => ({ user: null as { id: string; role: string; workspace: string } | null }));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
import { GET } from '../route';
import { addPendingReplacements, readPendingReplacements } from '@/lib/bot/retained-old-ads';
import { seedAdStats } from '@/lib/store/__tests__/seed';

let root: string;
const get = () => GET(new NextRequest('http://localhost/api/ads/retained-old-ads'));
const record = (state: string, url?: string) => ({ current: { views: 0, watchlist: 0, replies: 0, state, expires_at: null, activated_at: null, url }, history: {} });
const writeStats = (ws: string, ads: Record<string, unknown>) => {
  fs.mkdirSync(ws, { recursive: true });
  seedAdStats(ws, { last_updated: '2026-12-05T12:00:00.000Z', ads });
};

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-route-'));
  fs.mkdirSync(path.join(root, 'a'));
  m.user = { id: 'ua', role: 'user', workspace: path.join(root, 'a') };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('GET /api/ads/retained-old-ads', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await get()).status).toBe(401);
  });

  it('returns only the caller\'s due reminders and prunes old copies that are gone', async () => {
    const a = path.join(root, 'a');
    await addPendingReplacements(a, [
      { old_id: 11, new_id: 21, title: 'Fahrrad', at: '2026-12-05T10:00:00.000Z' },
      { old_id: 12, new_id: 22, title: 'Lampe', at: '2026-12-05T10:00:00.000Z' },
    ]);
    writeStats(a, { 11: record('active', 'https://ka/11'), 21: record('active'), 22: record('active') });
    const res = await get();
    expect((await res.json()).reminders).toEqual([{ old_id: 11, new_id: 21, title: 'Fahrrad', at: '2026-12-05T10:00:00.000Z', old_url: 'https://ka/11' }]);
    expect(readPendingReplacements(a).map((i) => i.old_id)).toEqual([11]);

    m.user = { id: 'ub', role: 'user', workspace: path.join(root, 'b') };
    expect((await (await get()).json()).reminders).toEqual([]);
  });
});
