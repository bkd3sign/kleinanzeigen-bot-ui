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

const fields = (body: unknown) => POST(new NextRequest('http://localhost/api/bot/fields', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
}));

beforeEach(() => {
  m.user = { id: 'ua', role: 'user', workspace: '/ws/a' };
  m.unsupported = null;
  m.startJob.mockClear();
});

describe('POST /api/bot/fields', () => {
  it('needs a login', async () => {
    m.user = null;
    expect((await fields({ category: '210/217' })).status).toBe(401);
  });

  it('answers 409 when the installed bot lacks the command', async () => {
    m.unsupported = 'kennt fields nicht';
    expect((await fields({ category: '210/217' })).status).toBe(409);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it.each([{}, { category: 'a b' }, { category: '../x' }, { category: '210/..' }, { category: '' }, { category: 'x;rm' }])('refuses %j', async (body) => {
    expect((await fields(body)).status).toBe(400);
    expect(m.startJob).not.toHaveBeenCalled();
  });

  it('starts `fields --category=` in the caller workspace, also for a category name', async () => {
    await fields({ category: '210/217/zubehoer', verbose: true });
    await fields({ category: 'Fahrräder' });
    m.user = { id: 'ub', role: 'user', workspace: '/ws/b' };
    await fields({ category: '210/217' });
    expect(m.startJob.mock.calls.map((c) => c.slice(0, 3))).toEqual([
      ['fields --category=210/217/zubehoer --verbose', '/ws/a', 'ua'],
      ['fields --category=Fahrräder', '/ws/a', 'ua'],
      ['fields --category=210/217', '/ws/b', 'ub'],
    ]);
  });
});
