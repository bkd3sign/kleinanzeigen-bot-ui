import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import yaml from 'js-yaml';

const NEW_BINARY = Buffer.from('#!/bin/sh\necho 2026+new\n');
const sha256 = crypto.createHash('sha256').update(NEW_BINARY).digest('hex');

const queue = { busy: false };
const holders = new Map<string, number[] | null>();

vi.mock('@/lib/bot/release-asset', () => ({
  botAssetName: () => 'kleinanzeigen-bot-linux-amd64',
  fetchRelease: async () => ({}),
  findReleaseAsset: () => ({ url: 'https://example.invalid/bot', sha256, size: NEW_BINARY.length }),
}));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => queue.busy }));
vi.mock('@/lib/bot/browser-cleanup', () => ({
  getProfileHolderPids: async (ws: string) => (holders.has(ws) ? holders.get(ws) : []),
}));

let dir: string;

function seedProfile(ws: string): string {
  const profile = path.join(ws, '.temp', 'browser-profile');
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, 'Cookies'), 'x');
  return profile;
}

function writeUsers(ids: string[]): void {
  const users = ids.map((id) => ({ id, email: `${id}@x.de`, role: 'admin', password_hash: 'h' }));
  fs.writeFileSync(path.join(dir, 'users.yaml'), yaml.dump({ jwt_secret: 's', invites: [], users }));
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-update-guard-'));
  fs.mkdirSync(path.join(dir, 'bot'));
  fs.writeFileSync(path.join(dir, 'bot', 'kleinanzeigen-bot'), '#!/bin/sh\necho 2026+old\n', { mode: 0o755 });
  vi.stubEnv('BOT_DIR', dir);
  vi.stubEnv('BOT_CMD', path.join(dir, 'bot', 'kleinanzeigen-bot'));
  vi.stubGlobal('fetch', async () => new Response(NEW_BINARY));
  queue.busy = false;
  holders.clear();
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('startBotUpdateJob guards', () => {
  it('refuses with 409 while a bot job holds the queue, and starts no job', async () => {
    queue.busy = true;
    const { startBotUpdateJob } = await import('../bot-update');
    const { jobs } = await import('../jobs');
    expect(() => startBotUpdateJob('latest', { userId: 'u1', workspace: dir })).toThrow(expect.objectContaining({ statusCode: 409 }));
    expect(jobs.size).toBe(0);
  });

  it('refuses a second update while one is running (they share one temp file)', async () => {
    const { startBotUpdateJob } = await import('../bot-update');
    const first = startBotUpdateJob('latest', { userId: 'u1', workspace: dir });
    expect(() => startBotUpdateJob('latest', { userId: 'u1', workspace: dir })).toThrow(expect.objectContaining({ statusCode: 409 }));
    await first.done;
    // Once it finished, a new update may start again
    const again = startBotUpdateJob('latest', { userId: 'u1', workspace: dir });
    await again.done;
  });
});

describe('startBotUpdateJob browser profile cleanup', () => {
  it('single-user (workspace === BOT_DIR): removes the idle profile', async () => {
    writeUsers(['owner']);
    const profile = seedProfile(dir);
    const { startBotUpdateJob } = await import('../bot-update');
    const { job, done } = startBotUpdateJob('latest', { userId: 'owner', workspace: dir });
    await done;
    expect(job.status).toBe('completed');
    expect(fs.existsSync(profile)).toBe(false);
  });

  it('multi-user (workspace !== BOT_DIR): cleans each user profile, not the unused root one', async () => {
    writeUsers(['a', 'b']);
    const a = seedProfile(path.join(dir, 'users', 'a'));
    const b = seedProfile(path.join(dir, 'users', 'b'));
    const { startBotUpdateJob } = await import('../bot-update');
    const { done } = startBotUpdateJob('latest', { userId: 'a', workspace: path.join(dir, 'users', 'a') });
    await done;
    expect(fs.existsSync(a)).toBe(false);
    expect(fs.existsSync(b)).toBe(false);
  });

  it('keeps a profile that a live browser (VNC login, messaging) still holds, and says so', async () => {
    writeUsers(['owner']);
    const profile = seedProfile(dir);
    holders.set(path.resolve(dir), [4242]);
    const { startBotUpdateJob } = await import('../bot-update');
    const { job, done } = startBotUpdateJob('latest', { userId: 'owner', workspace: dir });
    await done;
    expect(fs.existsSync(profile)).toBe(true);
    expect(job.output).toContain('Browser läuft noch');
  });

  it('keeps the profile when the holder lookup is undetermined', async () => {
    writeUsers(['owner']);
    const profile = seedProfile(dir);
    holders.set(path.resolve(dir), null);
    const { startBotUpdateJob } = await import('../bot-update');
    const { done } = startBotUpdateJob('latest', { userId: 'owner', workspace: dir });
    await done;
    expect(fs.existsSync(profile)).toBe(true);
  });

  it('cleanProfile: false leaves every profile alone', async () => {
    writeUsers(['owner']);
    const profile = seedProfile(dir);
    const { startBotUpdateJob } = await import('../bot-update');
    const { done } = startBotUpdateJob('latest', { userId: 'owner', workspace: dir }, { cleanProfile: false });
    await done;
    expect(fs.existsSync(profile)).toBe(true);
  });
});
