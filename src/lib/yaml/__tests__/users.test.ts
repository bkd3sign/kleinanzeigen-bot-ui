import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import yaml from 'js-yaml';
import type { UsersData } from '@/types/auth';

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'users-test-'));
  process.env.BOT_DIR = tmpDir;
  // Reset module cache so users.ts picks up new BOT_DIR
  vi.resetModules();
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

async function importUsers() {
  const mod = await import('../users');
  return mod;
}

function writeUsersYaml(data: UsersData) {
  fs.writeFileSync(
    path.join(tmpDir, 'users.yaml'),
    yaml.dump(data, { flowLevel: -1 }),
  );
}

function readUsersYaml(): UsersData {
  const content = fs.readFileSync(path.join(tmpDir, 'users.yaml'), 'utf-8');
  return yaml.load(content) as UsersData;
}

const MOCK_USERS_DATA: UsersData = {
  jwt_secret: 'test-secret-123',
  users: [
    {
      id: 'test_user',
      email: 'test@example.com',
      password_hash: '$2a$10$abcdef',
      role: 'admin',
      display_name: 'Test User',
      created_at: '2026-01-01T00:00:00Z',
    },
  ],
  invites: [],
};

describe('generateUserId', () => {
  it('converts email to safe directory name', async () => {
    const { generateUserId } = await importUsers();
    const id = generateUserId('test@example.com');
    expect(id).toBeTruthy();
    expect(id).not.toContain('/');
    expect(id).not.toContain('..');
  });

  it('produces consistent output', async () => {
    const { generateUserId } = await importUsers();
    const a = generateUserId('user@test.de');
    const b = generateUserId('user@test.de');
    expect(a).toBe(b);
  });
});

describe('loadUsers', () => {
  it('returns null when users.yaml does not exist', async () => {
    const { loadUsers } = await importUsers();
    expect(loadUsers()).toBeNull();
  });

  it('reads and parses users.yaml', async () => {
    writeUsersYaml(MOCK_USERS_DATA);
    const { loadUsers } = await importUsers();
    const data = loadUsers();
    expect(data).not.toBeNull();
    expect(data!.users).toHaveLength(1);
    expect(data!.users[0].email).toBe('test@example.com');
    expect(data!.jwt_secret).toBe('test-secret-123');
  });
});

