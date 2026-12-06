import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
  post: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads' }));
vi.mock('@/components/ui/Modal/Modal', async (importOriginal) => ({ ...(await importOriginal<object>()), showConfirm: mocks.showConfirm }));
vi.mock('@/hooks/useAds', () => ({ useAds: () => ({ data: { ads: [{ file: 'ads/sofa/ad.yaml', title: 'Sofa', id: 1 }] } }) }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false }) }));
vi.mock('@/lib/api/client', () => ({ api: { post: mocks.post } }));

import { CreateAdModal } from '../CreateAdModal';
import { registerLeaveGuard, isLeaveGuardDirty, takeLeaveSentinel } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let unregister: () => void;

const clickButton = async (text: string) => {
  const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.includes(text));
  if (!button) throw new Error(`no button "${text}"`);
  await act(async () => { button.click(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

beforeEach(async () => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  mocks.showConfirm.mockReset();
  mocks.post.mockReset();
  takeLeaveSentinel();
  unregister = registerLeaveGuard(() => true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<CreateAdModal open onClose={() => {}} />); });
  await clickButton('Anzeige duplizieren');
});

afterEach(async () => {
  unregister();
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('CreateAdModal duplicate picker on a page with unsaved input', () => {
  it('asks before the copy is made: „Weiterbearbeiten“ creates nothing', async () => {
    mocks.showConfirm.mockResolvedValue(false);
    await clickButton('Sofa');
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(isLeaveGuardDirty()).toBe(true);
  });

  it('after „Verwerfen“ the copy is made and opened without a second prompt', async () => {
    mocks.showConfirm.mockResolvedValue(true);
    mocks.post.mockResolvedValue({ file: 'ads/copy/ad.yaml' });
    await clickButton('Sofa');
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).toHaveBeenCalledWith('/ads/edit?file=ads%2Fcopy%2Fad.yaml');
  });

  it('a failed copy after „Verwerfen“ keeps guarding the input that is still on screen', async () => {
    mocks.showConfirm.mockResolvedValue(true);
    mocks.post.mockRejectedValue(new Error('boom'));
    await clickButton('Sofa');
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(isLeaveGuardDirty()).toBe(true);
  });
});
