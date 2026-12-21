import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useDeviceSetting, type DeviceCodec } from '../useDeviceSetting';

// Plain text, as older versions stored view modes
const textCodec: DeviceCodec<string> = { parse: (raw) => raw, serialize: (value) => value };

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// A plain in-memory store: the test runtime may ship no usable localStorage
const store = new Map<string, string>();
let root: Root;
let seen: ReturnType<typeof useDeviceSetting<string[]>>;
let view: ReturnType<typeof useDeviceSetting<string>>;
function Probe() {
  seen = useDeviceSetting<string[]>('adListColumns', []);
  view = useDeviceSetting<string>('adListView', 'grid', textCodec);
  return null;
}
const mount = () => act(async () => { root.render(<Probe />); });

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

describe('useDeviceSetting', () => {
  it('answers the fallback while nothing is stored or the text is not valid', async () => {
    store.set('adListColumns', '{broken');
    await mount();
    expect(seen[0]).toEqual([]);
    expect(view[0]).toBe('grid');
  });

  it('reads a value that older versions stored, in their format', async () => {
    store.set('adListColumns', '["price","views"]');
    store.set('adListView', 'table');
    await mount();
    expect(seen[0]).toEqual(['price', 'views']);
    expect(view[0]).toBe('table');
  });

  it('writes in the same format and forgets on null', async () => {
    await mount();
    await act(async () => { seen[1](['status']); view[1]('table'); });
    expect(store.get('adListColumns')).toBe('["status"]');
    expect(store.get('adListView')).toBe('table');
    expect(seen[0]).toEqual(['status']);
    await act(async () => { view[1](null); });
    expect(store.has('adListView')).toBe(false);
    expect(view[0]).toBe('grid');
  });

  it('never throws when storage is unavailable', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } });
    await mount();
    await act(async () => { seen[1](['a']); });
    expect(seen[0]).toEqual([]);
  });
});
