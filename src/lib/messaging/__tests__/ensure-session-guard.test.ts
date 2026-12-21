import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type * as ChildProcess from 'child_process';

const { spawnMock, ensureProfileFreeForLaunch } = vi.hoisted(() => ({
  spawnMock: vi.fn(() => { throw new Error('spawn must not be called'); }),
  ensureProfileFreeForLaunch: vi.fn(async () => {}),
}));

vi.mock('child_process', async (orig) => ({ ...(await orig<typeof ChildProcess>()), spawn: spawnMock }));
vi.mock('@/lib/bot/browser-cleanup', () => ({
  ensureProfileFreeForLaunch,
  detectBrowserBin: () => '/usr/bin/chromium',
  killOrphanedChromium: vi.fn(),
  cleanBrowserProfile: vi.fn(),
}));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => false }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncKioskPort: () => undefined, isVncKioskActive: () => false }));
vi.mock('../responder', () => ({ startResponder: vi.fn() }));

import { ensureSession } from '../gateway';
import { MessagingPausedError, readProtectionState } from '../protection';
import { emptyLoginGuard } from '@/lib/store/function-datasets';
import { seedDataset } from '@/lib/store/__tests__/seed';

let workspace: string;
const writeRules = (yamlText: string) => fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), yamlText);

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-guard-'));
  spawnMock.mockClear();
  ensureProfileFreeForLaunch.mockClear();
});

afterEach(() => fs.rmSync(workspace, { recursive: true, force: true }));

describe('ensureSession automatic logins', () => {
  // The old behaviour: every responder poll after an expired session launched a password login.
  it('never launches a login when automatic re-login is off', async () => {
    writeRules('mode: auto\nprotection:\n  auto_relogin: false\n');
    await expect(ensureSession(workspace, { automatic: true })).rejects.toMatchObject({ name: 'MessagingPausedError', reason: 'needs_login' });
    expect(ensureProfileFreeForLaunch).not.toHaveBeenCalled();
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('waits out the cooldown after a failed automatic login', async () => {
    writeRules('mode: auto\nprotection:\n  auto_relogin: true\n');
    seedDataset(workspace, 'messaging-protection', { loginGuard: { ...emptyLoginGuard(), failures: 1, lastFailureAt: Date.now() }, unlimitedConversations: [] });
    const err = await ensureSession(workspace, { automatic: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MessagingPausedError);
    expect((err as MessagingPausedError).reason).toBe('login_failed');
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('counts an allowed automatic attempt against the daily cap', async () => {
    writeRules('mode: auto\n');  // existing rules file → legacy: auto re-login on, capped
    ensureProfileFreeForLaunch.mockRejectedValueOnce(new Error('stop before launching Chromium'));
    await ensureSession(workspace, { automatic: true }).catch(() => {});
    expect(ensureProfileFreeForLaunch).toHaveBeenCalledTimes(1);
    expect(readProtectionState(workspace).loginGuard.attemptsToday).toBe(1);
  });

  it('pauses with daily_limit once the automatic attempts of the day are used up', async () => {
    writeRules('mode: auto\n');
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    seedDataset(workspace, 'messaging-protection', { loginGuard: { ...emptyLoginGuard(), day, attemptsToday: 3 }, unlimitedConversations: [] });
    await expect(ensureSession(workspace, { automatic: true })).rejects.toMatchObject({ reason: 'daily_limit' });
    expect(ensureProfileFreeForLaunch).not.toHaveBeenCalled();
  });
});
