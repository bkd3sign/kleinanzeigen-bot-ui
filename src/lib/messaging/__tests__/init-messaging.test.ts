import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { startResponder } = vi.hoisted(() => ({ startResponder: vi.fn() }));
vi.mock('../responder', () => ({ startResponder, resumeResponderNow: vi.fn() }));

import { initMessaging } from '../gateway';

let botDir: string;

beforeEach(() => {
  botDir = fs.mkdtempSync(path.join(os.tmpdir(), 'init-messaging-'));
  process.env.BOT_DIR = botDir;
  fs.writeFileSync(path.join(botDir, '.messaging-rules.yaml'), 'mode: review\n');
  startResponder.mockClear();
  delete (globalThis as { __messagingInitDone?: unknown }).__messagingInitDone;
});

afterEach(() => {
  fs.rmSync(botDir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('initMessaging', () => {
  // The boot starter and the first /api/auth/me both call it: a second start would replace the responder state
  // and drop its pending replies.
  it('second call is a no-op: each responder starts once (pending replies survive)', () => {
    initMessaging();
    initMessaging();
    expect(startResponder).toHaveBeenCalledTimes(1);
    expect(startResponder).toHaveBeenCalledWith(botDir, 'review');
  });

  it('the guard is shared between separately loaded bundles', async () => {
    initMessaging();
    vi.resetModules();
    const again = await import('../gateway');
    again.initMessaging();
    expect(startResponder).toHaveBeenCalledTimes(1);
  });
});
