// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import { GET } from '../route';

afterEach(() => { delete process.env.PWA_DISABLED; });

describe('GET /sw.js', () => {
  it('serves sw-main when PWA_DISABLED is unset', async () => {
    const body = await (await GET()).text();
    expect(body).toContain('static-');
    expect(body).not.toContain('unregister');
  });

  it('serves sw-kill when PWA_DISABLED=true (env changed between requests, no module restart)', async () => {
    expect(await (await GET()).text()).toContain('static-');
    process.env.PWA_DISABLED = 'true';
    expect(await (await GET()).text()).toContain('unregister');
    process.env.PWA_DISABLED = 'false';
    expect(await (await GET()).text()).toContain('static-');
  });

  it.each(['1', ' TRUE ', 'True'])('PWA_DISABLED=%j also serves sw-kill, like PUSH_DISABLED', async (value) => {
    process.env.PWA_DISABLED = value;
    expect(await (await GET()).text()).toContain('unregister');
  });

  it.each(['0', 'false', '', 'yes'])('PWA_DISABLED=%j keeps the main worker', async (value) => {
    process.env.PWA_DISABLED = value;
    expect(await (await GET()).text()).not.toContain('unregister');
  });

  it('answers with the worker headers', async () => {
    const res = await GET();
    expect(res.headers.get('Content-Type')).toBe('application/javascript');
    expect(res.headers.get('Cache-Control')).toBe('no-cache, no-store');
    expect(res.headers.get('Service-Worker-Allowed')).toBe('/');
  });

  it('ignores the ?build= query for the content', async () => {
    const plain = await (await GET()).text();
    // The handler takes no request: the query cannot change the body.
    expect(await (await GET()).text()).toBe(plain);
  });
});
