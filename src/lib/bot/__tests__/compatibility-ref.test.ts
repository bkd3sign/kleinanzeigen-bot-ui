import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { checkUpstreamCompatibility } from '../compatibility';

const fetchMock = vi.fn(async (_url: string | URL) => new Response('', { status: 404 }));

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

const refsRequested = (): string[] =>
  fetchMock.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('ref') ?? '(none)');

describe('checkUpstreamCompatibility ref', () => {
  // The dialog checks the build the user is about to install: preview must read the preview tag.
  it('reads sources and schemas of the selected channel', async () => {
    await checkUpstreamCompatibility('75fc3a4', 'preview');
    expect(refsRequested().length).toBeGreaterThan(0);
    expect(new Set(refsRequested())).toEqual(new Set(['preview']));
  });

  it('defaults to the latest channel', async () => {
    await checkUpstreamCompatibility('2687db6');
    expect(new Set(refsRequested())).toEqual(new Set(['latest']));
  });

  it('counts images_hash, online_state and expires_on as known bot-managed ad fields', async () => {
    const schema = { properties: { images_hash: { type: 'string' }, online_state: { type: 'string' }, expires_on: { type: 'string' }, brand_new_field: { type: 'string' } } };
    const contents = (text: string) => new Response(JSON.stringify({ content: Buffer.from(text).toString('base64') }), { status: 200 });
    fetchMock.mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('ad.schema.json')) return contents(JSON.stringify(schema));
      return u.includes('__init__.py') ? contents('case "publish":') : new Response('', { status: 404 });
    });
    const adChecks = (await checkUpstreamCompatibility('2687db6')).schemas.filter((c) => c.schema === 'ad');
    const status = (field: string) => adChecks.find((c) => c.field === field)?.status;
    expect(['images_hash', 'online_state', 'expires_on'].map(status)).toEqual(['ok', 'ok', 'ok']);
    expect(status('brand_new_field')).toBe('warning');
  });
});
