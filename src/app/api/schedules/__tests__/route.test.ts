import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const { updateSchedule, addSchedule, removeSchedule, triggerSchedule, currentUser, schedulesData } = vi.hoisted(() => ({
  removeSchedule: vi.fn((_id: string) => true),
  addSchedule: vi.fn((_schedule: Record<string, unknown>) => ({ id: 'custom-new' })),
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
    addSchedule,
    removeSchedule,
    triggerSchedule,
    validateCron: () => true,
  };
});

import { GET, PUT, POST, DELETE } from '../route';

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

describe('max_ads', () => {
  const post = (body: object) =>
    POST(new NextRequest('http://localhost/api/schedules', { method: 'POST', body: JSON.stringify(body) }));
  const base = { name: 'n', command: 'publish --ads=new', cron: '0 6 * * *' };

  beforeEach(() => addSchedule.mockClear());

  it('PUT keeps a whole number >= 1', async () => {
    expect((await put({ id: 'custom-1', max_ads: 3 })).status).toBe(200);
    expect(updateSchedule).toHaveBeenCalledWith('custom-1', { max_ads: 3 });
  });

  it.each([null, ''])('PUT clears the cap with %j', async (value) => {
    await put({ id: 'custom-1', max_ads: value });
    expect(updateSchedule).toHaveBeenCalledWith('custom-1', { max_ads: null });
  });

  it('accepts the upper bound 500 and rejects 501', async () => {
    expect((await put({ id: 'custom-1', max_ads: 500 })).status).toBe(200);
    expect((await put({ id: 'custom-1', max_ads: 501 })).status).toBe(400);
  });

  it('PUT of a capped system schedule with a cleared cap forks without the cap', async () => {
    schedulesData.list = [{ id: 'publish-new', name: 's', command: 'publish --ads=new', cron: '0 6 * * *', enabled: false, created_by: 'system', max_ads: 7 }];
    await put({ id: 'publish-new', max_ads: null });
    expect(addSchedule.mock.calls.at(-1)?.[0]).not.toHaveProperty('max_ads');
    await put({ id: 'publish-new', name: 'renamed' });
    expect(addSchedule).toHaveBeenLastCalledWith(expect.objectContaining({ max_ads: 7 }));
  });

  it.each([0, -1, 1.5, 'x', '5', true, {}])('rejects %j on PUT and POST', async (value) => {
    const res = await put({ id: 'custom-1', max_ads: value });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toMatch(/ganze Zahl von 1 bis 500/);
    expect(updateSchedule).not.toHaveBeenCalled();
    expect((await post({ ...base, max_ads: value })).status).toBe(400);
    expect(addSchedule).not.toHaveBeenCalled();
  });

  it('PUT drops the cap when the command it sets is not publish', async () => {
    await put({ id: 'custom-1', command: 'update --ads=all', max_ads: 3 });
    expect(updateSchedule).toHaveBeenCalledWith('custom-1', { command: 'update --ads=all' });
  });

  it('POST stores the cap for publish only', async () => {
    expect((await post({ ...base, max_ads: 4 })).status).toBe(201);
    expect(addSchedule).toHaveBeenLastCalledWith(expect.objectContaining({ max_ads: 4 }));
    await post({ ...base, command: 'update --ads=all', max_ads: 4 });
    expect(addSchedule.mock.calls.at(-1)?.[0]).not.toHaveProperty('max_ads');
    await post({ ...base, max_ads: null });
    expect(addSchedule.mock.calls.at(-1)?.[0]).not.toHaveProperty('max_ads');
  });

  it('PUT of a system schedule copies the cap into the personal copy (publish only)', async () => {
    schedulesData.list = [{ id: 'publish-new', name: 's', command: 'publish --ads=new', cron: '0 6 * * *', enabled: false, created_by: 'system' }];
    await put({ id: 'publish-new', max_ads: 2 });
    expect(addSchedule).toHaveBeenLastCalledWith(expect.objectContaining({ max_ads: 2, forked_from: 'publish-new', created_by: 'u1' }));
    await put({ id: 'publish-new', max_ads: 2, command: 'verify --verbose' });
    expect(addSchedule.mock.calls.at(-1)?.[0]).not.toHaveProperty('max_ads');
  });
});

