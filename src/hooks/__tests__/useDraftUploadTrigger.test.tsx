import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({
  userId: 'u1' as string | undefined,
  toast: vi.fn(),
  countDrafts: vi.fn(),
  uploadDraftsNow: vi.fn(),
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.userId ? { id: mocks.userId } : null }) }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/lib/pwa/draft-store', () => ({
  DRAFT_SYNC_TAG: 'upload-drafts',
  countDrafts: mocks.countDrafts,
  uploadDraftsNow: mocks.uploadDraftsNow,
}));

import { UPLOAD_THROTTLE_MS, useDraftUploadTrigger } from '../useDraftUploadTrigger';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Probe() {
  useDraftUploadTrigger();
  return null;
}

let root: Root;
let host: HTMLElement;
let syncRegister = vi.fn(async () => undefined);
let controllerListeners: Record<string, EventListener> = {};
let visibility: 'visible' | 'hidden' = 'visible';

async function mount() {
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient()}><Probe /></QueryClientProvider>);
  });
  await act(async () => { await Promise.resolve(); });
}

const fire = async (target: EventTarget, type: string) => {
  await act(async () => { target.dispatchEvent(new Event(type)); });
  await act(async () => { await Promise.resolve(); });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-28T10:00:00Z'));
  mocks.userId = 'u1';
  mocks.toast.mockReset();
  mocks.countDrafts.mockReset();
  mocks.countDrafts.mockResolvedValue(1);
  mocks.uploadDraftsNow.mockReset();
  mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 0, failed: 0 });
  syncRegister.mockClear();
  controllerListeners = {};
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: async () => ({ sync: { register: syncRegister } }),
      addEventListener: (type: string, listener: EventListener) => { controllerListeners[type] = listener; },
      removeEventListener: (type: string) => { delete controllerListeners[type]; },
    },
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('useDraftUploadTrigger', () => {
  it('posts UPLOAD_DRAFTS on start, on online and on visible (throttled)', async () => {
    await mount();
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(1);

    // Back in the app right after the start pass: throttled.
    await fire(document, 'visibilitychange');
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(1);

    // The connection returning always starts a pass.
    await fire(window, 'online');
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.now() + UPLOAD_THROTTLE_MS + 1);
    await fire(document, 'visibilitychange');
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(3);

    visibility = 'hidden';
    vi.setSystemTime(Date.now() + UPLOAD_THROTTLE_MS + 1);
    await fire(document, 'visibilitychange');
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(3);
  });

  it('registers background sync when supported', async () => {
    await mount();
    expect(syncRegister).toHaveBeenCalledWith('upload-drafts');
  });

  it('one toast for one upload even when the effect runs twice (StrictMode remount shares the worker run)', async () => {
    let finish!: (r: { uploaded: number; failed: number }) => void;
    const shared = new Promise<{ uploaded: number; failed: number }>((resolve) => { finish = resolve; });
    mocks.uploadDraftsNow.mockReturnValue(shared);
    await act(async () => {
      root.render(<StrictMode><QueryClientProvider client={new QueryClient()}><Probe /></QueryClientProvider></StrictMode>);
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { finish({ uploaded: 1, failed: 0 }); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.toast.mock.calls.filter(([type]) => type === 'success')).toHaveLength(1);
  });

  it('does nothing without drafts on this device or without a user', async () => {
    mocks.countDrafts.mockResolvedValue(0);
    await mount();
    expect(mocks.uploadDraftsNow).not.toHaveBeenCalled();
    expect(syncRegister).not.toHaveBeenCalled();

    await act(async () => { root.unmount(); });
    root = createRoot(host);
    mocks.userId = undefined;
    await mount();
    expect(mocks.countDrafts).toHaveBeenCalledTimes(1);
  });

  it('toasts the uploaded drafts, stays quiet when nothing changed', async () => {
    mocks.uploadDraftsNow.mockResolvedValueOnce({ uploaded: 2, failed: 0 });
    await mount();
    expect(mocks.toast).toHaveBeenCalledWith('success', '2 Offline-Entwürfe hochgeladen');

    mocks.toast.mockClear();
    mocks.uploadDraftsNow.mockResolvedValueOnce({ uploaded: 0, failed: 0 });
    await fire(window, 'online');
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('asks to sign in once per session', async () => {
    mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 0, failed: 0, needsLogin: true });
    await mount();
    await fire(window, 'online');
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith('info', 'Zum Hochladen der Offline-Entwürfe bitte anmelden');
  });

  it('does not start a second pass while one runs', async () => {
    let release: (value: { uploaded: number; failed: number }) => void = () => {};
    mocks.uploadDraftsNow.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    await mount();
    await fire(window, 'online');
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(1);
    await act(async () => { release({ uploaded: 0, failed: 0 }); });
  });

  it('retries the pass when the worker takes control (unavailable after „Neu laden“)', async () => {
    // First pass: the new worker is active but controls nothing yet — unavailable, no toast.
    mocks.uploadDraftsNow.mockResolvedValueOnce({ uploaded: 0, failed: 0, unavailable: true });
    await mount();
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(1);
    expect(mocks.toast).not.toHaveBeenCalled();

    // The worker takes control: the pass runs again, now with a result.
    mocks.uploadDraftsNow.mockResolvedValueOnce({ uploaded: 1, failed: 0 });
    await act(async () => { controllerListeners['controllerchange']?.(new Event('controllerchange')); });
    expect(mocks.uploadDraftsNow).toHaveBeenCalledTimes(2);
    expect(mocks.toast).toHaveBeenCalledWith('success', '1 Offline-Entwurf hochgeladen');
  });
});
