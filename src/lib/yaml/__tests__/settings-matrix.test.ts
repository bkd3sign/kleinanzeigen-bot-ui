// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Every setting the two pages save must reach the config the bot really reads (`<workspace>/.bot-config.yaml`), for the right
// workspaces: server keys for everyone, login/ad_defaults only for the saving user. The bot itself is not started (spawn is mocked).
const m = vi.hoisted(() => {
  const root = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'settings-matrix-'));
  process.env.BOT_DIR = root;
  return {
    root,
    user: null as { id: string; role: string; workspace: string; email: string } | null,
    spawned: [] as Array<EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; pid: number }>,
  };
});

vi.mock('child_process', () => ({
  spawn: vi.fn(() => {
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 0 });
    m.spawned.push(proc);
    return proc;
  }),
}));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
vi.mock('@/lib/bot/cdp-scripts', () => ({ extractCDPPort: () => null, injectExtensionScripts: vi.fn() }));
vi.mock('@/lib/stats/cookie-hook', () => ({ hookCookiesAfterLogin: vi.fn() }));
vi.mock('@/lib/stats/stats-fetcher', () => ({ fetchAdStats: vi.fn() }));
vi.mock('@/lib/bot/hooks', () => ({ syncOnlineIdsFromApi: vi.fn() }));
vi.mock('@/lib/browser/login', () => ({ requestSmsCodeOnPort: vi.fn() }));
vi.mock('@/lib/vnc/lifecycle', () => ({ startVncDisplay: vi.fn(), stopVncKiosk: vi.fn(), stopVncLogin: vi.fn(), getVncSession: vi.fn(), ensureDesktopGeometry: vi.fn() }));

import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { PUT } from '@/app/api/system/config/route';
import { readMergedConfig, USER_CONFIG_KEYS } from '@/lib/yaml/config';
import { runBotCommand } from '@/lib/bot/runner';
import { jobs } from '@/lib/bot/jobs';
import type { Job } from '@/types/bot';

// What the settings page (admin) sends, every field changed from its default.
const SETTINGS = {
  deleting: { after_delete: 'DISABLE' },
  publishing: { local_path_renaming: { mode: 'OFF' }, delete_old_ads: 'BEFORE_PUBLISH', delete_old_ads_by_title: true, package_selection: 'BASIS' },
  download: {
    folder_name_template: 'ad_{id}_m', ad_file_name_template: 'ad_{id}_f', rename_existing_folders: true,
    include_all_matching_shipping_options: true, excluded_shipping_options: ['DHL_2'], preserve_local_settings: false, folder_name_max_length: 77,
  },
  ai: { api_key: 'sk-matrix', model: 'matrix/text', model_vision: 'matrix/vision', prompt: 'P', prompt_vision: 'PV' },
  diagnostics: { capture_log_copy: true, timing_collection: true, capture_on: { login_detection: true, publish: true } },
  browser: { mode: 'headless' },
  timeouts: { multiplier: 2 },
  publish_limit: { per_window: 10, window_hours: 4, scope: 'account', resume_at_percent: 80 },
};

// What the Profil page sends; each user saves own values.
const account = (tag: string) => ({
  login: { username: `${tag}@example.org`, password: `pw-${tag}` },
  ad_defaults: {
    active: false, type: 'WANTED', price_type: 'FIXED', shipping_type: 'SHIPPING', sell_directly: true,
    contact: { name: `Name ${tag}`, street: 'Weg 1', zipcode: '10115', location: 'Berlin', phone: '0301234' },
    republication_interval: 9, description_prefix: `pre ${tag}`, description_suffix: `suf ${tag}`,
    auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 5, min_price: 10, delay_reposts: 1, delay_days: 2, on_update: true },
  },
});

/** Leaf paths of a payload with their values (arrays are leaves). */
function leaves(value: unknown, prefix: string[] = []): [string[], unknown][] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [[prefix, value]];
  return Object.entries(value).flatMap(([key, child]) => leaves(child, [...prefix, key]));
}
const at = (obj: unknown, keys: string[]): unknown => keys.reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

