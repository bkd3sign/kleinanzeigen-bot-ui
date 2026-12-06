import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';

const { startVncLogin } = vi.hoisted(() => ({ startVncLogin: vi.fn() }));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => ({ id: 'u', workspace: '/ws' }) }));
vi.mock('@/lib/vnc/lifecycle', () => ({
  startVncLogin,
  stopVncLogin: vi.fn(),
  getVncSession: vi.fn(),
  getVncKioskPort: vi.fn(),
  isVncLoggedIn: vi.fn(),
  touchVncWindow: vi.fn(),
  shouldReapVncSession: vi.fn(),
}));

import { POST } from '../route';

const post = () => POST(new NextRequest('http://localhost/api/bot/vnc', { method: 'POST' }));

beforeEach(() => {
  startVncLogin.mockReset();
});

describe('POST /api/bot/vnc', () => {
  it('shows the German text and a 409 while a bot job holds the workspace', async () => {
    startVncLogin.mockRejectedValue(new ApiError(409, 'Der Bot läuft gerade für diesen Workspace — bitte nach dem Job erneut anmelden.'));
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toContain('Der Bot läuft gerade');
  });

  it('shows the German text and a 503 when the session cap is reached', async () => {
    startVncLogin.mockRejectedValue(new ApiError(503, 'Maximale Anzahl gleichzeitiger Browser-Sitzungen (25) erreicht. Bitte später erneut versuchen.'));
    const res = await post();
    expect(res.status).toBe(503);
    expect((await res.json()).detail).toContain('Maximale Anzahl');
  });

  it('shows the German install hint and a 503 when the VNC stack cannot be started', async () => {
    startVncLogin.mockRejectedValue(new ApiError(503, 'Xvnc konnte nicht gestartet werden (ENOENT). Ist der VNC-Stack (Xvnc, Chromium) installiert?'));
    const res = await post();
    expect(res.status).toBe(503);
    expect((await res.json()).detail).toContain('Ist der VNC-Stack (Xvnc, Chromium) installiert?');
  });
});
