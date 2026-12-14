import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import yaml from 'js-yaml';
import type { UsersData } from '@/types/auth';
import { sanitizeUserId } from '@/lib/security/validation';
import { writePrivateFileSync } from '@/lib/security/private-file';

const BOT_DIR = process.env.BOT_DIR || process.cwd();
const USERS_FILE = path.join(BOT_DIR, 'users.yaml');

// Mtime-based cache to avoid re-parsing on every request
let usersCache: UsersData | null = null;
let usersCacheMtime: number = 0;

/**
 * Read users.yaml with mtime-based caching to avoid re-parsing on every request.
 * Returns null if users.yaml does not exist.
 */
export function loadUsers(): UsersData | null {
  if (!fs.existsSync(USERS_FILE)) {
    usersCache = null;
    return null;
  }
  const stat = fs.statSync(USERS_FILE);
  const mtime = stat.mtimeMs;
  if (usersCache !== null && mtime === usersCacheMtime) {
    return usersCache;
  }
  const content = fs.readFileSync(USERS_FILE, 'utf-8');
  const data = (yaml.load(content) as UsersData) ?? {
    users: [],
    invites: [],
  };
  usersCache = data;
  usersCacheMtime = mtime;
  return data;
}

/**
 * Write users.yaml and update cache.
 */
export function saveUsers(data: UsersData): void {
  const content = yaml.dump(data, {
    flowLevel: -1,
    sortKeys: false,
    noCompatMode: true,
  });
  writePrivateFileSync(USERS_FILE, content);
  usersCache = data;
  usersCacheMtime = fs.statSync(USERS_FILE).mtimeMs;
}

/**
 * Auto-generate jwt_secret if missing, save to file, and return it.
 */
export function ensureJwtSecret(data: UsersData): string {
  if (!data.jwt_secret) {
    data.jwt_secret = crypto.randomBytes(32).toString('hex');
    saveUsers(data);
  }
  return data.jwt_secret;
}

/**
 * Check if the system is in single-user mode (only one user exists).
 */
export function isSingleUser(): boolean {
  const data = loadUsers();
  return !data || data.users.length <= 1;
}

/**
 * Check if multi-user mode is active (users.yaml exists with >1 user).
 */
export function isMultiUser(): boolean {
  if (!fs.existsSync(USERS_FILE)) return false;
  const data = loadUsers();
  return !!data && data.users.length > 1;
}

/**
 * Get workspace path for a given user ID: multi-user → BOT_DIR/users/<userId>; single-user without users/<userId>/ → BOT_DIR root
 * (fresh install); single-user with an existing users/<userId>/ (owner migrated to the multi-user layout) → BOT_DIR/users/<userId>,
 * also after all non-owner users were deleted.
 */
export function getUserWorkspace(userId: string): string {
  if (!isSingleUser()) {
    return path.join(BOT_DIR, 'users', userId);
  }
  const userPath = path.join(BOT_DIR, 'users', userId);
  if (fs.existsSync(userPath)) {
    return userPath;
  }
  return BOT_DIR;
}

/**
 * Create workspace directories for a new user.
 * Returns the workspace root path.
 */
export function createUserWorkspace(userId: string): string {
  const ws = getUserWorkspace(userId);
  fs.mkdirSync(path.join(ws, 'ads', 'templates'), { recursive: true });
  fs.mkdirSync(path.join(ws, 'downloaded-ads'), { recursive: true });
  return ws;
}

/**
 * Migrate owner data from root to users/<ownerId>/ when switching to multi-user: copies only user-specific config (login, ad_defaults),
 * keeps server config (browser, timeouts, captcha, diagnostics, …) on root, moves ads/ and downloaded-ads/ to the owner workspace.
 */
