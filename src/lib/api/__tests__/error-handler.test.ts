import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { handleApiError } from '../error-handler';
import { GatewayBlockedError } from '@/lib/messaging/protection';
import { ApiError } from '@/lib/security/validation';

describe('handleApiError', () => {
  it('adds the typed block info to the 503 body of a busy browser', async () => {
    const res = handleApiError(new GatewayBlockedError('profile-busy', 'login-window'));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.detail).toContain('Login-Fenster');
    expect(body.blocked).toEqual({ reason: 'profile-busy', owner: 'login-window' });
  });

  it('carries the retry time of a refusal', async () => {
    const body = await handleApiError(new GatewayBlockedError('refused', undefined, 1_700_000_000_000)).json();
    expect(body.blocked).toEqual({ reason: 'refused', retryAt: 1_700_000_000_000 });
    expect(body.detail).toBe('Kleinanzeigen lehnt den Abruf gerade ab. Neuer Versuch läuft automatisch.');
  });

  it('leaves other ApiErrors without a blocked field', async () => {
    const api = await handleApiError(new ApiError(404, 'weg')).json();
    expect(api).toEqual({ detail: 'weg' });
  });

  it('answers an unexpected error with a generic 500 and logs the real cause server-side only', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = handleApiError(new Error("ENOENT: no such file '/srv/bot/users/anna@example.test/config.yaml'"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ detail: 'Interner Serverfehler' });
    expect(log).toHaveBeenCalledWith('[api] Unhandled error:', expect.any(Error));
    log.mockRestore();
  });

  it('maps a failed zod parse to 400 with the first issue message', async () => {
    const parsed = z.object({ code: z.string().min(4, 'Code zu kurz') }).safeParse({ code: 'ab' });
    const res = handleApiError(parsed.error);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ detail: 'Code zu kurz' });
  });

  it('keeps a SyntaxError from a stored file a logged 500', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let error: unknown;
    try { JSON.parse('{"truncated":'); } catch (e) { error = e; }
    const res = handleApiError(error);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ detail: 'Interner Serverfehler' });
    expect(log).toHaveBeenCalledWith('[api] Unhandled error:', expect.any(SyntaxError));
    log.mockRestore();
  });
});
