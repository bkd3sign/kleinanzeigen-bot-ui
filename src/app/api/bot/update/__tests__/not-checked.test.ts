import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  startJob: vi.fn((command: string) => ({ job_id: 'j1', command, status: 'queued' })),
  checkPublishQuota: vi.fn(() => ({ ok: false })),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => ({ id: 'u1', role: 'owner', workspace: '/ws' }) }));
vi.mock('@/lib/bot/jobs', () => ({ startJob: m.startJob, withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/bot/compatibility', () => ({ unsupportedBotCommandMessage: async () => null }));
vi.mock('@/lib/stats/quota', () => ({ checkPublishQuota: m.checkPublishQuota, quotaFullMessage: () => '' }));

import { POST as update } from '../route';
import { POST as extend } from '../../extend/route';

const post = (url: string, body: unknown) => new NextRequest(`http://localhost${url}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

beforeEach(() => m.startJob.mockClear());

// Update and extend change existing listings; they never create a new one, so a full quota must not stop them.
describe('update and extend ignore the publish quota', () => {
  it('update starts although the quota check would fail', async () => {
    expect((await update(post('/api/bot/update', { ads: 'all' }))).status).toBe(200);
    expect(m.startJob).toHaveBeenCalledWith('update --ads=all', '/ws', 'u1');
    expect(m.checkPublishQuota).not.toHaveBeenCalled();
  });

  it('extend starts although the quota check would fail', async () => {
    expect((await extend(post('/api/bot/extend', { ads: 'all' }))).status).toBe(200);
    expect(m.startJob).toHaveBeenCalledWith('extend --ads=all', '/ws', 'u1');
    expect(m.checkPublishQuota).not.toHaveBeenCalled();
  });
});
