// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/security/validation';

const { currentUser } = vi.hoisted(() => ({
  currentUser: { id: 'u1', role: 'user', workspace: '', unauthenticated: false },
}));
vi.mock('@/lib/auth/middleware', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getCurrentUser: async () => {
    if (currentUser.unauthenticated) throw new ApiError(401, 'Anmeldung erforderlich');
    return { ...currentUser };
  },
}));

import { getSetting } from '@/lib/store/settings';
import { POST as importSettings } from '../import/route';
import { GET, PATCH } from '../route';

let root: string;
const workspaces: Record<string, string> = {};
const savedBotDir = process.env.BOT_DIR;

const as = (id: string, role = 'user') => {
  currentUser.id = id;
  currentUser.role = role;
  currentUser.workspace = workspaces[id];
};
const get = () => GET(new NextRequest('http://localhost/api/settings'));
const patch = (body: unknown) => PATCH(new NextRequest('http://localhost/api/settings', {
  method: 'PATCH',
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/json' },
}));
const post = (values: Record<string, string>) => importSettings(new NextRequest('http://localhost/api/settings/import', {
  method: 'POST',
  body: JSON.stringify({ values }),
  headers: { 'content-type': 'application/json' },
}));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-route-'));
  process.env.BOT_DIR = root;
  for (const id of ['a', 'b']) {
    workspaces[id] = path.join(root, 'users', id);
    fs.mkdirSync(workspaces[id], { recursive: true });
  }
  currentUser.unauthenticated = false;
  as('a');
});
afterEach(() => {
  if (savedBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = savedBotDir;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('GET /api/settings', () => {
  it('rejects an unauthenticated request', async () => {
    currentUser.unauthenticated = true;
    expect((await get()).status).toBe(401);
  });

  it('answers the browser keys with their defaults; server-only keys never reach the browser', async () => {
    const { settings } = await (await get()).json();
    expect(settings['adList.sort']).toMatchObject({ value: null, revision: 0, revisioned: false, scope: 'user' });
    expect(settings['storage.retention.ads']).toBeUndefined();
    expect(settings['push.state']).toBeUndefined();
    expect(settings['bot.channel']).toBeUndefined();
  });
});

describe('PATCH /api/settings', () => {
  it('stores a user key in the caller\'s workspace only', async () => {
    const res = await patch({ key: 'quotaBar.hiddenUntil', value: 1_800_000_000_000 });
    expect(res.status).toBe(200);
    expect((await res.json()).value).toBe(1_800_000_000_000);
    expect(getSetting(workspaces.a, 'quotaBar.hiddenUntil')).toBe(1_800_000_000_000);
    expect(getSetting(workspaces.b, 'quotaBar.hiddenUntil')).toBeNull();
    as('b');
    expect((await (await get()).json()).settings['quotaBar.hiddenUntil'].value).toBeNull();
  });

  it('rejects an unknown key, a server-only key and a value of the wrong shape with 400', async () => {
    expect((await patch({ key: 'nope', value: 1 })).status).toBe(400);
    expect((await patch({ key: 'push.state', value: {} })).status).toBe(400);
    expect((await patch({ key: 'adList.sort', value: { key: 'title', dir: 'up' } })).status).toBe(400);
    expect((await patch({ key: 'adList.sort' , value: 7 })).status).toBe(400);
  });

  it('refuses a revision on a key that has none', async () => {
    expect((await patch({ key: 'adList.sort', value: null, expectedRevision: 0 })).status).toBe(400);
  });

  it('keeps the retention periods out of this route: they change only through the storage route', async () => {
    as('a', 'admin');
    expect((await patch({ key: 'storage.retention.ads', value: '6m' })).status).toBe(400);
    expect(getSetting(workspaces.a, 'storage.retention.ads')).toBe('1y');
  });
});

describe('POST /api/settings/import', () => {
  it('stores the browser keys it can read and names them as done', async () => {
    const res = await post({
      adListSort: JSON.stringify({ key: 'price', dir: 'desc' }),
      'update-check-date': '2026-12-15',
      'kab-quota-bar-hidden-until': '1800000000000',
    });
    expect((await res.json()).done.sort()).toEqual(['adListSort', 'kab-quota-bar-hidden-until', 'update-check-date']);
    expect(getSetting(workspaces.a, 'adList.sort')).toEqual({ key: 'price', dir: 'desc' });
    expect(getSetting(workspaces.a, 'update.checkDate')).toBe('2026-12-15');
    expect(getSetting(workspaces.a, 'quotaBar.hiddenUntil')).toBe(1_800_000_000_000);
  });

  it('keeps an existing server value (another device came first) and still confirms the key', async () => {
    await patch({ key: 'adList.sort', value: { key: 'title', dir: 'asc' } });
    const res = await post({ adListSort: JSON.stringify({ key: 'price', dir: 'desc' }) });
    expect((await res.json()).done).toEqual(['adListSort']);
    expect(getSetting(workspaces.a, 'adList.sort')).toEqual({ key: 'title', dir: 'asc' });
  });

  it('skips malformed and unknown values without confirming them', async () => {
    const res = await post({
      adListSort: '{not json',
      'update-check-result': 'latest',
      'kab-quota-bar-stop-hidden-until': 'soon',
      theme: 'dark',
    });
    const body = await res.json();
    expect(body.done).toEqual([]);
    expect(body.skipped.sort()).toEqual(['adListSort', 'kab-quota-bar-stop-hidden-until', 'theme', 'update-check-result']);
    expect(getSetting(workspaces.a, 'adList.sort')).toBeNull();
    expect(getSetting(workspaces.a, 'update.checkResult')).toBeNull();
  });

  it('rejects an unauthenticated request and writes nothing', async () => {
    currentUser.unauthenticated = true;
    expect((await post({ 'update-check-date': '2026-12-15' })).status).toBe(401);
    expect(fs.existsSync(path.join(workspaces.a, '.data'))).toBe(false);
  });
});
