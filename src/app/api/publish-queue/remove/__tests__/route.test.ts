import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import type { QueueEntry } from '@/types/publish-throttle';

const h = vi.hoisted(() => ({ user: { value: null as null | { id: string; role: string; workspace: string } } }));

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

import { POST } from '../route';
import { readQueue, writeQueue } from '@/lib/publish-throttle/store';

let ws: string;
const entry = (file: string): QueueEntry => ({
  file, kind: 'new', enqueuedAt: '2026-12-13T09:00:00.000Z', feesConfirmed: false, source: 'manual', inGeneralQuota: false, keepOld: false,
});
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/publish-queue/remove', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-remove-'));
  process.env.BOT_DIR = ws;
  h.user.value = { id: 'u1', role: 'user', workspace: ws };
});
afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('POST /api/publish-queue/remove', () => {
  it('requires a signed-in user', async () => {
    h.user.value = null;
    expect((await post({ files: ['ads/a.yaml'] })).status).toBe(401);
  });

  it('removes the named entries and returns the removed count', async () => {
    await writeQueue(ws, { entries: [entry('ads/a.yaml'), entry('ads/b.yaml')], reserved: ['ads/r.yaml'] });
    const body = await (await post({ files: ['ads/a.yaml', 'ads/unknown.yaml', 'ads/r.yaml'] })).json();
    expect(body).toEqual({ ok: true, removed: 1 });
    expect(readQueue(ws)).toMatchObject({ entries: [{ file: 'ads/b.yaml' }], reserved: ['ads/r.yaml'] });
  });

  it('rejects a body without files', async () => {
    expect((await post({ files: [] })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });
});
