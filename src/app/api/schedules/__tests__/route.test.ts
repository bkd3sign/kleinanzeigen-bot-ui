import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { updateSchedule, triggerSchedule, currentUser, schedulesData } = vi.hoisted(() => ({
  triggerSchedule: vi.fn((_id: string, _userId?: string) => 'job-1' as string | null),
  updateSchedule: vi.fn((_id: string, updates: object) => ({ id: 'custom-1', ...updates })),
  currentUser: { id: 'u1', role: 'user', workspace: '/ws' },
  schedulesData: {
    list: [] as Array<Record<string, unknown>>,
    default: [{ id: 'custom-1', name: 'x', command: 'verify', cron: '0 6 * * *', enabled: false, created_by: 'u1' }] as Array<Record<string, unknown>>,
  },
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => currentUser }));
vi.mock('@/lib/yaml/users', () => ({ getUserLabelMap: () => ({}) }));
vi.mock('@/lib/bot/scheduler', async () => {
  const actual = await vi.importActual<typeof import('@/lib/bot/scheduler')>('@/lib/bot/scheduler');
  return {
    pickScheduleUpdates: actual.pickScheduleUpdates,
    loadSchedules: () => (schedulesData.list.length ? schedulesData.list : schedulesData.default),
    updateSchedule,
    addSchedule: vi.fn(),
    removeSchedule: vi.fn(),
    triggerSchedule,
    validateCron: () => true,
  };
});

import { GET, PUT, POST } from '../route';

const put = (body: object) =>
  PUT(new NextRequest('http://localhost/api/schedules', { method: 'PUT', body: JSON.stringify(body) }));

beforeEach(() => {
  updateSchedule.mockClear();
  currentUser.role = 'user';
  schedulesData.list = [];
});

describe('PUT /api/schedules', () => {
  it.each(['user', 'admin'])('strips created_by and other non-editable fields (%s)', async (role) => {
    currentUser.role = role;
    await put({ id: 'custom-1', name: 'n', enabled: true, created_by: 'victim', forked_from: 'x', last_run: 'y' });
    expect(updateSchedule).toHaveBeenCalledWith('custom-1', { name: 'n', enabled: true });
  });

  it('rejects a command with smuggled flags', async () => {
    const res = await put({ id: 'custom-1', command: 'verify --config=/tmp/other.yaml' });
    expect(res.status).toBe(400);
    expect(updateSchedule).not.toHaveBeenCalled();
  });

  it.each([
    'draft --ads=new',
    'sync-status --ads=all',
    'download --ads=drafts',
    'diagnose',
  ])('accepts the command "%s" for schedules', async (command) => {
    const res = await put({ id: 'custom-1', command });
    expect(res.status).toBe(200);
    expect(updateSchedule).toHaveBeenCalledWith('custom-1', { command });
  });
});

describe('POST /api/schedules trigger', () => {
  const trigger = (id: string) =>
    POST(new NextRequest('http://localhost/api/schedules', { method: 'POST', body: JSON.stringify({ action: 'trigger', id }) }));

  beforeEach(() => triggerSchedule.mockClear());

  it('lets a non-admin run a system schedule, for the caller\'s own workspace', async () => {
    currentUser.role = 'user';
    const res = await trigger('verify');
    expect(res.status).toBe(200);
    expect(triggerSchedule).toHaveBeenCalledWith('verify', 'u1');
  });

  it('still refuses a non-admin another user\'s custom schedule', async () => {
    currentUser.role = 'user';
    schedulesData.list = [{ id: 'custom-9', name: 'x', command: 'verify', cron: '0 6 * * *', enabled: false, created_by: 'u2' }];
    const res = await trigger('custom-9');
    expect(res.status).toBe(403);
    expect(triggerSchedule).not.toHaveBeenCalled();
  });
});

describe('GET /api/schedules?view=active', () => {
  it('returns only the caller\'s own custom schedules to non-admins; admins see all', async () => {
    schedulesData.list = [
      { id: 'custom-1', name: 'mine', command: 'verify', cron: '0 6 * * *', enabled: true, created_by: 'u1' },
      { id: 'custom-2', name: 'theirs', command: 'verify', cron: '0 6 * * *', enabled: true, created_by: 'u2' },
      { id: 'sys-1', name: 'system', command: 'verify', cron: '0 6 * * *', enabled: true, created_by: 'system' },
    ];
    const get = async () => {
      const res = await GET(new NextRequest('http://localhost/api/schedules?view=active'));
      return ((await res.json()).schedules as Array<{ id: string }>).map((s) => s.id);
    };
    currentUser.role = 'user';
    expect(await get()).toEqual(['custom-1']);
    currentUser.role = 'admin';
    expect((await get()).sort()).toEqual(['custom-1', 'custom-2']);
  });
});