describe('system vs own schedules', () => {
  const del = (id: string) => DELETE(new NextRequest('http://localhost/api/schedules', { method: 'DELETE', body: JSON.stringify({ id }) }));
  const demo = { id: 'demo-publish-daily', name: 'Demo', command: 'publish --ads=new', cron: '0 6 * * *', enabled: true, created_by: 'u1' };
  const legacy = { id: 'old-nightly', name: 'Alt', command: 'verify', cron: '0 6 * * *', enabled: true, created_by: 'system' };
  const standard = { id: 'verify', name: 'Prüfen', command: 'verify', cron: '0 8 * * 6', enabled: false, created_by: 'system' };

  beforeEach(() => { addSchedule.mockClear(); removeSchedule.mockClear(); });

  it('edits a user-owned schedule with any id in place, without a fork', async () => {
    schedulesData.list = [demo];
    const res = await put({ id: 'demo-publish-daily', name: 'Neu' });
    expect(res.status).toBe(200);
    expect(updateSchedule).toHaveBeenCalledWith('demo-publish-daily', { name: 'Neu' });
    expect(addSchedule).not.toHaveBeenCalled();
  });

  it.each([['a default id', standard], ['a legacy created_by system entry', legacy]])('forks %s into the editor\'s own schedule', async (_name, schedule) => {
    schedulesData.list = [schedule];
    const res = await put({ id: schedule.id, enabled: true });
    expect(res.status).toBe(201);
    expect(addSchedule).toHaveBeenCalledWith(expect.objectContaining({ forked_from: schedule.id, created_by: 'u1', enabled: true }));
    expect(updateSchedule).not.toHaveBeenCalled();
  });

  it('keeps editing a custom- schedule in place', async () => {
    schedulesData.list = [{ ...demo, id: 'custom-5' }];
    await put({ id: 'custom-5', name: 'x' });
    expect(updateSchedule).toHaveBeenCalledWith('custom-5', { name: 'x' });
    expect(addSchedule).not.toHaveBeenCalled();
  });

  it('refuses a non-admin to edit or delete another user\'s schedule with a demo- id', async () => {
    schedulesData.list = [{ ...demo, created_by: 'u2' }];
    expect((await put({ id: 'demo-publish-daily', name: 'x' })).status).toBe(403);
    expect((await del('demo-publish-daily')).status).toBe(403);
    expect(updateSchedule).not.toHaveBeenCalled();
    expect(removeSchedule).not.toHaveBeenCalled();
  });

  it('lets the owner delete a demo- schedule and an admin delete anyone\'s', async () => {
    schedulesData.list = [demo];
    expect((await del('demo-publish-daily')).status).toBe(200);
    currentUser.role = 'admin';
    schedulesData.list = [{ ...demo, created_by: 'u2' }];
    expect((await del('demo-publish-daily')).status).toBe(200);
    expect(removeSchedule).toHaveBeenCalledTimes(2);
  });

  it('marks system schedules in the list, and lists an unforked default with the user\'s own ones', async () => {
    schedulesData.list = [standard, legacy, demo, { ...demo, id: 'custom-9', created_by: 'u2' }];
    const res = await GET(new NextRequest('http://localhost/api/schedules'));
    const { schedules } = await res.json() as { schedules: Array<{ id: string; system: boolean }> };
    expect(schedules.map((s) => [s.id, s.system])).toEqual([['verify', true], ['old-nightly', true], ['demo-publish-daily', false]]);
  });

  it('hides a default the user forked', async () => {
    schedulesData.list = [standard, { ...demo, id: 'custom-3', forked_from: 'verify' }];
    const res = await GET(new NextRequest('http://localhost/api/schedules'));
    const { schedules } = await res.json() as { schedules: Array<{ id: string }> };
    expect(schedules.map((s) => s.id)).toEqual(['custom-3']);
  });

  it('lets a non-admin trigger only system schedules and their own', async () => {
    triggerSchedule.mockClear();
    schedulesData.list = [demo];
    const trigger = (id: string) => POST(new NextRequest('http://localhost/api/schedules', { method: 'POST', body: JSON.stringify({ action: 'trigger', id }) }));
    expect((await trigger('demo-publish-daily')).status).toBe(200);
    schedulesData.list = [{ ...demo, created_by: 'u2' }];
    expect((await trigger('demo-publish-daily')).status).toBe(403);
  });
});

