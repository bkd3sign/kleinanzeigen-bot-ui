import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

const { queue, updates } = vi.hoisted(() => ({
  queue: { busyChecks: 0 },
  updates: { calls: [] as Array<{ channel: string; label?: string; cleanProfile?: boolean; userId?: string }>, finalStatus: 'completed' as 'completed' | 'failed' },
}));

vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => queue.busyChecks-- > 0 }));
vi.mock('@/lib/bot/bot-update', () => ({
  startBotUpdateJob: (channel: string, owner: { userId: string }, opts: { label?: string; cleanProfile?: boolean }) => {
    updates.calls.push({ channel, label: opts.label, cleanProfile: opts.cleanProfile, userId: owner.userId });
    return { job: {}, done: Promise.resolve({ status: updates.finalStatus }) };
  },
}));

import { updateBotAfterAppUpdate, autoUpdateChannel } from '../auto-update';
import { writeInstalledChannel } from '../bot-channel';
import { getSetting } from '@/lib/store/settings';
import { botAssetName } from '../release-asset';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
let botDir: string;
let botCmd: string;
let fetchSpy: ReturnType<typeof vi.fn>;

function release(binaryContent: string) {
  return { assets: [{ name: botAssetName(), url: 'https://api.github.com/repos/Second-Hand-Friends/kleinanzeigen-bot/releases/assets/1', size: 1, digest: `sha256:${sha(binaryContent)}` }] };
}
const run = (appVersion = '2.80.0') => updateBotAfterAppUpdate({ botDir, botCmd, appVersion, idlePollMs: 0 });
const recorded = () => getSetting<string | null>(botDir, 'app.version');
const savedBotDir = process.env.BOT_DIR;

beforeEach(() => {
  botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-update-'));
  process.env.BOT_DIR = botDir;
  botCmd = path.join(botDir, 'bot', 'kleinanzeigen-bot');
  fs.mkdirSync(path.dirname(botCmd), { recursive: true });
  fs.writeFileSync(botCmd, 'old-bot');
  queue.busyChecks = 0;
  updates.calls = [];
  updates.finalStatus = 'completed';
  fetchSpy = vi.fn(async () => new Response(JSON.stringify(release('new-bot'))));
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.BOT_AUTO_SYNC;
  if (savedBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = savedBotDir;
  fs.rmSync(botDir, { recursive: true, force: true });
});

describe('autoUpdateChannel', () => {
  it('stays on stable unless the user chose preview in the app', async () => {
    expect(autoUpdateChannel(botDir)).toBe('latest');
    await writeInstalledChannel(botDir, 'latest');
    expect(autoUpdateChannel(botDir)).toBe('latest');
    await writeInstalledChannel(botDir, 'preview');
    expect(autoUpdateChannel(botDir)).toBe('preview');
  });
});

describe('updateBotAfterAppUpdate', () => {
  it('updates to the newest stable bot after an app update and remembers the app version', async () => {
    expect(await run()).toBe('updated');
    // The automatic run keeps the bot's login (no profile wipe) and shows as a system job.
    expect(updates.calls).toEqual([{ channel: 'latest', label: 'automatisch nach App-Update', cleanProfile: false, userId: 'system' }]);
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/latest$/);
    expect(recorded()).toBe('2.80.0');
  });

  it('does nothing on a restart without an app update', async () => {
    await run();
    updates.calls = [];
    expect(await run()).toBe('unchanged');
    expect(updates.calls).toEqual([]);
  });

  it('follows the preview channel the user chose', async () => {
    await writeInstalledChannel(botDir, 'preview');
    await run();
    expect(updates.calls[0].channel).toBe('preview');
    expect(String(fetchSpy.mock.calls[0][0])).toMatch(/\/preview$/);
  });

  it('skips the download when the installed bot already is the newest', async () => {
    fs.writeFileSync(botCmd, 'new-bot');
    expect(await run()).toBe('current');
    expect(updates.calls).toEqual([]);
    expect(recorded()).toBe('2.80.0');
  });

  it('waits for a running bot job before replacing the bot', async () => {
    queue.busyChecks = 3;
    expect(await run()).toBe('updated');
    expect(queue.busyChecks).toBeLessThan(0);
  });

  // Offline or a failed update must be retried at the next start, not marked as done.
  it('retries at the next start when offline or when the update failed', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await run()).toBe('offline');
    expect(recorded()).toBeNull();
    updates.finalStatus = 'failed';
    expect(await run()).toBe('failed');
    expect(recorded()).toBeNull();
  });

  it('is switched off with BOT_AUTO_SYNC=false', async () => {
    process.env.BOT_AUTO_SYNC = 'false';
    expect(await run()).toBe('disabled');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // A custom BOT_CMD (wrapper script, test fake) is the operator's file: never replace it unasked.
  it('leaves a custom BOT_CMD alone', async () => {
    botCmd = path.join(botDir, 'my-wrapper.sh');
    fs.writeFileSync(botCmd, 'wrapper');
    expect(await run()).toBe('custom-bot');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(fs.readFileSync(botCmd, 'utf-8')).toBe('wrapper');
  });
});
