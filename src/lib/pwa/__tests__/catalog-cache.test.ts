// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { CACHE_CATALOG_MESSAGE, requestCatalogCache } from '../catalog-cache';
import { catalogUrl } from '@/lib/ads/category-attributes-client';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('requestCatalogCache', () => {
  it('asks the active worker for the catalog URL and resolves with its answer', async () => {
    const postMessage = vi.fn((_message: unknown, ports: MessagePort[]) => ports[0].postMessage({ ok: true }));
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage } }) } });
    expect(await requestCatalogCache()).toBe(true);
    expect(postMessage).toHaveBeenCalledWith({ type: CACHE_CATALOG_MESSAGE, url: catalogUrl() }, expect.any(Array));
  });

  it('is false when the worker could not store it', async () => {
    const postMessage = vi.fn((_message: unknown, ports: MessagePort[]) => ports[0].postMessage({ ok: false }));
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage } }) } });
    expect(await requestCatalogCache()).toBe(false);
  });

  it('never throws: no worker support, no registration, no active worker, a throwing worker', async () => {
    vi.stubGlobal('navigator', {});
    expect(await requestCatalogCache()).toBe(false);
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => undefined } });
    expect(await requestCatalogCache()).toBe(false);
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: null }) } });
    expect(await requestCatalogCache()).toBe(false);
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => { throw new Error('denied'); } } });
    expect(await requestCatalogCache()).toBe(false);
  });

  it('is false at once while a newer worker is installing or waiting', async () => {
    const postMessage = vi.fn();
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage }, waiting: {} }) } });
    expect(await requestCatalogCache()).toBe(false);
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage }, installing: {} }) } });
    expect(await requestCatalogCache()).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('gives up when the worker never answers', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ active: { postMessage: vi.fn() } }) } });
    const result = requestCatalogCache();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await result).toBe(false);
  });
});
