// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import { GET } from '../route';

afterEach(() => { delete process.env.PWA_DISABLED; });

describe('GET /api/system/pwa-config', () => {
  it('returns disabled from the env, no auth needed', async () => {
    const off = await GET();
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ disabled: false });
    process.env.PWA_DISABLED = 'true';
    expect(await (await GET()).json()).toEqual({ disabled: true });
  });

  it.each(['1', ' TRUE ', 'True'])('accepts PWA_DISABLED=%j like PUSH_DISABLED', async (value) => {
    process.env.PWA_DISABLED = value;
    expect(await (await GET()).json()).toEqual({ disabled: true });
  });

  it.each(['0', 'false', '', 'yes'])('PWA_DISABLED=%j stays enabled', async (value) => {
    process.env.PWA_DISABLED = value;
    expect(await (await GET()).json()).toEqual({ disabled: false });
  });

  it('is never cached', async () => {
    expect((await GET()).headers.get('Cache-Control')).toBe('no-store');
  });
});