const put = (body: unknown) => PUT(new NextRequest('http://localhost/api/system/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));

/** Run a bot command through the real runner and return the config it wrote for the bot. */
async function botConfig(workspace: string): Promise<Record<string, unknown>> {
  const id = `m-${jobs.size}`;
  jobs.set(id, { job_id: id, command: 'verify', status: 'running', workspace, output: '', started_at: '', user_id: '' } as Job);
  const done = runBotCommand('verify', id, workspace);
  await vi.waitFor(() => expect(m.spawned.length).toBeGreaterThan(0));
  m.spawned.at(-1)!.emit('close', 0);
  await done;
  m.spawned.length = 0;
  return yaml.load(fs.readFileSync(path.join(workspace, '.bot-config.yaml'), 'utf-8')) as Record<string, unknown>;
}

function expectHolds(config: Record<string, unknown>, payload: Record<string, unknown>) {
  for (const [keys, value] of leaves(payload)) expect({ key: keys.join('.'), value: at(config, keys) }).toEqual({ key: keys.join('.'), value });
}

const as = (id: string, role: string, workspace: string) => {
  fs.mkdirSync(workspace, { recursive: true });
  m.user = { id, role, workspace, email: `${id}@example.org` };
};

beforeEach(() => {
  fs.rmSync(m.root, { recursive: true, force: true });
  fs.mkdirSync(m.root, { recursive: true });
  jobs.clear();
});
afterEach(() => { m.user = null; });

describe('settings matrix: payload keys of both pages are covered', () => {
  // A new setting on either page without a row here fails this test.
  it.each([
    ['src/app/(app)/settings/page.tsx', SETTINGS],
    ['src/app/(app)/account/page.tsx', account('x')],
  ])('%s', (file, payload) => {
    const source = fs.readFileSync(file, 'utf-8');
    const start = source.indexOf("api.put('/api/system/config', {");
    const block = source.slice(start, source.indexOf('});', start));
    const sent = new Set([...block.matchAll(/(?:^|[\s{,])([a-z_]+):/g)].map((x) => x[1]).filter((k) => k !== 'api'));
    const covered = new Set(leaves(payload).flatMap(([keys]) => keys));
    expect(sent.size).toBeGreaterThan(20);
    expect([...sent].filter((key) => !covered.has(key))).toEqual([]);
  });
});

describe('settings matrix: single user (workspace is BOT_DIR)', () => {
  it('every setting and profile value reaches the merged config and the bot config', async () => {
    as('owner', 'admin', m.root);
    expect((await put(SETTINGS)).status).toBe(200);
    expect((await put(account('owner'))).status).toBe(200);
    for (const config of [readMergedConfig(m.root), await botConfig(m.root)]) {
      expectHolds(config, SETTINGS);
      expectHolds(config, account('owner'));
    }
  });
});

describe('settings matrix: multi user', () => {
  const adminWs = () => path.join(m.root, 'users', 'admin');
  const userWs = () => path.join(m.root, 'users', 'u2');

  it('server settings reach every workspace; profile values only the saving user', async () => {
    as('u2', 'user', userWs());
    expect((await put(account('u2'))).status).toBe(200);
    as('admin', 'admin', adminWs());
    expect((await put(SETTINGS)).status).toBe(200);
    expect((await put(account('admin'))).status).toBe(200);

    const admin = [readMergedConfig(adminWs()), await botConfig(adminWs())];
    const user = [readMergedConfig(userWs()), await botConfig(userWs())];
    for (const config of [...admin, ...user]) expectHolds(config, SETTINGS);
    for (const config of admin) expectHolds(config, account('admin'));
    for (const config of user) expectHolds(config, account('u2'));
    // The profile keys stay in the user's own config file, never in the shared root one.
    const rootFile = yaml.load(fs.readFileSync(path.join(m.root, 'config.yaml'), 'utf-8')) as Record<string, unknown>;
    expect(Object.keys(rootFile).filter((key) => USER_CONFIG_KEYS.has(key))).toEqual([]);
  });

  it('a user may save the profile but no server setting', async () => {
    as('u2', 'user', userWs());
    expect((await put({ browser: SETTINGS.browser })).status).toBe(403);
    expect((await put({ timeouts: SETTINGS.timeouts })).status).toBe(403);
    expect(readMergedConfig(userWs()).timeouts).not.toEqual(SETTINGS.timeouts);
  });
});
