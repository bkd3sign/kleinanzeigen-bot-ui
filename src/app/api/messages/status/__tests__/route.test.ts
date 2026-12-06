import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { h } = vi.hoisted(() => ({ h: { status: { status: 'not_started', userId: null } as { status: string; userId: number | null; error?: string } } }));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => ({ id: 'u1', role: 'user', workspace: '/ws-status' }) }));
vi.mock('@/lib/messaging/gateway', () => ({
  getMessagingStatus: async () => h.status,
  ensureSession: async () => { throw new Error('no session'); },
  listConversations: async () => ({ numUnreadMessages: 0 }),
  stopSession: vi.fn(),
}));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => false, getRunningJobId: () => null }));
vi.mock('@/lib/bot/jobs', () => ({ jobs: new Map() }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: () => undefined }));
vi.mock('@/lib/messaging/responder', () => ({ resumeResponderNow: vi.fn() }));

import { GET } from '../route';
import { clearLoginLoop, setLoginLoop } from '@/lib/vnc/loop-state';

const get = async () => (await GET(new NextRequest('http://localhost/api/messages/status'))).json();

beforeEach(() => {
  h.status = { status: 'not_started', userId: null };
  clearLoginLoop('/ws-status');
});

describe('GET /api/messages/status login hint', () => {
  it('tells the page when the last browser login ended in a redirect loop', async () => {
    setLoginLoop('/ws-status', 'stuck');
    expect(await get()).toMatchObject({ status: 'not_started', loginLoop: 'stuck' });
  });

  it('adds nothing when there was no such problem', async () => {
    expect(await get()).not.toHaveProperty('loginLoop');
  });
});
