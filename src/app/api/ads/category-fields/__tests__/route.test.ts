import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';

const m = vi.hoisted(() => ({ user: null as { id: string; role: string; workspace: string } | null }));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
import { GET } from '../route';
import { writeCategoryFields } from '@/lib/bot/category-fields';

let root: string;
const get = (category: string) => GET(new NextRequest(`http://localhost/api/ads/category-fields?category=${encodeURIComponent(category)}`));
const FIELD = { key: 'k', attribute: 'a_s', label: 'A', required: false, preset: '', options: [] };

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'category-fields-route-'));
  fs.mkdirSync(path.join(root, 'a'));
  m.user = { id: 'ua', role: 'user', workspace: path.join(root, 'a') };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('GET /api/ads/category-fields', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await get('210/217')).status).toBe(401);
  });

  it('refuses an unsafe category', async () => {
    expect((await get('../x')).status).toBe(400);
  });

  it('returns the caller\'s stored fields; another user gets 404 for a category only the first one loaded', async () => {
    await writeCategoryFields(path.join(root, 'a'), '210/217', [FIELD]);
    const own = await get('210/217');
    expect(own.status).toBe(200);
    expect((await own.json()).fields).toEqual([FIELD]);
    m.user = { id: 'ub', role: 'user', workspace: path.join(root, 'b') };
    expect((await get('210/217')).status).toBe(404);
  });
});
