import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';

const h = vi.hoisted(() => ({
  user: { value: null as null | { id: string; role: string; workspace: string } },
  checkQuotaNow: vi.fn(),
}));

vi.mock('@/lib/auth/middleware', async (original) => {
  const { ApiError } = await import('@/lib/security/validation'); // the factory is hoisted above static imports
  return {
    ...(await original<Record<string, unknown>>()),
    getCurrentUser: async () => {
      if (!h.user.value) throw new ApiError(401, 'Anmeldung erforderlich');
      return h.user.value;
    },
  };
});
vi.mock('@/lib/publish-throttle/runtime', () => ({ checkQuotaNow: h.checkQuotaNow }));

import { POST } from '../route';
import { writeQueue } from '@/lib/publish-throttle/store';

let ws: string;
const post = () => POST(new NextRequest('http://localhost/api/publish-queue/check', { method: 'POST' }));

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-check-'));
  process.env.BOT_DIR = ws;
  h.user.value = { id: 'u1', role: 'user', workspace: ws };
  h.checkQuotaNow.mockReset().mockResolvedValue({ freeQuota: 2, quotaPercent: 80, used: 8, limit: 10, checkedAt: '2026-12-13T12:00:00.000Z' });
});
afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('POST /api/publish-queue/check', () => {
  it('requires a signed-in user', async () => {
    h.user.value = null;
    expect((await post()).status).toBe(401);
    expect(h.checkQuotaNow).not.toHaveBeenCalled();
  });

  it('forces a fresh quota check of the own account and returns the numbers', async () => {
    const body = await (await post()).json();
    expect(h.checkQuotaNow).toHaveBeenCalledWith(ws, { force: true });
    expect(body).toEqual({ ok: true, used: 8, limit: 10, percent: 80, checked_at: '2026-12-13T12:00:00.000Z', quota_stop: false });
  });

  it('says whether a quota stop still holds after the check', async () => {
    await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'quota', since: '2026-12-13T10:00:00.000Z', used: 10, limit: 10 } });
    expect((await (await post()).json()).quota_stop).toBe(true);
  });

  it('lets one forced check per workspace and minute through: the second answers 429 without asking Kleinanzeigen', async () => {
    expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(429);
    expect(h.checkQuotaNow).toHaveBeenCalledTimes(1);
  });

  it('returns null numbers when the quota is unknown', async () => {
    h.checkQuotaNow.mockResolvedValue({ freeQuota: null, quotaPercent: null, used: null, limit: null });
    expect(await (await post()).json()).toMatchObject({ used: null, limit: null, percent: null });
  });
});
