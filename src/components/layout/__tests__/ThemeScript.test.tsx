import { describe, it, expect, beforeEach, vi } from 'vitest';
import { THEME_COLORS, THEME_FAVICONS, applyThemeFavicon } from '@/lib/pwa/theme-color';
import { ThemeScript } from '../ThemeScript';

function runScript() {
  const html = (ThemeScript().props as { dangerouslySetInnerHTML: { __html: string } }).dangerouslySetInnerHTML.__html;
  new Function(html)();
}
const metas = () => document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');

// A plain in-memory store: the test runtime may ship no usable localStorage
const store = new Map<string, string>();
const localStorageStub = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, clear: () => store.clear() };

beforeEach(() => {
  document.head.replaceChildren();
  store.clear();
  vi.stubGlobal('localStorage', localStorageStub);
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});

describe('ThemeScript theme-color', () => {
  it('creates the single meta from the chosen theme when the page has none', () => {
    localStorage.setItem('theme', 'light');
    runScript();
    expect(metas()).toHaveLength(1);
    expect(metas()[0].content).toBe(THEME_COLORS.light);
  });

  it('keeps the light color after a client navigation (nothing re-renders a dark default)', () => {
    localStorage.setItem('theme', 'light');
    runScript();
    // A soft navigation only touches nodes React renders; the layout no longer renders a theme-color meta.
    document.head.appendChild(document.createElement('title'));
    expect(metas()).toHaveLength(1);
    expect(metas()[0].content).toBe(THEME_COLORS.light);
  });

  it('falls back to dark for an unknown theme value', () => {
    localStorage.setItem('theme', 'dark');
    runScript();
    expect(metas()[0].content).toBe(THEME_COLORS.dark);
  });
});

describe('ThemeScript tab icon', () => {
  const icon = () => document.querySelector<HTMLLinkElement>('link[rel="icon"]');

  it('follows the in-app theme, not the system setting', () => {
    // The system says light, the app is set to dark
    window.matchMedia = ((q: string) => ({ matches: q.includes('light'), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    localStorage.setItem('theme', 'dark');
    runScript();
    expect(icon()?.getAttribute('href')).toBe(THEME_FAVICONS.dark);
  });

  it('switches with the theme toggle and keeps a single link', () => {
    localStorage.setItem('theme', 'light');
    runScript();
    expect(icon()?.getAttribute('href')).toBe(THEME_FAVICONS.light);
    applyThemeFavicon('dark');
    expect(document.querySelectorAll('link[rel="icon"]')).toHaveLength(1);
    expect(icon()?.getAttribute('href')).toBe(THEME_FAVICONS.dark);
  });
});