describe('several users', () => {
  const del = (id: string) => DELETE(new NextRequest('http://localhost/api/schedules', { method: 'DELETE', body: JSON.stringify({ id }) }));
  const post = (body: object) => POST(new NextRequest('http://localhost/api/schedules', { method: 'POST', body: JSON.stringify(body) }));
  const mine = (id: string, created_by: string) => ({ id, name: id, command: 'publish --ads=new', cron: '0 6 * * *', enabled: true, created_by });
  const standard = { id: 'verify', name: 'Prüfen', command: 'verify', cron: '0 8 * * 6', enabled: false, created_by: 'system' };
  const as = (id: string, role = 'user') => { currentUser.id = id; currentUser.role = role; };
  const idsFor = async () => ((await (await GET(new NextRequest('http://localhost/api/schedules'))).json()) as { schedules: Array<{ id: string }> }).schedules.map((s) => s.id);

  beforeEach(() => {
    addSchedule.mockClear(); removeSchedule.mockClear();
    as('u1');
    schedulesData.list = [standard, mine('custom-a', 'u1'), mine('demo-b', 'u2'), mine('custom-b', 'u2')];
  });
  afterEach(() => as('u1'));

  it.each(['demo-b', 'custom-b'])('keeps user 1 from editing or deleting user 2\'s %s', async (id) => {
    expect((await put({ id, name: 'x' })).status).toBe(403);
    expect((await del(id)).status).toBe(403);
    expect(updateSchedule).not.toHaveBeenCalled();
    expect(removeSchedule).not.toHaveBeenCalled();
  });

  it.each(['demo-b', 'custom-b'])('lets an admin edit and delete user 2\'s %s', async (id) => {
    as('admin-1', 'admin');
    expect((await put({ id, name: 'x' })).status).toBe(200);
    expect((await del(id)).status).toBe(200);
    expect(updateSchedule).toHaveBeenCalledWith(id, { name: 'x' });
    expect(removeSchedule).toHaveBeenCalledWith(id);
  });

  it('forks a default for the acting user only', async () => {
    await put({ id: 'verify', enabled: true });
    expect(addSchedule).toHaveBeenLastCalledWith(expect.objectContaining({ created_by: 'u1', forked_from: 'verify' }));
    as('u2');
    await put({ id: 'verify', enabled: true });
    expect(addSchedule).toHaveBeenLastCalledWith(expect.objectContaining({ created_by: 'u2', forked_from: 'verify' }));
    expect(updateSchedule).not.toHaveBeenCalled();
  });

  it('gives a duplicate to the acting user, who then sees it; the other user does not', async () => {
    addSchedule.mockImplementation((s: Record<string, unknown>) => {
      const copy = { id: 'custom-copy', ...s };
      schedulesData.list.push(copy);
      return copy as { id: string };
    });
    try {
      as('u2');
      const res = await post({ name: 'Prüfen (Kopie)', command: 'verify', cron: '0 8 * * 6', enabled: false });
      expect(res.status).toBe(201);
      expect(addSchedule).toHaveBeenLastCalledWith(expect.objectContaining({ created_by: 'u2', enabled: false }));
      expect(await idsFor()).toContain('custom-copy');
      as('u1');
      expect(await idsFor()).not.toContain('custom-copy');
    } finally {
      addSchedule.mockImplementation((_s: Record<string, unknown>) => ({ id: 'custom-new' }));
    }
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
