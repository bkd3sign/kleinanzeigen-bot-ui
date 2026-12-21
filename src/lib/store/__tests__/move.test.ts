// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { dataset } from '../dataset';
import { REGISTRY, SETTINGS } from '../registry';
import { clearHistory } from '../history';
import { migrateAll } from '../migrate';
import { moveUserData } from '../move';
import { getSetting, setSetting } from '../settings';

const BOT_LOG = 'kleinanzeigen-bot.log';
let root: string;
let owner: string;
const saved = process.env.BOT_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-move-'));
  owner = path.join(root, 'users', 'anna');
  fs.mkdirSync(owner, { recursive: true });
  process.env.BOT_DIR = root;
});
afterEach(() => {
  if (saved === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = saved;
  fs.rmSync(root, { recursive: true, force: true });
});

const sub = { endpoint: 'https://p/1', keys: { p256dh: 'p', auth: 'a' } };

describe('single → multi user switch', () => {
  it('push subscriptions, deferred pushes, the publish queue and settings follow the owner without a restart', async () => {
    await dataset('push-subscriptions', root).write([sub] as never);
    await dataset('push-deferred', root).write([{ endpoint: 'https://p/1', key: 'k', msg: { type: 'quota_warning' }, queuedAt: 'x' }] as never);
    await dataset('publish-queue', root).write({ entries: [], reserved: ['ads/r.yaml'] } as never);
    await setSetting(root, 'shipping.reviewIds', [1, 2]);
    moveUserData(root, owner);
    expect(dataset('push-subscriptions', owner).read()).toEqual([sub]);
    expect(dataset('push-deferred', owner).read()).toHaveLength(1);
    expect(dataset('publish-queue', owner).read()).toMatchObject({ reserved: ['ads/r.yaml'] });
    expect(getSetting(owner, 'shipping.reviewIds')).toEqual([1, 2]);
    expect(dataset('push-subscriptions', root).read()).toBeNull();
    expect(dataset('publish-queue', root).read()).toBeNull();
  });

  it('what the owner workspace already holds wins; global datasets stay at the root', async () => {
    await dataset('push-subscriptions', root).write([sub] as never);
    await dataset('push-subscriptions', owner).write([{ ...sub, endpoint: 'https://p/own' }] as never);
    await dataset('publish-log', root).write([{ at: new Date().toISOString(), workspace: owner, count: 1 }]);
    moveUserData(root, owner);
    expect(dataset<{ endpoint: string }[]>('push-subscriptions', owner).read()?.[0].endpoint).toBe('https://p/own');
    expect(fs.existsSync(path.join(root, '.data', 'push-subscriptions.json'))).toBe(false);
    expect(fs.existsSync(path.join(root, '.data', 'publish-log.json'))).toBe(true);
  });

  it('the backup file and the folder of a month-partitioned dataset move too', () => {
    REGISTRY.push({ name: 'sample-months', scope: 'user', group: 'ads', schema: z.unknown(), version: 1, read: 'users', partition: 'month' });
    try {
      const from = path.join(root, '.data');
      fs.mkdirSync(path.join(from, 'sample-months'), { recursive: true });
      fs.writeFileSync(path.join(from, 'push-subscriptions.json'), '{}');
      fs.writeFileSync(path.join(from, 'push-subscriptions.json.bak'), '{"bak":1}');
      fs.writeFileSync(path.join(from, 'sample-months', '2026-12.json'), '{"m":1}');
      moveUserData(root, owner);
      const to = path.join(owner, '.data');
      expect(fs.readFileSync(path.join(to, 'push-subscriptions.json.bak'), 'utf-8')).toBe('{"bak":1}');
      expect(fs.readFileSync(path.join(to, 'sample-months', '2026-12.json'), 'utf-8')).toBe('{"m":1}');
      expect(fs.existsSync(path.join(from, 'push-subscriptions.json.bak'))).toBe(false);
      expect(fs.existsSync(path.join(from, 'sample-months'))).toBe(false);
    } finally {
      REGISTRY.splice(REGISTRY.findIndex((e) => e.name === 'sample-months'), 1);
    }
  });
});

describe('registry-wide move', () => {
  it('every user-scope dataset follows the owner, every global one stays', () => {
    const from = path.join(root, '.data');
    for (const e of REGISTRY) {
      fs.mkdirSync(e.partition === 'month' ? path.join(from, e.name) : from, { recursive: true });
      fs.writeFileSync(e.partition === 'month' ? path.join(from, e.name, '2026-12.json') : path.join(from, `${e.name}.json`), '{}');
    }
    moveUserData(root, owner);
    for (const e of REGISTRY) {
      const rel = e.partition === 'month' ? path.join(e.name, '2026-12.json') : `${e.name}.json`;
      expect(fs.existsSync(path.join(owner, '.data', rel)), `${e.name} at the owner`).toBe(e.scope === 'user');
      expect(fs.existsSync(path.join(from, rel)), `${e.name} at the root`).toBe(e.scope === 'global');
    }
  });

  it('the legacy file of every user-scope entry moves, a global one and the shared bot log stay, an existing target wins', () => {
    const user = [...REGISTRY, ...SETTINGS].flatMap((e) => (e.scope === 'user' && e.legacy?.file && e.legacy.file !== BOT_LOG ? [e.legacy.file] : []));
    const global = [...REGISTRY, ...SETTINGS].flatMap((e) => (e.scope === 'global' && e.legacy?.file ? [e.legacy.file] : []));
    expect(user).toContain('.ad-stats.json');
    const put = (base: string, rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
      fs.writeFileSync(path.join(base, rel), text);
    };
    for (const rel of [...user, ...global, BOT_LOG]) put(root, rel, 'root');
    put(owner, '.ad-stats.json', 'owner');
    moveUserData(root, owner);
    for (const rel of new Set(user)) {
      expect(fs.readFileSync(path.join(owner, rel), 'utf-8'), rel).toBe(rel === '.ad-stats.json' ? 'owner' : 'root');
    }
    for (const rel of new Set(global)) {
      if (!user.includes(rel)) expect(fs.existsSync(path.join(root, rel)), rel).toBe(true);
    }
    for (const rel of new Set(user)) {
      if (rel !== '.ad-stats.json') expect(fs.existsSync(path.join(root, rel)), rel).toBe(false);
    }
    // /api/logs reads this file at the installation root
    expect(fs.readFileSync(path.join(root, BOT_LOG), 'utf-8')).toBe('root');
    expect(fs.existsSync(path.join(owner, BOT_LOG))).toBe(false);
  });

  it('the repost backfill of the owner still finds the bot log at the root after the switch', async () => {
    const put = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    put(path.join(root, BOT_LOG), '2026-06-01 12:00:00,000 [INFO] Lokale Pfadumbenennung (ID 7 -> ID 8): a -> b\n');
    put(
      path.join(root, '.ad-stats.json'),
      JSON.stringify({ schema_version: 1, ads: { '7': { title: 'a', views: 1, watchlist: 0, replies: 0, state: 'active', history: { '2026-05-30': { views: 1, watchlist: 0, replies: 0 } } } } }),
    );
    moveUserData(root, owner);
    await migrateAll({ botDir: root, workspaces: [owner], entries: REGISTRY.filter((e) => e.name === 'ad-stats-events'), settings: [] });
    expect(dataset<{ from: number; to: number }[]>('ad-stats-events', owner).read()).toEqual([expect.objectContaining({ from: 7, to: 8 })]);
  });

  it('a history cleared in single-user mode stays cleared after the switch', async () => {
    const put = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const stats = JSON.stringify({ schema_version: 1, ads: { '7': { title: 'a', views: 1, watchlist: 0, replies: 0, state: 'active', history: { '2026-05-30': { views: 1, watchlist: 0, replies: 0 } } } } });
    put(path.join(root, '.ad-stats.json'), stats);
    put(path.join(root, BOT_LOG), '2026-06-01 12:00:00,000 [INFO] Lokale Pfadumbenennung (ID 7 -> ID 8): a -> b\n');
    await migrateAll({ botDir: root, workspaces: [root], settings: [] });
    await clearHistory(root);
    moveUserData(root, owner);
    await migrateAll({ botDir: root, workspaces: [owner], settings: [] });
    expect(dataset('ad-stats-events', owner).read()).toBeNull();
    expect(dataset('ad-rounds', owner).read()).toBeNull();
    expect(dataset('ad-stats', owner).read()).toBeNull();
  });
});
