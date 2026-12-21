// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  user: { value: null as null | { id: string; role: string; workspace: string } },
  users: {} as Record<string, { ws: string; email: string; display_name?: string }>,
}));

vi.mock('@/lib/auth/middleware', async (original) => {
  const { ApiError } = await import('@/lib/security/validation'); // the factory is hoisted above static imports
  return {
    ...(await original<Record<string, unknown>>()),
    getCurrentUser: async () => {
      if (!h.user.value) throw new ApiError(401, 'Anmeldung erforderlich');
      return h.user.value;
    },
  };
});
vi.mock('@/lib/yaml/users', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadUsers: () => ({ users: Object.entries(h.users).map(([id, u]) => ({ id, email: u.email, display_name: u.display_name })) }),
  getUserWorkspace: (id: string) => h.users[id].ws,
}));

import { dayKey } from '@/lib/format-date';
import { dataset } from '@/lib/store/dataset';
import { recordReputation } from '@/lib/store/history';
import { getSetting, setSetting } from '@/lib/store/settings';
import { cachedSize, forgetSizes } from '@/lib/store/workspace-size';
import { CLEAR_HISTORY_PHRASE } from '@/validation/schemas';
import { GET, POST } from '../route';

const DAY = 24 * 3600_000;
let root: string;
let anna: string;
let ben: string;
const get = () => GET(new NextRequest('http://localhost/api/admin/storage'));
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/admin/storage', { method: 'POST', body: JSON.stringify(body) }));
const reputationDays = (ws: string) => dataset('reputation', ws).months().flatMap(m => dataset('reputation', ws).entriesOf(m)).length;
const ago = (days: number) => new Date(Date.now() - days * DAY);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-admin-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  forgetSizes();
  anna = path.join(root, 'users', 'anna');
  ben = path.join(root, 'users', 'ben');
  fs.mkdirSync(anna, { recursive: true });
  fs.mkdirSync(ben, { recursive: true });
  h.users = {
    admin: { ws: path.join(root, 'users', 'admin'), email: 'admin@example.com', display_name: 'Chef' },
    anna: { ws: anna, email: 'anna@example.com', display_name: 'Anna' },
    ben: { ws: ben, email: 'ben@example.com' },
  };
  fs.mkdirSync(h.users.admin.ws, { recursive: true });
  h.user.value = { id: 'admin', role: 'admin', workspace: h.users.admin.ws };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('/api/admin/storage access', () => {
  it('needs a signed-in admin', async () => {
    h.user.value = null;
    expect((await get()).status).toBe(401);
    expect((await post({ action: 'refresh' })).status).toBe(401);
    h.user.value = { id: 'anna', role: 'user', workspace: anna };
    expect((await get()).status).toBe(403);
    expect((await post({ action: 'cleanup' })).status).toBe(403);
    expect((await post({ action: 'clear-history', all: true, confirm: CLEAR_HISTORY_PHRASE })).status).toBe(403);
  });

  it('admin sees sizes, never names: no file names, no e-mail addresses', async () => {
    fs.mkdirSync(path.join(anna, 'ads', 'ad_1'), { recursive: true });
    fs.writeFileSync(path.join(anna, 'ads', 'ad_1', 'geheimes-sofa.yaml'), 'title: x');
    fs.mkdirSync(path.join(anna, '.temp', 'diagnostics'), { recursive: true });
    fs.writeFileSync(path.join(anna, '.temp', 'diagnostics', 'login_failure_secret.png'), 'x');
    await recordReputation(anna, { ratingCount: 3 }, ago(10));

    const first = await (await get()).json();
    expect(first.users.map((u: { name: string }) => u.name)).toEqual(['Chef', 'Anna', 'ben']);
    // The first look starts the measurement and does not wait for it.
    expect(first.users.every((u: { size: unknown; measuring: boolean }) => u.size === null && u.measuring)).toBe(true);

    await vi.waitFor(() => expect(cachedSize(anna)).not.toBeNull());
    await vi.waitFor(async () => expect((await (await get()).json()).shared).not.toBeNull());
    const body = JSON.stringify(await (await get()).json());
    expect(body).not.toContain('geheimes-sofa');
    expect(body).not.toContain('login_failure_secret');
    expect(body).not.toContain('example.com');
    const annaSize = (JSON.parse(body) as { users: { id: string; size: { bytes: number; oldest: string | null; datasets: { name: string; version: number }[] } }[] })
      .users.find(u => u.id === 'anna')!.size;
    expect(annaSize.bytes).toBeGreaterThan(0);
    expect(annaSize.oldest).toBe(dayKey(ago(10)));
    expect(annaSize.datasets.find(d => d.name === 'reputation')?.version).toBe(1);
  });
});

