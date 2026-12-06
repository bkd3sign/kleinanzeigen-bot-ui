import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function loadWithVersion(version: string) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_APP_VERSION', version);
  const fetchMock = vi.fn(async () => ({ json: async () => ({ categories: {}, shared_attributes: {} }) }));
  vi.stubGlobal('fetch', fetchMock);
  // Dynamic on purpose: the loader keeps a module-level cache that resetModules must clear.
  const { loadCatalog } = await import('../category-attributes-client');
  await loadCatalog();
  return fetchMock;
}

describe('loadCatalog url', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('loader url carries the app version', async () => {
    const fetchMock = await loadWithVersion('2.82.0');
    expect(fetchMock).toHaveBeenCalledWith('/data/category_attributes.json?v=2.82.0');
  });

  it('a new app version changes the url', async () => {
    const a = await loadWithVersion('2.82.0');
    const b = await loadWithVersion('2.83.0');
    expect(a.mock.calls[0]).not.toEqual(b.mock.calls[0]);
  });
});

describe('loadCatalog sharing', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('callers at the same time share one request and one object', async () => {
    vi.resetModules();
    const fetchMock = vi.fn(async () => ({ json: async () => ({ categories: {}, shared_attributes: {} }) }));
    vi.stubGlobal('fetch', fetchMock);
    const { loadCatalog } = await import('../category-attributes-client');
    const [a, b, c] = await Promise.all([loadCatalog(), loadCatalog(), loadCatalog()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(await loadCatalog()).toBe(a);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a failed request is not kept: the next call asks again', async () => {
    vi.resetModules();
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce({ json: async () => ({ categories: {}, shared_attributes: {} }) });
    vi.stubGlobal('fetch', fetchMock);
    const { loadCatalog } = await import('../category-attributes-client');
    await expect(loadCatalog()).rejects.toThrow('offline');
    await expect(loadCatalog()).resolves.toMatchObject({ categories: {} });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
