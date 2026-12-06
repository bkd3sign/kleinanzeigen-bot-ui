import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type * as ChildProcess from 'child_process';

const { spawnMock, ensureProfileFreeForLaunch, queue } = vi.hoisted(() => ({
  spawnMock: vi.fn(() => { throw new Error('spawn must not be called'); }),
  ensureProfileFreeForLaunch: vi.fn(async () => {}),
  queue: { busy: true },
}));

vi.mock('child_process', async (orig) => ({ ...(await orig<typeof ChildProcess>()), spawn: spawnMock }));
vi.mock('@/lib/bot/browser-cleanup', () => ({
  ensureProfileFreeForLaunch,
  detectBrowserBin: () => '/usr/bin/chromium',
  killOrphanedChromium: vi.fn(),
  cleanBrowserProfile: vi.fn(),
}));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => queue.busy }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncKioskPort: () => undefined, isVncKioskActive: () => false }));
vi.mock('../responder', () => ({ startResponder: vi.fn() }));

import { ensureSession } from '../gateway';

let workspace: string;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-queue-'));
  spawnMock.mockClear();
  ensureProfileFreeForLaunch.mockClear();
  queue.busy = true;
});

afterEach(() => {
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('ensureSession while a bot job owns the shared profile', () => {
  // Launching here would kill the job's browser via ensureProfileFreeForLaunch(fullWipe).
  it('stays browserless instead of freeing the profile and launching Chromium', async () => {
    const session = await ensureSession(workspace);
    expect(session.status).toBe('browserless');
    expect(ensureProfileFreeForLaunch).not.toHaveBeenCalled();
    expect(spawnMock).not.toHaveBeenCalled();
  });
});
