// @vitest-environment node
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

vi.mock('@/lib/dashboard/widget-meta', () => {
  const widget = (id: string, family: string, formerIds?: string[]) => ({
    id, family, formerIds, look: 'default', lookLabel: 'Standard', title: id, category: 'overview', description: '', helps: '',
    sizes: ['s', 'm'], defaultSize: 'm', sizeNotes: {}, needs: [],
  });
  return {
    WIDGET_META: [widget('alpha', 'alpha'), widget('beta', 'beta', ['beta-old']), widget('gamma', 'gamma')],
    DEFAULT_LAYOUT: [{ id: 'alpha', size: 'm' }],
  };
});

import { migrateAll } from '../migrate';
import { loadDashboard } from '@/lib/dashboard/layout-store';
import { unseenFamilies } from '@/lib/dashboard/seen-widgets';
import { WIDGET_META } from '@/lib/dashboard/widget-meta';

import { getSetting, getSettingRevision, setSetting } from '../settings';

let root: string;
let warn: MockInstance;
const savedBotDir = process.env.BOT_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-migrate-settings-'));
  process.env.BOT_DIR = root;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  if (savedBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = savedBotDir;
  fs.rmSync(root, { recursive: true, force: true });
});

const write = (ws: string, file: string, doc: unknown) => {
  fs.mkdirSync(path.dirname(path.join(ws, file)), { recursive: true });
  fs.writeFileSync(path.join(ws, file), typeof doc === 'string' ? doc : JSON.stringify(doc));
};
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const journal = (at: string) => JSON.parse(fs.readFileSync(path.join(at, '.data', 'migration.json'), 'utf-8')).datasets as Record<string, { status: string; reason?: string }>;

