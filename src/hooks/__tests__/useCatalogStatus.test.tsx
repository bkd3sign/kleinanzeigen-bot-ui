import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useCatalogStatus, type CatalogStatus } from '../useCatalogStatus';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  loadCatalog: vi.fn(),
  loadedCatalog: vi.fn(),
  requestCatalogCache: vi.fn(),
}));
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadCatalog: mocks.loadCatalog, loadedCatalog: mocks.loadedCatalog }));
vi.mock('@/lib/pwa/catalog-cache', () => ({ requestCatalogCache: mocks.requestCatalogCache }));

let root: Root;
let host: HTMLElement;
let latest: CatalogStatus;
let worker: EventTarget;

function Probe() {
  latest = useCatalogStatus();
  return null;
}

const mount = () => act(async () => { root.render(<Probe />); });
const flush = () => act(async () => { await Promise.resolve(); });

beforeEach(() => {
  mocks.loadCatalog.mockReset().mockResolvedValue({});
  mocks.loadedCatalog.mockReset().mockReturnValue(null);
  mocks.requestCatalogCache.mockReset();
  worker = new EventTarget();
  Object.defineProperty(navigator, 'serviceWorker', { value: worker, configurable: true });
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('useCatalogStatus', () => {
  it('is ready only when the worker stored the catalog', async () => {
    mocks.requestCatalogCache.mockResolvedValue(true);
    await mount();
    await flush();
    expect(latest).toBe('ready');
  });

  it('is not ready when there is no worker to store it', async () => {
    mocks.requestCatalogCache.mockResolvedValue(false);
    await mount();
    await flush();
    expect(latest).toBe('unsynced');
  });

  it('says the catalog cannot be stored when the page has no worker support at all (plain HTTP)', async () => {
    Reflect.deleteProperty(navigator, 'serviceWorker');
    mocks.requestCatalogCache.mockResolvedValue(false);
    await mount();
    await flush();
    expect(latest).toBe('unsupported');
  });

  it('retries when the controlling worker changes and turns ready once stored', async () => {
    mocks.requestCatalogCache.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await mount();
    await flush();
    expect(latest).toBe('unsynced');
    await act(async () => { worker.dispatchEvent(new Event('controllerchange')); });
    await flush();
    expect(mocks.requestCatalogCache).toHaveBeenCalledTimes(2);
    expect(latest).toBe('ready');
  });

  it('is missing when the catalog cannot be fetched and retries when the connection returns', async () => {
    mocks.loadCatalog.mockRejectedValueOnce(new Error('offline'));
    mocks.requestCatalogCache.mockResolvedValue(true);
    await mount();
    await flush();
    expect(latest).toBe('missing');
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await flush();
    expect(latest).toBe('ready');
  });
});
