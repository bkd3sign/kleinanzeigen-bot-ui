import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { makeTmpBotDir, rec, writeUsers } from './helpers';

vi.mock('web-push', () => ({ sendNotification: vi.fn(), generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }) }));

let dir: string;
const notify = vi.fn();
const fetchSpy = vi.fn();

beforeEach(async () => {
  dir = makeTmpBotDir();
  notify.mockReset();
  notify.mockResolvedValue({ delivered: 1, gone: 0, failed: 0 });
  fetchSpy.mockReset();
  fetchSpy.mockResolvedValue(new Response(JSON.stringify({ tag_name: 'v9.9.9', html_url: 'https://github.test/r' }), { status: 200 }));
  vi.stubGlobal('fetch', fetchSpy);
  vi.resetModules();
  vi.doMock('../send', () => ({ sendPush: notify }));
  process.env.NEXT_PUBLIC_APP_VERSION = '2.84.1';
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.doUnmock('../send');
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
  delete process.env.NEXT_PUBLIC_APP_VERSION;
});

const ws = (id: string) => path.join(dir, 'users', id);

async function setup(over: Record<string, Record<string, boolean>> = {}) {
  // admin `a`, plain user `b`; both have a device that wants gui_update unless `over` says otherwise
  writeUsers(dir, ['a', 'b'], { a: 'admin', b: 'user' });
  const store = await import('../store');
  for (const id of ['a', 'b']) {
    const r = rec(`https://fcm.googleapis.com/${id}`);
    Object.assign(r.prefs, over[id] ?? {});
    await store.upsertSubscription(ws(id), r);
  }
  return { check: (await import('../gui-update-check')).checkGuiUpdate, state: await import('../state') };
}

describe('checkGuiUpdate', () => {
  it('notifies admins only', async () => {
    const { check } = await setup();
    await check();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(ws('a'), { type: 'gui_update', title: 'Update verfügbar', body: 'Version 9.9.9 ist da – Changelog im Profil unter „Über“', url: '/', tag: 'gui-update' });
  });

  it('once per version', async () => {
    const { check, state } = await setup();
    await check();
    await check();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(state.readPushState(ws('a')).guiUpdateNotified).toBe('9.9.9');
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ tag_name: 'v9.9.10', html_url: 'u' }), { status: 200 }));
    await check();
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('marks the version only after a device was reached: quiet hours or a failing push service retry on the next run', async () => {
    const { check, state } = await setup();
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ tag_name: 'v9.9.9', html_url: 'u' }), { status: 200 }));
    notify.mockResolvedValueOnce({ delivered: 0, gone: 0, failed: 1 });
    await check();
    expect(state.readPushState(ws('a')).guiUpdateNotified).toBeUndefined();
    await check();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(state.readPushState(ws('a')).guiUpdateNotified).toBe('9.9.9');
  });

  it('silent when GitHub unreachable', async () => {
    const { check } = await setup();
    fetchSpy.mockRejectedValue(new Error('offline'));
    await expect(check()).resolves.toBeUndefined();
    fetchSpy.mockResolvedValue(new Response('', { status: 503 }));
    await expect(check()).resolves.toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
  });

  it('no push when up to date', async () => {
    const { check } = await setup();
    process.env.NEXT_PUBLIC_APP_VERSION = '9.9.9';
    await check();
    expect(notify).not.toHaveBeenCalled();
  });

  it('no GitHub request when no admin has gui_update on', async () => {
    const { check } = await setup({ a: { gui_update: false }, b: { gui_update: true } });
    await check();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('single-user mode: the one user is notified', async () => {
    writeUsers(dir, ['a'], { a: 'admin' }, { workspaces: false });
    const store = await import('../store');
    await store.upsertSubscription(dir, rec('https://fcm.googleapis.com/a'));
    const { checkGuiUpdate } = await import('../gui-update-check');
    await checkGuiUpdate();
    expect(notify).toHaveBeenCalledWith(dir, expect.objectContaining({ type: 'gui_update' }));
  });

  it('skips an admin whose workspace is gone', async () => {
    const { check } = await setup();
    fs.rmSync(ws('a'), { recursive: true, force: true });
    await check();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('PUSH_DISABLED', () => {
  afterEach(() => { delete process.env.PUSH_DISABLED; });

  it('makes no GitHub request and writes no push state', async () => {
    const { check } = await setup();
    process.env.PUSH_DISABLED = '1';
    await check();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(ws('a'), '.push-state.json'))).toBe(false);
  });
});

describe('log sweep', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('a broken users.yaml is logged by reason class only', async () => {
    fs.writeFileSync(path.join(dir, 'users.yaml'), 'users:\n  - email: anna@example.test\n    password_hash: "$2b$10$abcdefghijklmnopqrstuv"\n   broken: [unclosed\n');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { check } = { check: (await import('../gui-update-check')).checkGuiUpdate };
    await expect(check()).resolves.toBeUndefined();
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('YAMLException');
    expect(logged).not.toContain('anna@example.test');
    expect(logged).not.toContain('$2b$10$');
  });
});
