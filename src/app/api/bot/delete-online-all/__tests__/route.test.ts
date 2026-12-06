import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  user: null as { id: string; role: string; workspace: string } | null,
  features: ['delete-online-all'] as string[] | null,
  startJob: vi.fn((command: string, workspace: string, userId: string) => ({ job_id: 'j1', command, workspace, userId, status: 'queued' })),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: m.startJob, withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/bot/compatibility', () => ({ getInstalledBotFeatures: async () => m.features }));
import { POST } from '../route';

const deleteAll = (body: unknown) => POST(new NextRequest('http://localhost/api/bot/delete-online-all', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  m.user = { id: 'ua', role: 'user', workspace: '/ws/a' };
  m.features = ['delete-online-all'];
  m.startJob.mockClear();
});

describe('POST /api/bot/delete-online-all', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await deleteAll({ confirm: 'ALLE LÖSCHEN' })).status).toBe(401);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it.each([{}, { confirm: 'alle löschen' }, { confirm: 'ALLE LÖSCHEN ' }, { confirm: true }])('refuses %j without the exact phrase', async (body) => {
    const res = await deleteAll(body);
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toBe('Zum Bestätigen „ALLE LÖSCHEN“ eingeben');
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('answers 409 when the installed bot lacks online-all', async () => {
    m.features = [];
    expect((await deleteAll({ confirm: 'ALLE LÖSCHEN' })).status).toBe(409);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('starts exactly `delete --ads=online-all` for a non-admin in the own workspace, unknown binary included', async () => {
    m.features = null;
    expect((await deleteAll({ confirm: 'ALLE LÖSCHEN' })).status).toBe(200);
    await deleteAll({ confirm: 'ALLE LÖSCHEN', verbose: true });
    expect(m.startJob.mock.calls.map((c) => c.slice(0, 3))).toEqual([
      ['delete --ads=online-all', '/ws/a', 'ua'],
      ['delete --ads=online-all --verbose', '/ws/a', 'ua'],
    ]);
  });

  it('runs in the workspace of each caller, a body workspace is ignored', async () => {
    await deleteAll({ confirm: 'ALLE LÖSCHEN', workspace: '/ws/a' });
    m.user = { id: 'ub', role: 'user', workspace: '/ws/b' };
    await deleteAll({ confirm: 'ALLE LÖSCHEN', workspace: '/ws/a' });
    expect(m.startJob.mock.calls.map((c) => [c[1], c[2]])).toEqual([['/ws/a', 'ua'], ['/ws/b', 'ub']]);
  });
});
