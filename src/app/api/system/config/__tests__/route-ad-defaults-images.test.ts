import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const { writeUserConfig, currentUser } = vi.hoisted(() => ({
  writeUserConfig: vi.fn(),
  currentUser: { id: 'u1', email: 'u@example.test', role: 'user', workspace: '/ws/u1' },
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => currentUser }));
vi.mock('@/lib/yaml/config', () => ({
  readMergedConfig: () => ({}),
  writeUserConfig,
  isEnvPlaceholder: () => false,
  USER_CONFIG_KEYS: new Set(['login', 'ad_defaults']),
}));
vi.mock('@/lib/yaml/users', () => ({
  loadUsers: () => ({ users: [{ id: 'u1' }] }),
  saveUsers: vi.fn(),
  getUserWorkspace: (id: string) => `/ws/${id}`,
  isEmailTaken: () => false,
}));
vi.mock('@/lib/bot/auto-visible', () => ({ clearAutoVisible: vi.fn() }));

import { PUT } from '../route';

const put = (body: unknown) =>
  PUT(new NextRequest('http://localhost/api/system/config', { method: 'PUT', body: JSON.stringify(body) }));

beforeEach(() => writeUserConfig.mockClear());

describe('PUT /api/system/config ad_defaults.images', () => {
  it.each([
    ['/etc/passwd.jpg'],
    ['.{.,}/.{.,}/x.jpg'],
    ['../x.jpg'],
    ['!(x)/a.jpg'],
  ])('rejects %j with a German 400', async (image) => {
    const res = await put({ ad_defaults: { images: ['ok.jpg', image] } });
    expect(res.status).toBe(400);
    expect((await res.json()).detail).toMatch(/Standard-Bilder/);
    expect(writeUserConfig).not.toHaveBeenCalled();
  });

  it('rejects a non-array images value', async () => {
    const res = await put({ ad_defaults: { images: '/etc/x.jpg' } });
    expect(res.status).toBe(400);
    expect(writeUserConfig).not.toHaveBeenCalled();
  });

  it('accepts safe patterns and defaults without images', async () => {
    expect((await put({ ad_defaults: { images: ['*.{jpg,png}', 'img/**/*.jpg'] } })).status).toBe(200);
    expect((await put({ ad_defaults: { price_type: 'FIXED' } })).status).toBe(200);
    expect(writeUserConfig).toHaveBeenCalledTimes(2);
  });
});
