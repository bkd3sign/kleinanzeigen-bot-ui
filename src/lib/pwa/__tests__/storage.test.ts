import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installMemoryStorage } from './push-fakes';
import { ensurePersistentStorage, formatBytes, getStorageInfo, hasRoomFor } from '../storage';

const MB = 1024 * 1024;

function stubStorage(storage: Record<string, unknown> | undefined): void {
  Object.defineProperty(navigator, 'storage', { configurable: true, value: storage });
}

beforeEach(() => {
  installMemoryStorage();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, 'storage');
  vi.unstubAllGlobals();
});

describe('ensurePersistentStorage', () => {
  it('persist requested once', async () => {
    const persist = vi.fn(async () => true);
    stubStorage({ persist });
    expect(await ensurePersistentStorage()).toBe(true);
    expect(await ensurePersistentStorage()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('pwa-storage-persisted')).toBe('1');
  });

  it('remembers a refusal and does not ask again', async () => {
    const persist = vi.fn(async () => false);
    stubStorage({ persist });
    expect(await ensurePersistentStorage()).toBe(false);
    expect(await ensurePersistentStorage()).toBe(false);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('pwa-storage-persisted')).toBe('0');
  });

  it('is false where the API is missing', async () => {
    stubStorage(undefined);
    expect(await ensurePersistentStorage()).toBe(false);
    expect(localStorage.getItem('pwa-storage-persisted')).toBeNull();
  });
});

describe('hasRoomFor', () => {
  it('hasRoomFor false below 50 MB headroom', async () => {
    stubStorage({ estimate: async () => ({ usage: 900 * MB, quota: 1000 * MB }) });
    expect(await hasRoomFor(60 * MB)).toBe(false); // 100 MB free − 60 MB leaves 40 MB
  });

  it('allows a save that keeps the headroom', async () => {
    stubStorage({ estimate: async () => ({ usage: 900 * MB, quota: 1000 * MB }) });
    expect(await hasRoomFor(50 * MB)).toBe(true);
    expect(await hasRoomFor(51 * MB)).toBe(false);
  });

  it('hasRoomFor true when estimate unsupported', async () => {
    stubStorage({});
    expect(await hasRoomFor(10_000 * MB)).toBe(true);
    stubStorage(undefined);
    expect(await hasRoomFor(10_000 * MB)).toBe(true);
  });

  it('is true when the estimate has no quota or fails', async () => {
    stubStorage({ estimate: async () => ({ usage: 5 }) });
    expect(await hasRoomFor(MB)).toBe(true);
    stubStorage({ estimate: async () => { throw new Error('nope'); } });
    expect(await hasRoomFor(MB)).toBe(true);
  });
});

describe('getStorageInfo / formatBytes', () => {
  it('reports usage, quota and persistence', async () => {
    stubStorage({ estimate: async () => ({ usage: 3 * MB, quota: 500 * MB }), persisted: async () => true });
    expect(await getStorageInfo()).toEqual({ usage: 3 * MB, quota: 500 * MB, persisted: true });
  });

  it('is empty where the API is missing', async () => {
    stubStorage(undefined);
    expect(await getStorageInfo()).toEqual({ usage: null, quota: null, persisted: false });
  });

  it('formats sizes in German notation', () => {
    expect(formatBytes(10)).toBe('1 KB');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(1.5 * MB)).toBe('1,5 MB');
    expect(formatBytes(2 * 1024 * MB)).toBe('2,0 GB');
  });
});
