import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  cancelJobsForUser: vi.fn(() => 2),
  removeSchedule: vi.fn(() => true),
  stopResponder: vi.fn(),
  stopSession: vi.fn(),
  stopVncLogin: vi.fn(async () => {}),
  saveUsers: vi.fn(async () => {}),
}));

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'admin', role: 'admin', workspace: '/ws' }),
  requireAdmin: () => {},
}));
vi.mock('@/lib/yaml/users', () => ({
  loadUsers: async () => ({ users: [{ id: 'admin' }, { id: 'victim' }], invites: [] }),
  saveUsers: m.saveUsers,
}));
vi.mock('@/lib/bot/jobs', () => ({ cancelJobsForUser: m.cancelJobsForUser }));
vi.mock('@/lib/bot/scheduler', () => ({
  loadSchedules: () => [
    { id: 'custom-a', created_by: 'victim' },
    { id: 'custom-b', created_by: 'admin' },
  ],
  removeSchedule: m.removeSchedule,
}));
vi.mock('@/lib/messaging/responder', () => ({ stopResponder: m.stopResponder }));
vi.mock('@/lib/messaging/gateway', () => ({ stopSession: m.stopSession }));
vi.mock('@/lib/vnc/lifecycle', () => ({ stopVncLogin: m.stopVncLogin }));
vi.mock('fs/promises', () => ({ rm: async () => {}, default: { rm: async () => {} } }));

import { DELETE } from '../route';

beforeEach(() => vi.clearAllMocks());

describe('DELETE /api/admin/users/[userId]', () => {
  it('stops jobs, schedules, responder, messaging and VNC of the deleted user', async () => {
    const res = await DELETE(
      new NextRequest('http://localhost/api/admin/users/victim', { method: 'DELETE' }),
      { params: Promise.resolve({ userId: 'victim' }) },
    );
    expect(res.status).toBe(200);
    expect(m.cancelJobsForUser).toHaveBeenCalledWith('victim', expect.stringMatching(/users[\\/]victim$/));
    expect(m.removeSchedule).toHaveBeenCalledTimes(1);
    expect(m.removeSchedule).toHaveBeenCalledWith('custom-a');
    expect(m.stopResponder).toHaveBeenCalledWith(expect.stringMatching(/users[\\/]victim$/));
    expect(m.stopSession).toHaveBeenCalledWith(expect.stringMatching(/users[\\/]victim$/));
    expect(m.stopVncLogin).toHaveBeenCalledWith(expect.stringMatching(/users[\\/]victim$/));
    expect(m.saveUsers).toHaveBeenCalled();
  });

  it('saves users first, then stops VNC before messaging', async () => {
    const order: string[] = [];
    m.saveUsers.mockImplementation(async () => { order.push('save'); });
    m.stopVncLogin.mockImplementation(async () => { order.push('vnc'); });
    m.cancelJobsForUser.mockImplementation(() => { order.push('jobs'); return 0; });
    m.removeSchedule.mockImplementation(() => { order.push('schedule'); return true; });
    m.stopResponder.mockImplementation(() => { order.push('responder'); });
    m.stopSession.mockImplementation(() => { order.push('session'); });

    await DELETE(
      new NextRequest('http://localhost/api/admin/users/victim', { method: 'DELETE' }),
      { params: Promise.resolve({ userId: 'victim' }) },
    );
    expect(order).toEqual(['save', 'vnc', 'jobs', 'schedule', 'responder', 'session']);
  });
});