export function migrateOwnerToMultiUser(ownerId: string): void {
  const ownerWs = path.join(BOT_DIR, 'users', ownerId);
  fs.mkdirSync(path.join(ownerWs, 'ads', 'templates'), { recursive: true });
  fs.mkdirSync(path.join(ownerWs, 'downloaded-ads'), { recursive: true });

  // Extract user-specific config from root config.yaml
  const rootConfigPath = path.join(BOT_DIR, 'config.yaml');
  const ownerConfigPath = path.join(ownerWs, 'config.yaml');
  if (fs.existsSync(rootConfigPath)) {
    const rootConfig = yaml.load(fs.readFileSync(rootConfigPath, 'utf-8')) as Record<string, unknown> ?? {};

    // Copy user-specific sections to owner workspace (only if not already migrated)
    if (!fs.existsSync(ownerConfigPath)) {
      const userConfig: Record<string, unknown> = {};
      if (rootConfig.login) userConfig.login = rootConfig.login;
      if (rootConfig.ad_defaults) userConfig.ad_defaults = rootConfig.ad_defaults;
      writePrivateFileSync(ownerConfigPath, yaml.dump(userConfig, { flowLevel: -1, sortKeys: false }));
    }

    // Remove user-specific keys from root config — in multi-user mode the root
    // config is server-only (browser, timeouts, captcha, etc.).
    // Each user's workspace holds their own login + ad_defaults.
    const serverConfig = { ...rootConfig };
    delete serverConfig.login;
    delete serverConfig.ad_defaults;
    writePrivateFileSync(rootConfigPath, yaml.dump(serverConfig, { flowLevel: -1, sortKeys: false, noCompatMode: true }));
  }

  // Move ads/
  const rootAds = path.join(BOT_DIR, 'ads');
  const ownerAds = path.join(ownerWs, 'ads');
  if (fs.existsSync(rootAds)) {
    for (const entry of fs.readdirSync(rootAds)) {
      const src = path.join(rootAds, entry);
      const dest = path.join(ownerAds, entry);
      if (!fs.existsSync(dest)) {
        fs.renameSync(src, dest);
      }
    }
    fs.rmSync(rootAds, { recursive: true, force: true });
  }

  // Move downloaded-ads/
  const rootDownloaded = path.join(BOT_DIR, 'downloaded-ads');
  const ownerDownloaded = path.join(ownerWs, 'downloaded-ads');
  if (fs.existsSync(rootDownloaded)) {
    for (const entry of fs.readdirSync(rootDownloaded)) {
      const src = path.join(rootDownloaded, entry);
      const dest = path.join(ownerDownloaded, entry);
      if (!fs.existsSync(dest)) {
        fs.renameSync(src, dest);
      }
    }
    fs.rmSync(rootDownloaded, { recursive: true, force: true });
  }

  // Move push state, offline drafts and the dashboard arrangement (only if the owner workspace has none yet)
  for (const name of ['.push-subscriptions.json', '.push-state.json', '.push-deferred.json', '.push-quota-warn.json', '.offline-drafts', '.dashboard-layout.json']) {
    const src = path.join(BOT_DIR, name);
    const dest = path.join(ownerWs, name);
    if (fs.existsSync(src) && !fs.existsSync(dest)) {
      fs.renameSync(src, dest);
    }
  }
}

/**
 * Atomically create users.yaml if it does not yet exist.
 * Uses the O_EXCL flag so concurrent calls cannot both succeed.
 * Returns true if the file was written, false if it already existed.
 */
export function initUsersFile(data: UsersData): boolean {
  const content = yaml.dump(data, {
    flowLevel: -1,
    sortKeys: false,
    noCompatMode: true,
  });
  try {
    fs.writeFileSync(USERS_FILE, content, { encoding: 'utf-8', flag: 'wx', mode: 0o600 });
    usersCache = data;
    usersCacheMtime = fs.statSync(USERS_FILE).mtimeMs;
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw err;
  }
}

/**
 * Generate a safe user ID from email for use as directory name.
 */
export function generateUserId(email: string): string {
  return sanitizeUserId(email);
}

/**
 * True when another user already has this email (case-insensitive) or, for new
 * accounts, would get the same generated id (ids are lowercased/sanitized, so
 * `A@x` and `a@x` share a workspace). `excludeId` skips the user being changed.
 */
export function isEmailTaken(
  users: ReadonlyArray<{ id: string; email: string }>,
  email: string,
  opts: { excludeId?: string; checkId?: boolean } = {},
): boolean {
  const lower = email.toLowerCase();
  const newId = opts.checkId ? generateUserId(email) : null;
  return users.some(
    (u) =>
      u.id !== opts.excludeId &&
      (u.email.toLowerCase() === lower || (newId !== null && u.id === newId)),
  );
}

/**
 * Map every known user id to its current email, for display such as log line prefixes and job labels. The id is a frozen directory name
 * derived from the email at registration, so it can differ from the current email. Falls back to the raw id when no user matches.
 */
export function getUserLabelMap(): Record<string, string> {
  const data = loadUsers();
  const map: Record<string, string> = {};
  if (data) {
    for (const user of data.users) {
      map[user.id] = user.email;
    }
  }
  return map;
}
