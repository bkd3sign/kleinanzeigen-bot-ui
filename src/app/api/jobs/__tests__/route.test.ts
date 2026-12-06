import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { currentUser, store } = vi.hoisted(() => ({
  currentUser: { value: null as null | { id: string; role: string } },
  store: new Map<string, Record<string, unknown>>(),
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => currentUser.value }));
vi.mock('@/lib/bot/jobs', () => ({ jobs: store, withUserLabels: (list: unknown[]) => list }));

import { GET } from '../route';

const job = (id: string, userId: string, startedAt: string) => ({
  job_id: id,
  command: 'publish',
  status: 'completed',
  started_at: startedAt,
  user_id: userId,
  workspace: '/ws',
  output: 'a long log text',
  start_log: 'start',
  hints: ['hint'],
  ad_issues: [{ title: 'x' }],
  files: ['ads/a.yaml'],
});

const list = (query = '') => GET(new NextRequest(`http://localhost/api/jobs${query}`));

beforeEach(() => {
  store.clear();
  store.set('a', job('a', 'u1', '2026-12-01T10:00:00Z'));
  store.set('b', job('b', 'u2', '2026-12-02T10:00:00Z'));
  currentUser.value = { id: 'u1', role: 'user' };
});

describe('GET /api/jobs', () => {
  it('requires a signed-in user, with or without summary', async () => {
    currentUser.value = null;
    expect((await list()).status).toBe(401);
    expect((await list('?summary=1')).status).toBe(401);
  });

  it('returns full jobs by default', async () => {
    const body = await (await list()).json();
    expect(body.jobs).toHaveLength(1);
    expect(body.jobs[0]).toMatchObject({ output: 'a long log text', hints: ['hint'], ad_issues: [{ title: 'x' }], files: ['ads/a.yaml'] });
  });

  it('omits the log text and per-run details with summary=1', async () => {
    const body = await (await list('?summary=1')).json();
    expect(body.jobs[0].output).toBe('');
    expect(body.jobs[0]).not.toHaveProperty('hints');
    expect(body.jobs[0]).not.toHaveProperty('ad_issues');
    expect(body.jobs[0]).not.toHaveProperty('start_log');
    expect(body.jobs[0]).not.toHaveProperty('files');
    expect(body.jobs[0]).toMatchObject({ job_id: 'a', command: 'publish', status: 'completed', started_at: '2026-12-01T10:00:00Z' });
  });

  it('keeps the per-user filtering with summary=1', async () => {
    const own = await (await list('?summary=1')).json();
    expect(own.jobs.map((j: { job_id: string }) => j.job_id)).toEqual(['a']);
    expect(own.total).toBe(1);

    currentUser.value = { id: 'u1', role: 'admin' };
    const all = await (await list('?summary=1')).json();
    expect(all.jobs.map((j: { job_id: string }) => j.job_id)).toEqual(['b', 'a']);
    const mine = await (await list('?summary=1&mine=1')).json();
    expect(mine.jobs.map((j: { job_id: string }) => j.job_id)).toEqual(['a']);
  });
});
