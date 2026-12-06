import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useThemeToggle, type ThemeToggle } from '../useThemeToggle';
import { THEME_FAVICONS } from '@/lib/pwa/theme-color';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// The computer's colour scheme, switchable during a test
let systemLight = true;
const listeners = new Set<() => void>();
function setSystem(light: boolean) {
  systemLight = light;
  for (const l of listeners) l();
}

const store = new Map<string, string>();
let root: Root | null = null;
let host: HTMLElement;
let api: ThemeToggle;

function Probe() {
  api = useThemeToggle();
  return null;
}

beforeEach(async () => {
  store.clear();
  listeners.clear();
  systemLight = true;
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
  window.matchMedia = ((q: string) => ({
    get matches() { return q.includes('light') ? systemLight : false; },
    media: q,
    addEventListener: (_: string, l: () => void) => { listeners.add(l); },
    removeEventListener: (_: string, l: () => void) => { listeners.delete(l); },
  })) as unknown as typeof window.matchMedia;
  document.head.replaceChildren();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(<Probe />); });
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

const shown = () => document.documentElement.getAttribute('data-theme');
const icon = () => document.querySelector('link[rel="icon"]')?.getAttribute('href');

describe('theme switch', () => {
  it('starts on the system setting when nothing is saved and cycles light → dark → system', async () => {
    expect(api.theme).toBe('system');
    await act(async () => { api.toggle(); });
    expect(api.theme).toBe('light');
    await act(async () => { api.toggle(); });
    expect(api.theme).toBe('dark');
    expect(shown()).toBe('dark');
    expect(icon()).toBe(THEME_FAVICONS.dark);
    await act(async () => { api.toggle(); });
    expect(api.theme).toBe('system');
    expect(store.get('theme')).toBe('system');
    expect(shown()).toBe('light');
  });

  it('follows the computer live in system mode, and ignores it in a fixed mode', async () => {
    await act(async () => { api.toggle(); }); // light
    await act(async () => { api.toggle(); }); // dark
    await act(async () => { api.toggle(); }); // system
    await act(async () => { setSystem(false); });
    expect(shown()).toBe('dark');
    expect(icon()).toBe(THEME_FAVICONS.dark);
    await act(async () => { api.toggle(); }); // light (fixed)
    await act(async () => { setSystem(true); setSystem(false); });
    expect(shown()).toBe('light');
  });
});
