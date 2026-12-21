import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

import { makeTmpBotDir } from './helpers';

let counter = 0;
vi.mock('web-push', () => ({
  generateVAPIDKeys: () => ({ publicKey: `pub-${++counter}`, privateKey: `priv-${counter}` }),
}));

let dir: string;

beforeEach(async () => {
  dir = makeTmpBotDir();
  vi.resetModules();
});

afterEach(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
  delete process.env.PUSH_VAPID_SUBJECT;
  delete process.env.PUSH_DISABLED;
});

describe('vapid', () => {
  it('generates once and reuses', async () => {
    const v = await import('../vapid');
    const first = await v.getVapidKeys();
    expect(first.publicKey).toBeTruthy();
    expect(first.privateKey).toBeTruthy();
    const file = path.join(dir, '.data', 'push-vapid.json');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    vi.resetModules();
    const again = await (await import('../vapid')).getVapidKeys();
    expect(again).toEqual(first);
  });

  it('regenerates when the file is unreadable', async () => {
    const v = await import('../vapid');
    fs.mkdirSync(path.join(dir, '.data'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.data', 'push-vapid.json'), 'garbage');
    expect((await v.getVapidKeys()).publicKey).toBeTruthy();
  });

  it('subject falls back to repo url', async () => {
    const v = await import('../vapid');
    expect(v.getVapidSubject()).toBe('https://github.com/bkd3sign/kleinanzeigen-bot-ui');
    process.env.PUSH_VAPID_SUBJECT = 'mailto:ops@example.test';
    expect(v.getVapidSubject()).toBe('mailto:ops@example.test');
  });

  it('isPushDisabled follows PUSH_DISABLED', async () => {
    const v = await import('../vapid');
    expect(v.isPushDisabled()).toBe(false);
    process.env.PUSH_DISABLED = 'true';
    expect(v.isPushDisabled()).toBe(true);
    process.env.PUSH_DISABLED = 'false';
    expect(v.isPushDisabled()).toBe(false);
  });
});
