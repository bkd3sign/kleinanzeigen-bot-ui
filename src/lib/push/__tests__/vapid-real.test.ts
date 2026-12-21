// No web-push mock here: proves the named exports of the installed (ESM-only) package are what the code imports.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import { makeTmpBotDir } from './helpers';

let dir: string;

beforeEach(async () => {
  dir = makeTmpBotDir();
  vi.resetModules();
});

afterEach(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

const bytes = (b64url: string) => Buffer.from(b64url, 'base64url');

describe('real web-push', () => {
  it('getVapidKeys generates a base64url P-256 key pair (65-byte public, 32-byte private)', async () => {
    const { getVapidKeys } = await import('../vapid');
    const keys = await getVapidKeys();
    expect(keys.publicKey).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(keys.privateKey).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(bytes(keys.publicKey)).toHaveLength(65);
    expect(bytes(keys.privateKey)).toHaveLength(32);
    expect(await getVapidKeys()).toEqual(keys);
  });

  it('the sender module exposes the real sendNotification', async () => {
    const mod = await import('web-push');
    expect(typeof mod.sendNotification).toBe('function');
    expect(typeof mod.generateVAPIDKeys).toBe('function');
  });
});