describe('retention settings', () => {
  it('shortening needs confirmation: without it the period stays and the preview comes back', async () => {
    await recordReputation(anna, { ratingCount: 3 }, ago(200));
    await recordReputation(anna, { ratingCount: 4 }, ago(3));

    const refused = await post({ action: 'retention', account: '1m' });
    expect(refused.status).toBe(409);
    expect((await refused.json()).preview).toMatchObject({ entriesRemoved: 1 });
    expect(getSetting(root, 'storage.retention.account')).toBe('unlimited');

    const saved = await post({ action: 'retention', account: '1m', confirmed: true });
    expect(saved.status).toBe(200);
    expect((await saved.json()).retention).toEqual({ ads: '1y', account: '1m' });
    // Nothing is removed by saving; the cleanup does it.
    expect(reputationDays(anna)).toBe(2);
  });

  it('a longer period and an unchanged one need no confirmation', async () => {
    await setSetting(root, 'storage.retention.ads', '6m');
    expect((await post({ action: 'retention', ads: '2y' })).status).toBe(200);
    expect(getSetting(root, 'storage.retention.ads')).toBe('2y');
    expect((await post({ action: 'retention', ads: '2y' })).status).toBe(200);
  });

  it('rejects a period that is not in the list', async () => {
    expect((await post({ action: 'retention', ads: '7m' })).status).toBe(400);
    expect((await post({ action: 'retention', account: '3m' })).status).toBe(400);
  });

  it('preview equals what is removed', async () => {
    for (const ws of [anna, ben]) {
      await recordReputation(ws, { ratingCount: 1 }, ago(200));
      await recordReputation(ws, { ratingCount: 2 }, ago(100));
      await recordReputation(ws, { ratingCount: 3 }, ago(2));
    }
    const { preview } = await (await post({ action: 'preview', account: '1m' })).json();
    expect(preview.entriesRemoved).toBe(4);
    // A preview changes nothing.
    expect(reputationDays(anna) + reputationDays(ben)).toBe(6);

    await post({ action: 'retention', account: '1m', confirmed: true });
    const { removed } = await (await post({ action: 'cleanup' })).json();
    expect(removed).toMatchObject({ entriesRemoved: preview.entriesRemoved, filesRemoved: preview.filesRemoved });
    expect(reputationDays(anna) + reputationDays(ben)).toBe(2);
    expect((await (await post({ action: 'preview' })).json()).preview.entriesRemoved).toBe(0);
  });
});

describe('clear history', () => {
  it('needs the typed phrase', async () => {
    await recordReputation(anna, { ratingCount: 3 }, ago(2));
    expect((await post({ action: 'clear-history', userId: 'anna', confirm: 'verlauf löschen' })).status).toBe(400);
    expect((await post({ action: 'clear-history', userId: 'anna' })).status).toBe(400);
    expect(reputationDays(anna)).toBe(1);
  });

  it('deletes the history of the chosen user and nothing of the others', async () => {
    await recordReputation(anna, { ratingCount: 3 }, ago(2));
    await recordReputation(ben, { ratingCount: 5 }, ago(2));
    fs.mkdirSync(path.join(anna, 'ads'), { recursive: true });
    fs.writeFileSync(path.join(anna, 'ads', 'keep.yaml'), 'title: x');
    const res = await post({ action: 'clear-history', userId: 'anna', confirm: CLEAR_HISTORY_PHRASE });
    expect((await res.json()).cleared).toBe(1);
    expect(reputationDays(anna)).toBe(0);
    expect(reputationDays(ben)).toBe(1);
    expect(fs.existsSync(path.join(anna, 'ads', 'keep.yaml'))).toBe(true);
  });

  it('can delete for everyone, and refuses an unknown user', async () => {
    await recordReputation(anna, { ratingCount: 3 }, ago(2));
    await recordReputation(ben, { ratingCount: 5 }, ago(2));
    expect((await post({ action: 'clear-history', userId: 'nobody', confirm: CLEAR_HISTORY_PHRASE })).status).toBe(404);
    expect((await (await post({ action: 'clear-history', all: true, confirm: CLEAR_HISTORY_PHRASE })).json()).cleared).toBe(3);
    expect(reputationDays(anna) + reputationDays(ben)).toBe(0);
  });
});

