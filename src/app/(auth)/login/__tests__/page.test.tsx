import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ push: vi.fn(), post: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ login: vi.fn() }) }));
vi.mock('@/lib/api/client', () => ({ api: { post: mocks.post } }));

import LoginPage from '../page';
import { installMemoryStorage } from '@/lib/pwa/__tests__/push-fakes';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function mockDisplayMode(standalone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: standalone && query === '(display-mode: standalone)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

async function renderLogin() {
  await act(async () => { root.render(<LoginPage />); });
  return host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({}) })));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

describe('login „Angemeldet bleiben“', () => {
  it('rememberMe defaults to true in standalone mode', async () => {
    mockDisplayMode(true);
    expect((await renderLogin()).checked).toBe(true);
  });

  it('rememberMe defaults to true in the installed iOS app, which matches no display-mode query', async () => {
    mockDisplayMode(false);
    vi.stubGlobal('navigator', { ...navigator, standalone: true });
    expect((await renderLogin()).checked).toBe(true);
  });

  it('rememberMe stays false in the browser', async () => {
    mockDisplayMode(false);
    expect((await renderLogin()).checked).toBe(false);
  });
});

describe('login redirect', () => {
  const type = async (el: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    await act(async () => { el.dispatchEvent(new Event('input', { bubbles: true })); });
  };
  const signIn = async () => {
    mockDisplayMode(false);
    await renderLogin();
    await type(host.querySelector<HTMLInputElement>('input[type="email"]')!, 'max@example.com');
    await type(host.querySelector<HTMLInputElement>('input[type="password"]')!, 'geheim-passwort-1');
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  beforeEach(() => {
    mocks.push.mockReset();
    mocks.post.mockReset();
    mocks.post.mockResolvedValue({ token: 't', user: { id: 'u1' } });
    vi.stubGlobal('sessionStorage', installMemoryStorage());
  });

  it('share id survives the login redirect', async () => {
    sessionStorage.setItem('pwa-pending-share', 'abc123');
    await signIn();
    expect(mocks.push).toHaveBeenCalledWith('/ads/new?shared=abc123');
    expect(sessionStorage.getItem('pwa-pending-share')).toBeNull();
  });

  it('without a waiting share the list opens', async () => {
    await signIn();
    expect(mocks.push).toHaveBeenCalledWith('/ads');
  });
});
