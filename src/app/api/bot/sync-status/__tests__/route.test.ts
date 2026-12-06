import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  user: null as { id: string; role: string; workspace: string } | null,
  unsupported: null as string | null,
  startJob: vi.fn((command: string, workspace: string, userId: string) => ({ job_id: 'j1', command, workspace, userId, status: 'queued' })),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => m.user }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: m.startJob, withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/bot/compatibility', () => ({ unsupportedBotCommandMessage: async () => m.unsupported }));
import { POST } from '../route';

const syncStatus = (body: unknown) => POST(new NextRequest('http://localhost/api/bot/sync-status', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  m.user = { id: 'ua', role: 'user', workspace: '/ws/a' };
  m.unsupported = null;
  m.startJob.mockClear();
});

describe('POST /api/bot/sync-status', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await syncStatus({ ads: 'all' })).status).toBe(401);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('answers 409 when the installed bot lacks the command', async () => {
    m.unsupported = 'Der installierte Bot kennt sync-status nicht';
    const res = await syncStatus({ ads: 'all' });
    expect(res.status).toBe(409);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('refuses an unknown ads value with 400', async () => {
    expect((await syncStatus({ ads: 'foo' })).status).toBe(400);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('starts `sync-status --ads=all` in the caller workspace', async () => {
    const res = await syncStatus({ ads: 'all', verbose: true });
    expect(res.status).toBe(200);
    expect(m.startJob).toHaveBeenCalledWith('sync-status --ads=all --verbose', '/ws/a', 'ua');
  });

  it('runs in the workspace of each caller, a body workspace is ignored', async () => {
    await syncStatus({ ads: 'all', workspace: '/ws/a' });
    m.user = { id: 'ub', role: 'user', workspace: '/ws/b' };
    await syncStatus({ ads: 'all', workspace: '/ws/a' });
    expect(m.startJob.mock.calls.map((c) => [c[1], c[2]])).toEqual([['/ws/a', 'ua'], ['/ws/b', 'ub']]);
  });
});
