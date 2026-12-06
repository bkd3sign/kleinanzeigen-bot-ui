import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const currentUser = { id: 'u', email: 'u@example.test', role: 'user', workspace: '/ws/u' };
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: vi.fn(async () => currentUser) }));
vi.mock('@/lib/yaml/config', () => ({
  readMergedConfig: vi.fn(() => ({ login: { username: 'u@example.test', password: 'stored' } })),
  writeUserConfig: vi.fn(),
  isEnvPlaceholder: (v?: string | null) => typeof v === 'string' && /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(v),
  USER_CONFIG_KEYS: new Set(['login', 'ad_defaults']),
}));
vi.mock('@/lib/yaml/users', () => ({
  loadUsers: () => ({ users: [{ id: 'u', email: 'u@example.test' }, { id: 'admin', email: 'Admin@Example.test' }] }),
  saveUsers: vi.fn(),
  ensureJwtSecret: () => 'mock-secret',
  getUserWorkspace: (id: string) => `/ws/${id}`,
  isEmailTaken: (users: Array<{ id: string; email: string }>, email: string, o: { excludeId?: string } = {}) =>
    users.some((u) => u.id !== o.excludeId && u.email.toLowerCase() === email.toLowerCase()),
}));
vi.mock('@/lib/bot/auto-visible', () => ({ clearAutoVisible: vi.fn() }));

import { PUT } from '../route';
import { writeUserConfig } from '@/lib/yaml/config';

const put = (body: unknown) =>
  PUT(new NextRequest('http://localhost/api/system/config', { method: 'PUT', body: JSON.stringify(body) }));

beforeEach(() => {
  currentUser.role = 'user';
  vi.mocked(writeUserConfig).mockClear();
});

describe('PUT /api/system/config — env placeholders in login', () => {
  it('rejects a placeholder username for non-admins', async () => {
    const res = await put({ login: { username: '${SECRET_VAR}', password: 'pw' } });
    expect(res.status).toBe(403);
    expect(writeUserConfig).not.toHaveBeenCalled();
  });

  it('rejects a placeholder password for non-admins', async () => {
    const res = await put({ login: { username: 'u@example.test', password: '${SECRET_VAR}' } });
    expect(res.status).toBe(403);
    expect(writeUserConfig).not.toHaveBeenCalled();
  });

  it('keeps the feature for admins', async () => {
    currentUser.role = 'admin';
    const res = await put({ login: { username: '${KA_USER}', password: '${KA_PASS}' } });
    expect(res.status).toBe(200);
    expect(writeUserConfig).toHaveBeenCalled();
  });

  it('still accepts normal credentials for non-admins', async () => {
    const res = await put({ login: { username: 'u@example.test', password: 'pw' } });
    expect(res.status).toBe(200);
  });
});

describe('PUT /api/system/config — email change collision', () => {
  it('rejects an email that differs from another user only in case', async () => {
    const res = await put({ login: { username: 'ADMIN@example.test', password: 'pw' } });
    expect(res.status).toBe(409);
    expect(writeUserConfig).not.toHaveBeenCalled();
  });
});
