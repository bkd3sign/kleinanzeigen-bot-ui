import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const h = vi.hoisted(() => ({ snapshot: vi.fn(() => ({ free: 3, percent: 40 })) }));

vi.mock('@/lib/stats/quota', () => ({ generalQuotaSnapshot: h.snapshot }));
vi.mock('@/lib/yaml/users', () => ({ loadUsers: () => null, getUserWorkspace: (id: string) => id }));

import { accountInputs } from '../accounts';
import { writeQueue } from '../store';

let ws: string;

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'accounts-'));
  process.env.BOT_DIR = ws;
  h.snapshot.mockClear();
});
afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('accountInputs', () => {
  it('computes the quota only for an account with waiting ads or a quota stop', async () => {
    await writeQueue(ws, { entries: [], reserved: [], adminPaused: { since: '2026-12-13T10:00:00.000Z' } });
    expect(accountInputs()).toMatchObject([{ workspace: ws, freeQuota: null, quotaPercent: null }]);
    expect(h.snapshot).not.toHaveBeenCalled();

    await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'quota', since: '2026-12-13T10:00:00.000Z' } });
    expect(accountInputs()).toMatchObject([{ freeQuota: 3, quotaPercent: 40 }]);
    expect(h.snapshot).toHaveBeenCalledTimes(1);
  });
});
