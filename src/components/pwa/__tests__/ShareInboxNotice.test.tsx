import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  pathname: '/ads',
  push: vi.fn(),
  toast: vi.fn(),
  pending: vi.fn(),
  takeError: vi.fn(),
}));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('@/hooks/useGuardedRouter', () => ({ useGuardedRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/lib/pwa/share-inbox', () => ({ pendingSharedId: mocks.pending, takeShareError: mocks.takeError }));

import { ShareInboxNotice } from '../ShareInboxNotice';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const mount = async () => {
  await act(async () => { root.render(<ShareInboxNotice />); });
  await act(async () => { await Promise.resolve(); });
};

beforeEach(() => {
  mocks.pathname = '/ads';
  mocks.push.mockReset();
  mocks.toast.mockReset();
  mocks.pending.mockReset();
  mocks.takeError.mockReset();
  mocks.takeError.mockReturnValue(null);
  mocks.pending.mockResolvedValue('abc');
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
});

describe('ShareInboxNotice', () => {
  it('points out a waiting share outside the editor, with a way in', async () => {
    await mount();
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    const [type, message, , options] = mocks.toast.mock.calls[0];
    expect(type).toBe('info');
    expect(message).toContain('Geteilte');
    options.action.onClick();
    expect(mocks.push).toHaveBeenCalledWith('/ads/new?shared=abc');
  });

  it('stays quiet on the pages that consume a share', async () => {
    for (const path of ['/ads/new', '/ads/ai']) {
      mocks.pathname = path;
      await mount();
    }
    expect(mocks.pending).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('stays quiet when nothing waits', async () => {
    mocks.pending.mockResolvedValue(null);
    await mount();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('tells about one share only once while navigating', async () => {
    await mount();
    mocks.pathname = '/jobs';
    await mount();
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  });

  it('shows why the worker refused a share', async () => {
    mocks.takeError.mockReturnValue('Die geteilten Fotos sind zusammen zu groß. Bitte teile weniger Fotos auf einmal.');
    await mount();
    expect(mocks.toast).toHaveBeenCalledWith('error', expect.stringContaining('zu groß'));
  });
});
