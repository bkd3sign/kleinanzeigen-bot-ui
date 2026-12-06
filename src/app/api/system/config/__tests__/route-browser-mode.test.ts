import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const config = { browser: { mode: 'auto' } as Record<string, unknown> };
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: vi.fn(async () => ({ id: 'admin', email: 'a@example.test', role: 'admin', workspace: '/ws/admin' })),
}));
vi.mock('@/lib/yaml/config', () => ({
  readMergedConfig: vi.fn(() => config),
  writeUserConfig: vi.fn((_ws: string, updates: Record<string, unknown>) => {
    if (updates.browser) config.browser = updates.browser as Record<string, unknown>;
  }),
  isEnvPlaceholder: () => false,
  USER_CONFIG_KEYS: new Set(['login', 'ad_defaults']),
}));
vi.mock('@/lib/yaml/users', () => ({
  loadUsers: () => ({ users: [{ id: 'admin' }, { id: 'u2' }] }),
  saveUsers: vi.fn(),
  getUserWorkspace: (id: string) => `/ws/${id}`,
}));
vi.mock('@/lib/bot/auto-visible', () => ({ clearAutoVisible: vi.fn() }));

import { PUT } from '../route';
import { clearAutoVisible } from '@/lib/bot/auto-visible';

const put = (body: unknown) => PUT(new NextRequest('http://localhost/api/system/config', { method: 'PUT', body: JSON.stringify(body) }));

beforeEach(() => {
  config.browser = { mode: 'auto' };
  vi.mocked(clearAutoVisible).mockClear();
});

describe('PUT /api/system/config — learned AUTO preference', () => {
  // The learned "visible for 7 days" belongs to the old mode; a new mode starts fresh everywhere.
  it('clears it in every workspace when the browser mode changes', async () => {
    const res = await put({ browser: { mode: 'headless' } });
    expect(res.status).toBe(200);
    expect(vi.mocked(clearAutoVisible).mock.calls.map(([ws]) => ws).sort()).toEqual(['/ws/admin', '/ws/u2']);
  });

  it('keeps it when the mode stays the same', async () => {
    await put({ browser: { mode: 'auto' } });
    expect(clearAutoVisible).not.toHaveBeenCalled();
  });
});
