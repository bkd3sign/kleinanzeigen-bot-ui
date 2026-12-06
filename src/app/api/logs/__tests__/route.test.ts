import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';
import { GET } from '../route';

let root: string;
const auth = { role: 'admin' };

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: vi.fn(async () => ({ id: 'u', email: 'u@example.test', role: auth.role, display_name: 'U', workspace: root })),
  requireAdmin: (user: { role: string }) => {
    if (user.role !== 'admin') throw new ApiError(403, 'Admin access required');
  },
}));
vi.mock('@/lib/yaml/users', () => ({ getUserLabelMap: () => ({}) }));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'logs-test-'));
  process.env.BOT_DIR = root;
  auth.role = 'admin';
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

const get = (query = '') => GET(new NextRequest(`http://localhost/api/logs${query}`));

describe('GET /api/logs', () => {
  it('single-user: returns the tail of the bot log that the runner writes in BOT_DIR', async () => {
    fs.writeFileSync(path.join(root, 'kleinanzeigen-bot.log'), 'one\ntwo\nthree\n');
    const body = await (await get('?lines=2')).json();
    expect(body.logs).toBe('two\nthree');
  });

  it('multi-user: a dangling entry in users/ does not turn the request into a 500', async () => {
    fs.mkdirSync(path.join(root, 'users'));
    fs.symlinkSync(path.join(root, 'missing-target'), path.join(root, 'users', 'ghost'));
    fs.mkdirSync(path.join(root, 'users', 'a'));
    fs.writeFileSync(path.join(root, 'kleinanzeigen-bot.log'), 'only line\n');
    const res = await get();
    expect(res.status).toBe(200);
    expect((await res.json()).logs).toBe('only line');
  });

  it('is admin only', async () => {
    auth.role = 'user';
    expect((await get()).status).toBe(403);
  });
});
