import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';

const { startVncLogin, stack, display, currentUser } = vi.hoisted(() => ({
  startVncLogin: vi.fn(),
  stack: { available: true },
  display: { native: false },
  currentUser: { value: { id: 'u', workspace: '/ws' } as { id: string; workspace: string } | null },
}));

vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => currentUser.value }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => stack.available }));
vi.mock('@/lib/bot/browser-mode', async (orig) => ({
  ...(await orig<object>()),
  hasNativeDisplay: () => display.native,
}));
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
  stack.available = true;
  display.native = false;
  currentUser.value = { id: 'u', workspace: '/ws' };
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

  it('tells a desktop without VNC how to log in instead, without starting anything', async () => {
    stack.available = false;
    display.native = true;
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toBe('Auf diesem Rechner gibt es kein VNC-Anmeldefenster. Zum Anmelden einen Bot-Befehl starten: Im Browser-Modus „Immer sichtbar (VNC)“ öffnet der Bot dafür ein normales Chrome-Fenster.');
    expect(startVncLogin).not.toHaveBeenCalled();
  });

  it('names the installer on a server without VNC, without starting anything', async () => {
    stack.available = false;
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toBe('VNC ist nicht installiert (Xvnc fehlt). Bitte install.sh --update ausführen oder das Docker-Image verwenden.');
    expect(startVncLogin).not.toHaveBeenCalled();
  });

  it('starts the session when the VNC stack is installed', async () => {
    startVncLogin.mockResolvedValue({ token: 't', status: 'ready' });
    const res = await post();
    expect(res.status).toBe(200);
    expect(startVncLogin).toHaveBeenCalledTimes(1);
  });

  it('still answers 401 first without a login, even without VNC', async () => {
    stack.available = false;
    currentUser.value = null;
    expect((await post()).status).toBe(401);
  });
});