describe('dashboard layout migration', () => {
  it('keeps renamed ids, drops unknown ones and a size the widget does not offer', async () => {
    write(root, '.dashboard-layout.json', {
      layout: [{ id: 'beta-old', size: 'm' }, { id: 'gone', size: 's' }, { id: 'gamma', size: 'l' }, { id: 'gamma', size: 's' }],
      seen_widgets: ['beta-old', 'removed', 7],
    });
    const file = path.join(root, '.dashboard-layout.json');
    const before = sha(file);

    const report = await migrateAll({ botDir: root, workspaces: [root], entries: [] });

    expect(report.failed).toBe(0);
    expect(getSetting(root, 'dashboard.layout')).toEqual([{ id: 'beta', size: 'm' }, { id: 'gamma', size: 'm' }]);
    expect(getSetting(root, 'dashboard.seenWidgets')).toEqual(['beta']);
    expect(getSettingRevision(root, 'dashboard.layout')).toBe(1);
    expect(sha(file)).toBe(before);
    expect(journal(root)['dashboard.layout'].status).toBe('done');
  });

  it('keeps a deliberately empty layout and marks the catalog seen for a file without a seen list', async () => {
    write(root, '.dashboard-layout.json', { layout: [] });
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(getSetting(root, 'dashboard.layout')).toEqual([]);
    expect(getSetting(root, 'dashboard.seenWidgets')).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('moves only the seen list of a file that never carried an arrangement', async () => {
    write(root, '.dashboard-layout.json', { seen_widgets: ['alpha'] });
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(getSetting(root, 'dashboard.layout')).toBeNull();
    expect(getSetting(root, 'dashboard.seenWidgets')).toEqual(['alpha']);
    expect(journal(root)['dashboard.layout']).toMatchObject({ status: 'skipped', reason: 'keine Quelldatei' });
  });

  it('seeds the seen list with the catalog for a workspace without the file (never on read), and changes nothing on a second run', async () => {
    expect((await migrateAll({ botDir: root, workspaces: [root], entries: [] })).migrated).toBe(0);
    expect(getSetting(root, 'dashboard.layout')).toBeNull();
    expect(getSetting(root, 'dashboard.seenWidgets')).toEqual(['alpha', 'beta', 'gamma']);
    const settings = fs.readFileSync(path.join(root, '.data', 'settings.json'), 'utf-8');
    expect((await migrateAll({ botDir: root, workspaces: [root], entries: [] })).migrated).toBe(0);
    expect(fs.readFileSync(path.join(root, '.data', 'settings.json'), 'utf-8')).toBe(settings);
  });

  it('a widget added after the start shows as new', async () => {
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    const later = [...WIDGET_META, { id: 'delta', family: 'delta' } as (typeof WIDGET_META)[number]];
    expect(unseenFamilies(loadDashboard(root).seen_widgets, later)).toEqual(['delta']);
  });

  it('does not seed over a seen list the legacy file carried', async () => {
    write(root, '.dashboard-layout.json', { seen_widgets: ['alpha'] });
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(getSetting(root, 'dashboard.seenWidgets')).toEqual(['alpha']);
  });

  it('seeds every workspace of a multi-user install, the user ones only', async () => {
    const anna = path.join(root, 'users', 'anna');
    fs.mkdirSync(anna, { recursive: true });
    await migrateAll({ botDir: root, workspaces: [anna], entries: [] });
    expect(getSetting(anna, 'dashboard.seenWidgets')).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('migrates a file that appears later without touching the seeded seen list', async () => {
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    write(root, '.dashboard-layout.json', { layout: [{ id: 'alpha', size: 's' }] });
    expect((await migrateAll({ botDir: root, workspaces: [root], entries: [] })).migrated).toBe(1);
    expect(getSetting(root, 'dashboard.layout')).toEqual([{ id: 'alpha', size: 's' }]);
  });

  it('a value already in the settings wins over the legacy file', async () => {
    await setSetting(root, 'dashboard.layout', [{ id: 'gamma', size: 's' }]);
    write(root, '.dashboard-layout.json', { layout: [{ id: 'alpha', size: 's' }] });
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(getSetting(root, 'dashboard.layout')).toEqual([{ id: 'gamma', size: 's' }]);
    expect(journal(root)['dashboard.layout']).toMatchObject({ status: 'skipped', reason: 'Ziel vorhanden' });
  });

  it('a failed settings hand-over stays failed after a writer set the key, and resolves once the legacy file is gone', async () => {
    write(root, '.dashboard-layout.json', '{not json');
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(journal(root)['dashboard.layout'].status).toBe('failed');

    await setSetting(root, 'dashboard.layout', [{ id: 'gamma', size: 's' }]);
    warn.mockClear();
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(journal(root)['dashboard.layout'].status).toBe('failed');
    expect(warn.mock.calls.flat().join('\n')).toContain('dashboard.layout');
    expect(getSetting(root, 'dashboard.layout')).toEqual([{ id: 'gamma', size: 's' }]);

    fs.rmSync(path.join(root, '.dashboard-layout.json'));
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(journal(root)['dashboard.layout']).toMatchObject({ status: 'skipped', reason: 'Quelldatei entfernt' });
  });

  it('a failed settings hand-over resolves when the legacy file reads cleanly again', async () => {
    write(root, '.dashboard-layout.json', '{not json');
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    await setSetting(root, 'dashboard.layout', [{ id: 'gamma', size: 's' }]);
    write(root, '.dashboard-layout.json', { layout: [{ id: 'alpha', size: 's' }] });
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(journal(root)['dashboard.layout']).toMatchObject({ status: 'skipped', reason: 'Ziel vorhanden' });
    expect(getSetting(root, 'dashboard.layout')).toEqual([{ id: 'gamma', size: 's' }]);
  });

  it('a read error in one workspace does not stop the seeding of the next', async () => {
    const anna = path.join(root, 'users', 'anna');
    const bert = path.join(root, 'users', 'bert');
    fs.mkdirSync(path.join(anna, '.data', 'settings.json'), { recursive: true }); // a directory: every read fails with EISDIR
    fs.mkdirSync(bert, { recursive: true });
    await migrateAll({ botDir: root, workspaces: [anna, bert], entries: [] });
    expect(getSetting(bert, 'dashboard.seenWidgets')).toEqual(['alpha', 'beta', 'gamma']);
    expect(warn.mock.calls.flat().join('\n')).toContain('dashboard.seenWidgets');
  });

  it('a broken file fails, a copy goes to .data/broken and the original stays', async () => {
    write(root, '.dashboard-layout.json', '{not json');
    const report = await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(report.failed).toBe(2);
    expect(fs.readdirSync(path.join(root, '.data', 'broken')).some(f => f.startsWith('dashboard.layout-'))).toBe(true);
    expect(fs.readFileSync(path.join(root, '.dashboard-layout.json'), 'utf-8')).toBe('{not json');
    expect(getSetting(root, 'dashboard.layout')).toBeNull();
  });
});

describe('single-value files', () => {
  const ws = (layout: 'single' | 'multi') => (layout === 'single' ? root : path.join(root, 'users', 'anna'));

  it.each(['single', 'multi'] as const)('moves every file of the workspace (%s user)', async (layout) => {
    const dir = ws(layout);
    write(dir, '.shipping-review.json', { ids: [3, 'x', 5] });
    write(dir, '.push-state.json', { expiryNotified: { '1': '2026-12-01' }, guiUpdateNotified: '3.0.0' });
    write(dir, '.push-quota-warn.json', { 'https://push.example/e1': 90 });
    write(dir, '.temp/browser-auto.json', { visibleUntil: '2026-12-20T10:00:00.000Z' });
    write(dir, '.last_download_all.json', { timestamp: '2026-12-15T08:00:00.000Z', ids: [1, 2, 'x'] });

    const report = await migrateAll({ botDir: root, workspaces: [dir], entries: [] });

    expect(report.failed).toBe(0);
    expect(getSetting(dir, 'shipping.reviewIds')).toEqual([3, 5]);
    expect(getSetting(dir, 'push.state')).toEqual({ expiryNotified: { '1': '2026-12-01' }, guiUpdateNotified: '3.0.0' });
    expect(getSetting(dir, 'push.quotaWarn')).toEqual({ 'https://push.example/e1': 90 });
    expect(getSetting(dir, 'browser.autoVisibleUntil')).toBe('2026-12-20T10:00:00.000Z');
    expect(getSetting(dir, 'download.lastAll')).toEqual({ timestamp: '2026-12-15T08:00:00.000Z', ids: [1, 2] });
  });

  it.each(['single', 'multi'] as const)('moves the installation-wide files once, from the bot directory (%s user)', async (layout) => {
    write(root, '.temp/bot-channel.json', { channel: 'preview' });
    write(root, '.temp/app-version.json', { version: '3.2.1' });
    // A user workspace never owns these, even when a copy lies there
    write(ws('multi'), '.temp/bot-channel.json', { channel: 'latest' });

    await migrateAll({ botDir: root, workspaces: [ws(layout)], entries: [] });

    expect(getSetting(root, 'bot.channel')).toBe('preview');
    expect(getSetting(root, 'app.version')).toBe('3.2.1');
    const userFile = path.join(ws('multi'), '.data', 'settings.json');
    const userKeys = fs.existsSync(userFile) ? Object.keys(JSON.parse(fs.readFileSync(userFile, 'utf-8')).values) : [];
    expect(userKeys).not.toContain('bot.channel');
    expect(userKeys).not.toContain('app.version');
  });

  it('an unknown channel is not moved', async () => {
    write(root, '.temp/bot-channel.json', { channel: 'nightly' });
    await migrateAll({ botDir: root, workspaces: [root], entries: [] });
    expect(getSetting(root, 'bot.channel')).toBeNull();
  });
});
