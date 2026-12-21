import { beforeEach, describe, expect, it, vi } from 'vitest';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post } }));

import { importBrowserSettings } from '../settings-import';

// A plain in-memory store: the test runtime may ship no usable localStorage
const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  post.mockReset();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
});

describe('importBrowserSettings', () => {
  it('sends only the account-level keys and removes those the server confirmed', async () => {
    store.set('adListSort', '{"key":"title","dir":"asc"}');
    store.set('update-check-date', '2026-12-15');
    store.set('theme', 'dark');
    store.set('adListFilter', 'status=all');
    post.mockResolvedValue({ done: ['adListSort'], skipped: ['update-check-date'] });

    expect(await importBrowserSettings()).toBe(true);

    expect(post).toHaveBeenCalledWith('/api/settings/import', {
      values: { adListSort: '{"key":"title","dir":"asc"}', 'update-check-date': '2026-12-15' },
    });
    expect(store.has('adListSort')).toBe(false);
    // not confirmed (malformed on the server): stays; device keys and the theme are never touched
    expect(store.get('update-check-date')).toBe('2026-12-15');
    expect(store.get('theme')).toBe('dark');
    expect(store.get('adListFilter')).toBe('status=all');
  });

  it('a failed import keeps every browser key', async () => {
    store.set('adListSort', '{"key":"title","dir":"asc"}');
    store.set('kab-quota-bar-hidden-until', '1800000000000');
    post.mockRejectedValue(new Error('offline'));

    await expect(importBrowserSettings()).rejects.toThrow('offline');

    expect([...store.keys()].sort()).toEqual(['adListSort', 'kab-quota-bar-hidden-until']);
  });

  it('asks nothing when the browser holds none of the keys', async () => {
    store.set('theme', 'dark');
    expect(await importBrowserSettings()).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
});