describe('saveUsers', () => {
  it('writes users.yaml', async () => {
    const { saveUsers } = await importUsers();
    saveUsers(MOCK_USERS_DATA);
    expect(fs.existsSync(path.join(tmpDir, 'users.yaml'))).toBe(true);
    const saved = readUsersYaml();
    expect(saved.users).toHaveLength(1);
    expect(saved.jwt_secret).toBe('test-secret-123');
  });

  it('writes users.yaml owner-only', async () => {
    const { saveUsers } = await importUsers();
    saveUsers(MOCK_USERS_DATA);
    expect(fs.statSync(path.join(tmpDir, 'users.yaml')).mode & 0o777).toBe(0o600);
  });

  it('tightens a pre-existing world-readable users.yaml', async () => {
    const file = path.join(tmpDir, 'users.yaml');
    fs.writeFileSync(file, 'users: []\n');
    fs.chmodSync(file, 0o644);
    const { saveUsers } = await importUsers();
    saveUsers(MOCK_USERS_DATA);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('initUsersFile creates users.yaml owner-only', async () => {
    const { initUsersFile } = await importUsers();
    expect(initUsersFile(MOCK_USERS_DATA)).toBe(true);
    expect(fs.statSync(path.join(tmpDir, 'users.yaml')).mode & 0o777).toBe(0o600);
  });
});

describe('ensureJwtSecret', () => {
  it('returns existing secret without modifying', async () => {
    writeUsersYaml(MOCK_USERS_DATA);
    const { ensureJwtSecret } = await importUsers();
    const secret = ensureJwtSecret(MOCK_USERS_DATA);
    expect(secret).toBe('test-secret-123');
  });

  it('generates and persists secret when missing', async () => {
    const data: UsersData = { users: [], invites: [] };
    writeUsersYaml(data);
    const { ensureJwtSecret } = await importUsers();
    const secret = ensureJwtSecret(data);
    expect(secret).toBeTruthy();
    expect(secret.length).toBe(64); // 32 bytes hex
    // Verify it was saved to disk
    const saved = readUsersYaml();
    expect(saved.jwt_secret).toBe(secret);
  });
});

describe('isSingleUser / isMultiUser', () => {
  it('single user when no users.yaml', async () => {
    const { isSingleUser, isMultiUser } = await importUsers();
    expect(isSingleUser()).toBe(true);
    expect(isMultiUser()).toBe(false);
  });

  it('single user with one user', async () => {
    writeUsersYaml(MOCK_USERS_DATA);
    const { isSingleUser, isMultiUser } = await importUsers();
    expect(isSingleUser()).toBe(true);
    expect(isMultiUser()).toBe(false);
  });

  it('multi user with two users', async () => {
    const data: UsersData = {
      ...MOCK_USERS_DATA,
      users: [
        MOCK_USERS_DATA.users[0],
        { id: 'user2', email: 'user2@test.de', password_hash: '$2a$10$xyz', role: 'user', display_name: 'User 2', created_at: '2026-01-02T00:00:00Z' },
      ],
    };
    writeUsersYaml(data);
    const { isSingleUser, isMultiUser } = await importUsers();
    expect(isSingleUser()).toBe(false);
    expect(isMultiUser()).toBe(true);
  });
});

describe('createUserWorkspace', () => {
  it('creates workspace directories', async () => {
    // Need multi-user mode for workspace isolation
    const data: UsersData = {
      ...MOCK_USERS_DATA,
      users: [
        MOCK_USERS_DATA.users[0],
        { id: 'user2', email: 'user2@test.de', password_hash: '$2a$10$xyz', role: 'user', display_name: 'User 2', created_at: '2026-01-02T00:00:00Z' },
      ],
    };
    writeUsersYaml(data);
    const { createUserWorkspace } = await importUsers();
    const ws = createUserWorkspace('newuser');
    expect(fs.existsSync(path.join(ws, 'ads', 'templates'))).toBe(true);
    expect(fs.existsSync(path.join(ws, 'downloaded-ads'))).toBe(true);
  });
});

describe('migrateOwnerToMultiUser — push files and offline drafts', () => {
  const owner = path.join('users', 'owner');

  it('migrateOwnerToMultiUser moves push files to owner workspace', async () => {
    fs.writeFileSync(path.join(tmpDir, '.push-subscriptions.json'), '[{"endpoint":"https://p/1"}]');
    fs.writeFileSync(path.join(tmpDir, '.push-state.json'), '{"x":1}');
    const { migrateOwnerToMultiUser } = await importUsers();
    migrateOwnerToMultiUser('owner');
    expect(fs.readFileSync(path.join(tmpDir, owner, '.push-subscriptions.json'), 'utf-8')).toBe('[{"endpoint":"https://p/1"}]');
    expect(fs.readFileSync(path.join(tmpDir, owner, '.push-state.json'), 'utf-8')).toBe('{"x":1}');
    expect(fs.existsSync(path.join(tmpDir, '.push-subscriptions.json'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, '.push-state.json'))).toBe(false);
  });

  it('moves the deferred quota pushes and the quota warning memory with the owner', async () => {
    fs.writeFileSync(path.join(tmpDir, '.push-deferred.json'), '[]');
    fs.writeFileSync(path.join(tmpDir, '.push-quota-warn.json'), '{"https://p/1":80}');
    const { migrateOwnerToMultiUser } = await importUsers();
    migrateOwnerToMultiUser('owner');
    expect(fs.readFileSync(path.join(tmpDir, owner, '.push-quota-warn.json'), 'utf-8')).toBe('{"https://p/1":80}');
    expect(fs.existsSync(path.join(tmpDir, owner, '.push-deferred.json'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, '.push-quota-warn.json'))).toBe(false);
  });

  it('does not overwrite existing push files in owner workspace', async () => {
    fs.mkdirSync(path.join(tmpDir, owner), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, owner, '.push-subscriptions.json'), '[{"endpoint":"https://p/keep"}]');
    fs.writeFileSync(path.join(tmpDir, '.push-subscriptions.json'), '[{"endpoint":"https://p/root"}]');
    const { migrateOwnerToMultiUser } = await importUsers();
    migrateOwnerToMultiUser('owner');
    expect(fs.readFileSync(path.join(tmpDir, owner, '.push-subscriptions.json'), 'utf-8')).toBe('[{"endpoint":"https://p/keep"}]');
  });

  it('migration moves offline drafts', async () => {
    fs.mkdirSync(path.join(tmpDir, '.offline-drafts', 'd1'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.offline-drafts', 'd1', 'draft.json'), '{}');
    const { migrateOwnerToMultiUser } = await importUsers();
    migrateOwnerToMultiUser('owner');
    expect(fs.existsSync(path.join(tmpDir, owner, '.offline-drafts', 'd1', 'draft.json'))).toBe(true);
    expect(fs.existsSync(path.join(tmpDir, '.offline-drafts'))).toBe(false);
  });

  it('creates the owner folder before the store settings move into it', async () => {
    const { setSetting, getSetting } = await import('@/lib/store/settings');
    await setSetting(tmpDir, 'shipping.reviewIds', [7]);
    expect(fs.existsSync(path.join(tmpDir, owner))).toBe(false);
    const { migrateOwnerToMultiUser } = await importUsers();
    migrateOwnerToMultiUser('owner');
    expect(fs.existsSync(path.join(tmpDir, owner, '.data', 'settings.json'))).toBe(true);
    expect(getSetting(path.join(tmpDir, owner), 'shipping.reviewIds')).toEqual([7]);
  });

  it('is a no-op for push files when the root has none', async () => {
    const { migrateOwnerToMultiUser } = await importUsers();
    migrateOwnerToMultiUser('owner');
    expect(fs.existsSync(path.join(tmpDir, owner, '.push-subscriptions.json'))).toBe(false);
  });

  it('migrateOwnerToMultiUser moves .dashboard-layout.json to the owner workspace', async () => {
    fs.writeFileSync(path.join(tmpDir, '.dashboard-layout.json'), '{"layout":[]}');
    const { migrateOwnerToMultiUser } = await importUsers();
    migrateOwnerToMultiUser('owner');
    expect(fs.readFileSync(path.join(tmpDir, owner, '.dashboard-layout.json'), 'utf-8')).toBe('{"layout":[]}');
    expect(fs.existsSync(path.join(tmpDir, '.dashboard-layout.json'))).toBe(false);
  });

  it('keeps an existing .dashboard-layout.json in the owner workspace', async () => {
    fs.mkdirSync(path.join(tmpDir, owner), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, owner, '.dashboard-layout.json'), '{"layout":"keep"}');
    fs.writeFileSync(path.join(tmpDir, '.dashboard-layout.json'), '{"layout":"root"}');
    const { migrateOwnerToMultiUser } = await importUsers();
    migrateOwnerToMultiUser('owner');
    expect(fs.readFileSync(path.join(tmpDir, owner, '.dashboard-layout.json'), 'utf-8')).toBe('{"layout":"keep"}');
  });

  it('carries the owner\'s settings keys into the owner workspace and leaves only the installation-wide ones at the root', async () => {
    const { migrateOwnerToMultiUser } = await importUsers();
    fs.mkdirSync(path.join(tmpDir, owner), { recursive: true });
    const { setSetting, getSetting, getSettingRevision } = await import('@/lib/store/settings');
    await setSetting(tmpDir, 'dashboard.layout', [{ id: 'quota', size: 'm' }]);
    await setSetting(tmpDir, 'dashboard.seenWidgets', ['quota']);
    await setSetting(tmpDir, 'push.state', { guiUpdateNotified: '3.0.0' });
    await setSetting(tmpDir, 'push.quotaWarn', { 'https://p/1': 90 });
    await setSetting(tmpDir, 'shipping.reviewIds', [4, 5]);
    await setSetting(tmpDir, 'download.lastAll', { timestamp: '', ids: [1, 2] });
    await setSetting(tmpDir, 'bot.channel', 'preview');

    migrateOwnerToMultiUser('owner');

    const ws = path.join(tmpDir, owner);
    expect(getSetting(ws, 'dashboard.layout')).toEqual([{ id: 'quota', size: 'm' }]);
    expect(getSettingRevision(ws, 'dashboard.layout')).toBe(1);
    expect(getSetting(ws, 'dashboard.seenWidgets')).toEqual(['quota']);
    expect(getSetting(ws, 'push.state')).toEqual({ guiUpdateNotified: '3.0.0' });
    expect(getSetting(ws, 'push.quotaWarn')).toEqual({ 'https://p/1': 90 });
    expect(getSetting(ws, 'shipping.reviewIds')).toEqual([4, 5]);
    expect(getSetting(ws, 'download.lastAll')).toEqual({ timestamp: '', ids: [1, 2] });
    // the root keeps only what belongs to the installation
    const root = JSON.parse(fs.readFileSync(path.join(tmpDir, '.data', 'settings.json'), 'utf-8'));
    expect(Object.keys(root.values)).toEqual(['bot.channel']);
    expect(getSetting(tmpDir, 'bot.channel')).toBe('preview');
    expect(getSetting(tmpDir, 'dashboard.layout')).toBeNull();
  });

  it('a value the owner workspace already has wins over the root one', async () => {
    const { migrateOwnerToMultiUser } = await importUsers();
    const { setSetting, getSetting } = await import('@/lib/store/settings');
    const ws = path.join(tmpDir, owner);
    fs.mkdirSync(ws, { recursive: true });
    await setSetting(ws, 'shipping.reviewIds', [9]);
    await setSetting(tmpDir, 'shipping.reviewIds', [1]);
    migrateOwnerToMultiUser('owner');
    expect(getSetting(ws, 'shipping.reviewIds')).toEqual([9]);
  });
});
