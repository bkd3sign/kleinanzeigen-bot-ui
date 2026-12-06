import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useWakeLock } from '../useWakeLock';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

interface FakeSentinel { released: boolean; release: ReturnType<typeof vi.fn> }

let root: Root;
let host: HTMLElement;
let request: ReturnType<typeof vi.fn>;
let sentinels: FakeSentinel[];

function Probe({ active }: { active: boolean }) {
  useWakeLock(active);
  return null;
}

const render = (active: boolean) => act(async () => { root.render(<Probe active={active} />); });
const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
};

beforeEach(() => {
  sentinels = [];
  request = vi.fn(async () => {
    const sentinel: FakeSentinel = { released: false, release: vi.fn(async () => { sentinel.released = true; }) };
    sentinels.push(sentinel);
    return sentinel;
  });
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
  setVisibility('visible');
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  Reflect.deleteProperty(navigator, 'wakeLock');
});

describe('useWakeLock', () => {
  it('requests on active, releases on inactive', async () => {
    await render(true);
    expect(request).toHaveBeenCalledWith('screen');
    expect(sentinels[0].release).not.toHaveBeenCalled();
    await render(false);
    expect(sentinels[0].release).toHaveBeenCalledTimes(1);
  });

  it('does nothing while inactive', async () => {
    await render(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('no-op when unsupported', async () => {
    Reflect.deleteProperty(navigator, 'wakeLock');
    await expect(render(true)).resolves.toBeUndefined();
    await render(false);
  });

  it('a refused request is swallowed', async () => {
    request.mockRejectedValueOnce(new DOMException('battery saver', 'NotAllowedError'));
    await expect(render(true)).resolves.toBeUndefined();
  });

  it('re-requests on visibilitychange after the browser dropped the lock', async () => {
    await render(true);
    sentinels[0].released = true; // the browser releases it when the tab is hidden
    setVisibility('hidden');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(request).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('releases on unmount', async () => {
    await render(true);
    await act(async () => { root.unmount(); });
    expect(sentinels[0].release).toHaveBeenCalledTimes(1);
    root = createRoot(host);
  });
});
