import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { DEFAULT_BADGE_SOURCES, DEFAULT_PUSH_PREFS, type PushSubscriptionRecord } from '../types';

export function makeTmpBotDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-test-'));
  process.env.BOT_DIR = dir;
  return dir;
}

export const JWT_SECRET = 'test-secret';

export function writeUsers(
  dir: string,
  ids: string[],
  roles: Record<string, 'admin' | 'user'> = {},
  opts: { workspaces?: boolean } = {},
): void {
  fs.writeFileSync(
    path.join(dir, 'users.yaml'),
    yaml.dump({
      jwt_secret: JWT_SECRET,
      invites: [],
      users: ids.map((id, i) => ({
        id,
        email: `${id}@example.test`,
        password_hash: 'x',
        role: roles[id] ?? (i === 0 ? 'admin' : 'user'),
        display_name: id,
        created_at: new Date().toISOString(),
      })),
    }),
  );
  if (opts.workspaces === false) return;
  for (const id of ids) fs.mkdirSync(path.join(dir, 'users', id), { recursive: true });
}

export function rec(endpoint: string, over: Partial<PushSubscriptionRecord> = {}): PushSubscriptionRecord {
  return {
    endpoint,
    keys: { p256dh: 'p256', auth: 'auth' },
    label: 'Gerät',
    origin: 'https://app.test',
    created_at: '2026-11-28T00:00:00.000Z',
    prefs: { ...DEFAULT_PUSH_PREFS },
    quiet: { enabled: false, from: '22:00', to: '07:00', tz: 'UTC' },
    badge: { ...DEFAULT_BADGE_SOURCES },
    ...over,
  };
}
