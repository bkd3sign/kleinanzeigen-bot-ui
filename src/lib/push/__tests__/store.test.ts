import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { makeTmpBotDir, writeUsers, rec } from './helpers';

let dir: string;

beforeEach(async () => {
  dir = makeTmpBotDir();
  vi.resetModules();
});

afterEach(async () => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

const load = () => import('../store');
const file = (ws: string) => path.join(ws, '.data', 'push-subscriptions.json');

describe('push store', () => {
  it('round-trips records', async () => {
    const s = await load();
    await s.upsertSubscription(dir, rec('https://p/1'));
    expect(s.readSubscriptions(dir)).toEqual([rec('https://p/1')]);
  });

  it('upsert replaces same endpoint', async () => {
    const s = await load();
    await s.upsertSubscription(dir, rec('https://p/1', { label: 'alt' }));
    await s.upsertSubscription(dir, rec('https://p/1', { label: 'neu' }));
    const all = s.readSubscriptions(dir);
    expect(all).toHaveLength(1);
    expect(all[0].label).toBe('neu');
  });

  it('returns [] on corrupt file', async () => {
    const s = await load();
    fs.mkdirSync(path.dirname(file(dir)), { recursive: true });
    fs.writeFileSync(file(dir), '{not json');
    expect(s.readSubscriptions(dir)).toEqual([]);
    fs.writeFileSync(file(dir), '{"a":1}');
    expect(s.readSubscriptions(dir)).toEqual([]);
  });

  it('writes file with mode 0600', async () => {
    const s = await load();
    await s.upsertSubscription(dir, rec('https://p/1'));
    expect(fs.statSync(file(dir)).mode & 0o777).toBe(0o600);
  });

  it('removeSubscription reports whether something was removed', async () => {
    const s = await load();
    await s.upsertSubscription(dir, rec('https://p/1'));
    expect(await s.removeSubscription(dir, 'https://p/x')).toBe(false);
    expect(await s.removeSubscription(dir, 'https://p/1')).toBe(true);
    expect(s.readSubscriptions(dir)).toEqual([]);
  });

  it('removeAllSubscriptions clears the workspace and returns the count', async () => {
    const s = await load();
    await s.upsertSubscription(dir, rec('https://p/1'));
    await s.upsertSubscription(dir, rec('https://p/2'));
    expect(await s.removeAllSubscriptions(dir)).toBe(2);
    expect(s.readSubscriptions(dir)).toEqual([]);
    expect(await s.removeAllSubscriptions(dir)).toBe(0);
  });

  it('removes endpoint from other workspaces on subscribe', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const anna = path.join(dir, 'users', 'anna');
    const ben = path.join(dir, 'users', 'ben');
    const s = await load();
    await s.upsertSubscription(anna, rec('https://p/phone'));
    await s.upsertSubscription(anna, rec('https://p/other'));
    await s.upsertSubscription(dir, rec('https://p/phone'));
    await s.upsertSubscription(ben, rec('https://p/phone'));
    await s.removeEndpointFromOtherWorkspaces('https://p/phone', ben);
    expect(s.readSubscriptions(anna).map((r) => r.endpoint)).toEqual(['https://p/other']);
    expect(s.readSubscriptions(dir)).toEqual([]);
    expect(s.readSubscriptions(ben).map((r) => r.endpoint)).toEqual(['https://p/phone']);
  });

  it('prefs of user A unchanged when user B updates (separate workspaces)', async () => {
    writeUsers(dir, ['anna', 'ben']);
    const anna = path.join(dir, 'users', 'anna');
    const ben = path.join(dir, 'users', 'ben');
    const s = await load();
    await s.upsertSubscription(anna, rec('https://p/a'));
    await s.upsertSubscription(ben, rec('https://p/b'));
    await s.updatePrefs(ben, 'https://p/b', { new_message: false });
    await s.updatePrefs(ben, 'https://p/a', { new_message: false });
    expect(s.readSubscriptions(anna)[0].prefs.new_message).toBe(true);
    expect(s.readSubscriptions(ben)[0].prefs.new_message).toBe(false);
  });

  it('two devices of one user keep separate prefs', async () => {
    const s = await load();
    await s.upsertSubscription(dir, rec('https://p/1'));
    await s.upsertSubscription(dir, rec('https://p/2'));
    expect((await s.updatePrefs(dir, 'https://p/1', { job_completed: true }))?.prefs.job_completed).toBe(true);
    const [one, two] = s.readSubscriptions(dir);
    expect(one.prefs.job_completed).toBe(true);
    expect(two.prefs.job_completed).toBe(false);
    expect(await s.updatePrefs(dir, 'https://p/missing', { job_completed: true })).toBeNull();
  });

  it('file stays valid when the write aborts before the rename', async () => {
    const s = await load();
    await s.upsertSubscription(dir, rec('https://p/1'));
    const spy = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('disk gone');
    });
    await expect(s.upsertSubscription(dir, rec('https://p/2'))).rejects.toThrow('disk gone');
    spy.mockRestore();
    expect(s.readSubscriptions(dir).map((r) => r.endpoint)).toEqual(['https://p/1']);
    expect(fs.existsSync(`${file(dir)}.tmp`)).toBe(false);
    await s.upsertSubscription(dir, rec('https://p/2'));
    expect(s.readSubscriptions(dir)).toHaveLength(2);
  });
});