describe('month files retention must not touch', () => {
  const monthFile = (ws: string, month: string) => path.join(ws, '.data', 'reputation', `${month}.json`);

  async function seed(): Promise<{ newer: string; broken: string }> {
    const old = ago(300);
    await recordReputation(anna, { ratingCount: 1 }, old);
    const newerMonth = dayKey(old).slice(0, 7);
    const newer = monthFile(anna, newerMonth);
    const doc = JSON.parse(fs.readFileSync(newer, 'utf8'));
    fs.writeFileSync(newer, JSON.stringify({ ...doc, version: 99 }));
    const broken = monthFile(anna, dayKey(ago(400)).slice(0, 7));
    fs.writeFileSync(broken, '{not json');
    await recordReputation(anna, { ratingCount: 2 }, ago(150));
    return { newer, broken };
  }

  it('a newer-version month and a broken month survive the cleanup and are not in the preview', async () => {
    const { newer } = await seed();
    const { preview } = await (await post({ action: 'preview', account: '1m' })).json();
    // only the readable month of 150 days ago is counted
    expect(preview).toMatchObject({ entriesRemoved: 1, filesRemoved: 1 });
    await post({ action: 'retention', account: '1m', confirmed: true });
    const { removed } = await (await post({ action: 'cleanup' })).json();
    expect(removed).toMatchObject({ entriesRemoved: 1, filesRemoved: 1 });
    expect(fs.existsSync(newer)).toBe(true);
    // The unreadable file is never deleted: reading it moved it to .data/broken/ with its content.
    const quarantined = fs.readdirSync(path.join(anna, '.data', 'broken'));
    expect(quarantined.some(f => fs.readFileSync(path.join(anna, '.data', 'broken', f), 'utf8') === '{not json')).toBe(true);
  });
});

describe('single-user layout (no users listed)', () => {
  beforeEach(() => {
    h.users = {};
    h.user.value = { id: 'owner', role: 'admin', workspace: root };
  });

  it('the caller is the only user: overview, size walk and clear-history all work', async () => {
    await recordReputation(root, { ratingCount: 1 }, ago(2));
    const first = await (await get()).json();
    expect(first.users).toHaveLength(1);
    expect(first.users[0].id).toBe('owner');
    await vi.waitFor(() => expect(cachedSize(root)).not.toBeNull());
    const next = await (await get()).json();
    expect(next.users[0].size.categories.history.bytes).toBeGreaterThan(0);
    // the installation folder is the workspace: its files are not listed twice
    await vi.waitFor(async () => expect((await (await get()).json()).shared).not.toBeNull());
    expect((await (await get()).json()).shared.config).toBeNull();
    const res = await post({ action: 'clear-history', all: true, confirm: CLEAR_HISTORY_PHRASE });
    expect((await res.json()).cleared).toBe(1);
    expect(reputationDays(root)).toBe(0);
  });
});

describe('user labels', () => {
  it('never shows an e-mail address: such a display name falls back to the id', async () => {
    h.users.ben.display_name = 'ben@example.com';
    const body = await (await get()).json();
    expect(body.users.find((u: { id: string }) => u.id === 'ben').name).toBe('ben');
    expect(JSON.stringify(body)).not.toContain('@');
  });
});
